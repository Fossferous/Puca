# Púca API Reference

Quick reference for the commonly used REST endpoints. `src/main.rs` registers
the complete list — remote-control devices (except revocation, below), clips,
checklists, admin reports, key custody and recovery and `/app-version` are not
tabulated here. `scripts/check-api-docs.mjs` (part of `npm run lint`) fails when a path
in this file is not registered there, so what IS listed is real.

**Base URL:** `http://localhost:3000`
**Auth Header:** `Authorization: Bearer <JWT>`

**When the server cannot tell.** A request whose answer depends on a database
lookup (a channel's permissions, a relationship, an owner, a quota, a rate
limit, a block) that FAILS (the database did not answer: a busy pool, a
dropped connection) gets `503` with `Retry-After: 2`. Nothing is served,
stored or sent, and the client may retry. It is never the 404 or 403 of a real
"no", which a client believes, and never a request let through a check that
could not be made (`src/try_again.rs`). This holds for every route that is
gated on a channel's permissions (messages, editing a channel and its parent's
checks, `GET` and `POST /channels/:id/keys` and `GET /channels/:id/member-keys`
for every lookup they make, the collection feed and every read past its gate,
overwrites, read state, tasks, the SFU token, clips, voice moves and Call
everyone back, uploads naming a channel), for the routes that judge many
channels at once (`GET /servers/:id/channels` for every lookup it makes, its
membership check included, `GET /servers/:id/unread`, `GET /unread`,
`POST /servers/:id/read`, `GET /servers/:id/voice-users`, the channels a delete
takes along, a reorder, `GET /servers/:id/modes` and a mode's channels), for
the Manage Channels check of creating, editing, deleting and reordering
channels and of their overwrites, for creating a channel inside a collection, for the personal task
lists (Púca Notes) and their items, `GET /task-reminders`, a DM's messages,
the key routes under Users, `PATCH /keys/public`, `POST /upload`'s storage
quota and clip-part cap, reactions, reports, slowmode, kick, ban, timeouts,
custom sounds and role changes (the owner and rank checks), `DELETE /account`
(the check that you own no servers), the wrap-material and recovery routes
(the check that a new recovery code re-wraps the history key), and the mail
routes. Not yet: Call everyone back's own Move Members check, the Manage
Channels check of the mode routes and switching a mode still read a failed
lookup as a missing permission (a `403`), and Call everyone back answers a
failed read of who is in the mode's rooms with a `500`; both refuse, neither
lets a request through. A list that could not be read is a `503` too, never an empty `200`:
a page of messages or of edits, the reminder feed, a channel's wrapped keys
and its member keys, a server's channel list (which a failed read of the
caller's roles used to answer with every channel left out), its unread counts
and voice users, and a collection's feed; and so is a value that could not be read, never one made
up (a channel's current epoch served as 0, the answer for a channel with no
keys yet, which a client answers by minting the first one). A 404 or 403
still means what it says.

---

## Authentication

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/auth/register` | ❌ | Create account (SRP salt+verifier) |
| POST | `/auth/login/step1` | ❌ | Start login (send A_pub, get B_pub) |
| POST | `/auth/login/step2` | ❌ | Complete login (send proof, get JWT). A successful exchange also records a **password proof** for the session the JWT belongs to; endpoints that rewrite credentials or key custody (`/keys/change-password`, `/keys/wrap`, `/keys/rewrap-pw`, `PATCH /keys/public`, `DELETE /account`) require one made within the last few minutes. To re-prove from a session you are already signed into, send the exchange **with your bearer token**: the proof then binds to that session and the response returns the same token (no second session is opened). |
| POST | `/auth/logout-session` | ✅ | Sign out **this** session only: revokes the token's `sid` (every token carries one since 0.9.0; older tokens get one at their first sliding renewal) and closes its live sockets. Other devices keep working. |
| POST | `/auth/logout` | ✅ | Sign out **everywhere**: bumps `token_version` and marks every session of the account revoked. |
| DELETE | `/account` | ✅ | Tombstone the account. Body `{"confirm_username"}`; requires a recent password proof; refused while the caller still owns servers. A count of owned servers that fails is a `503` and deletes nothing (it used to read as "owns none"). |
| PATCH | `/keys/public` | ✅ | Set the identity public key. Write-once for v3 accounts; requires a recent password proof. A lookup of the key already on the account that fails is a `503` (it used to read as "no key yet", and the write went ahead). |
| POST | `/auth/reset-password-migration` | ❌ | Operator-gated recovery for an account the server has flagged `force_password_reset`: 403 unless the server runs with `ALLOW_MIGRATION_PASSWORD_RESET=true`, and 403 for an account not flagged. A successful reset installs the new SRP material **and signs the account out everywhere** — `token_version` bump, every session and every enrolled device revoked, every socket closed (until 0.9.5 old tokens and devices stayed valid). A deleted account is a 404. |

---

## Public information

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/config` | ❌ | What a client needs before signing in: `app_url` (the web app, so invite links are `<app_url>/invite/<code>`; null when the operator has not set `APP_URL`) and `registration_invite_required` (boolean — whether the sign-up form must ask for an invite code; the code itself is never exposed). |
| GET | `/source` | ❌ | `repository` (the operator's `SOURCE_URL`), `commit` (what the binary was built from) and `license` — the AGPL §13 offer of source to the people using this server. A fork must set `SOURCE_URL` to its own repository. |
| GET | `/api/ios-web-clip` | ❌ | The iPhone/iPad "Install with one tap" configuration profile the download page links: one Web Clip payload (this deployment's web app address, label, icon, FullScreen, IsRemovable) and nothing else, rendered at ship time by `dual-ship.sh` into `ios-web-clip.mobileconfig` next to the binary. Answers `application/x-apple-aspen-config` (the type iOS needs to offer the install), `404` while the file is absent or is anything other than exactly that one payload. |
| GET | `/ice-config` | ❌ (TURN credentials only with a bearer token) | STUN servers, and for a signed-in caller 4-hour credentials for the operator's TURN relay. |

---

## Servers

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/servers` | ✅ | List user's servers. `clip_channel_id` is `null` unless the caller can VIEW the pinned clips channel; the owner's pin itself is unchanged. `games_enabled` is the owner's switch for card games in calls (default `true`: games are available on every server until its owner turns them off; see *Games* under the WebSocket protocol). |
| POST | `/servers` | ✅ | Create new server (the answer is the new row, `games_enabled: true` included) |
| POST | `/servers/:id/join` | ✅ | Join server by ID |
| PATCH | `/servers/:id/settings` | ✅ | Update server settings (owner only). `games_enabled: false` ends every open card table of the server at once (`GameEnded`, reason `disabled`); either value is then pushed to every online member (`GamesEnabled`, WebSocket *Games*). A save that names `require_media_e2ee` pushes the stored value to every connection of every member (`MediaE2eeRequired {server_id, require_media_e2ee}`), so a call already running applies it; an older client has no handler for the frame and drops it. |
| POST | `/servers/:id/read` | ✅ | Mark the whole server read — every channel the caller can VIEW, that is: a hidden channel gets no read-state row (until 0.9.5 it did, so restoring VIEW later hid what had been posted meanwhile). Bare 200 either way; no channel ids in the answer. |

---

## Server modes

A mode is a named set of channels the client lists only while it is on, with an
optional background and accent colour ([SERVER_MODES.md](SERVER_MODES.md)). **It is
not access control:** a hidden channel is still in `GET /servers/:id/channels`, and every
other route treats it as it always did. A channel is listed only if its own `mode_ids` and
its collection's `parent_mode_ids` each allow the mode that is on: an empty list allows any
mode, and the AFK channel is exempt. A member denied the collection has no row of it to
read, and is not told its id or its modes either: their row has `parent_id` null, an empty
`parent_mode_ids`, and in `mode_ids` the modes both lists allow (the collection's when the
channel has none of its own), or `[0]`, a mode id no mode has, when they allow none, so the
row is listed exactly when it was. A row the reader is listed a child of keeps its own `mode_ids` instead (its child is listed by them), so that row alone is listed by its own modes.
`GET /servers` carries `active_mode_id` on each server row: a number, or `null` for
none. A backend that predates modes omits it, and a client must then offer none.

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/servers/:id/modes` | ✅ | The server's modes, for any member: `{active_mode_id, can_switch, can_edit, can_call_back, modes: [{id, name, background_file_id, accent_color, home_channel_id, auto_off, channel_ids}]}`. `channel_ids` and `home_channel_id` name only channels the caller can see. 403 for a non-member |
| POST | `/servers/:id/modes` | ✅ | Create a mode (Manage Channels), at most 32 per server. Body as for PATCH with `name` required. Answers 201 `{id}` |
| PATCH | `/servers/:id/modes/:mode_id` | ✅ | Edit a mode (Manage Channels). A field left out is left alone. `name` (64 bytes, no control or bidi characters); `channel_ids` replaces the channels the caller can see, and channels hidden from them stay; `background_file_id`, a JPEG, PNG or WebP of at most 4 MiB that the caller uploaded (`""` clears it, and a replaced file is deleted if it was the caller's and nothing else uses it); `accent_color` as `#rrggbb` (`""` clears it); `home_channel_id`, a voice channel of this server that is not AFK (0 clears it); `auto_off`. The AFK channel cannot belong to a mode, and a channel made AFK leaves its modes. A collection's subchannels are hidden with it. An edit disconnects nobody. Pushes `ServerModesEdited {server_id}` to every member |
| DELETE | `/servers/:id/modes/:mode_id` | ✅ | Delete a mode (Manage Channels). Its channels are kept. Deleting the mode that is on turns it off first, with everything that means, so it also takes Switch Modes (403 without it) |
| PUT | `/servers/:id/modes/active` | ✅ | Turn a mode on, replacing the current one, or (`{"mode_id": null}`) off (Switch Modes). `mode_id` is required: a body without it is a 422, and only an explicit null turns a mode off. **Anyone in a voice channel the switch hides is disconnected:** one in the mode that was on (ticked, or under a ticked collection) and not listed under the one coming on. The `RoomLeft` carries `reason: "mode_ended"` to the connections that held the call, and a replayed join of it is refused with the same reason until a deliberate join. A LiveKit session with no room entry is cut too. Pushes `ServerModeChanged {server_id, active_mode_id, previous_mode_id, by}` to every connection of every member first (`by` is null when a mode turned itself off), so a client knows why its call is ending. Answers `{active_mode_id, disconnected}`: how many people left channels the caller can see, so a room hidden from them reads like no call at all, or null if the disconnects were still going after 10 s; they carry on regardless, and so does all of it if the request is dropped after the commit. The same mode again is not a switch. An older client has no handler for these frames and drops them |
| POST | `/servers/:id/modes/active/call-back` | ✅ | Call everyone back (Move Members): move everyone in the active mode's voice channels the caller can see into its main voice channel, each through the checks of `/servers/:id/voice-move/:user_id`, except the caller. Answers `{moved, skipped}`, where `skipped` is who those checks refused. 409 when no mode is on, or it has no main channel the caller can see and the mode lists |

## Channels

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/servers/:id/channels` | ✅ | List channels the caller can view. A channel inside a collection is judged by its own overwrites **and** its collection's: a deny on the collection (View Channel, or any other bit) reaches what is inside it unless the channel's own overwrites allow it back; a collection's allow grants nothing inside it (docs/USER_GUIDE.md, *Collections and permissions*). Every route that reads or writes a channel's content, keys, rooms or unread state answers 404 for a channel the caller cannot view this way, exactly as for a deny on the channel itself, and so do the Manage Channels routes (edit, delete, and `GET`/`PUT`/`DELETE /channels/:id/overwrites[/:role_id]`): a manager who cannot view a channel is told what a channel that does not exist gets, whatever their rights, and changes nothing. One allowance, because Edit Channel saves one role per request: a write of theirs to a channel's overwrites that takes View away and leaves them without the channel lets them on through the overwrite routes for 60 s, so the rest of that save still goes through. Nothing else opens that window (not a read, not a write that takes no View away), and their next request on those routes that finds them able to view the channel closes it, so a hide by anyone else after their save stays a hide. A collection's own overwrites, edited by someone who can view the collection, still reach every channel inside it, those hidden from the editor included. A channel the caller can view inside a collection they cannot (its own allow took the collection's deny back) is listed with `parent_id` null and `parent_mode_ids` empty: its row names neither the collection's id nor its modes, and what the collection's modes do to it is folded into its own `mode_ids` (see *Server modes*). |
| POST | `/servers/:id/channels` | ✅ | Create channel (Manage Channels). `parent_id` must be a collection (`channel_type` 2) of this server that the caller can view, or 400 (one answer for all three, so it says nothing of a collection hidden from them). On a new collection it is dropped, not refused: a collection has no parent, and an installed client can still send one. A check of the parent that fails is a `503` with `Retry-After: 2` and creates nothing, never the 400. |
| POST | `/servers/:id/channels/reorder` | ✅ | Reorder channels (Manage Channels). A channel the caller cannot view keeps its place (skipped, not refused). Every member is sent `ChannelUpdated` once it commits, and refetches the list. |
| PATCH | `/channels/:id` | ✅ | Edit a channel (Manage Channels; 404 for one the caller cannot view). A field left out is left alone. `parent_id`: `null` takes it out of its collection; a value that changes the parent must be a collection (`channel_type` 2) of this server that the caller can view, and not the channel itself, or 400. "Changes" is against the parent the caller sees: the value it already has always passes, so an installed client's whole-form save of an older row keeps working, and for a channel whose collection the caller cannot view (listed with `parent_id` null) a `null` is no change and leaves it in that collection. An empty `description` clears the topic. Every member is sent `ChannelUpdated`, which names only the server, and refetches the list. A change of `parent_id` also runs the permissions sweep (a collection's overwrites travel with the channel): members are sent `ChannelPermsChanged`, the channel key moves to a new epoch for the new set of viewers and whoever lost the channel is taken out of its rooms. A collection cannot be put under one of its own channels (400, the same text). A lookup that fails (the channel as it stands, or a check of its parent) is a `503` with `Retry-After: 2` and changes nothing: it used to switch a voice channel between mesh and SFU without ending the call in it (which leaves the room in two halves), answer a `null` for a collection the caller can view with a 200 that changed nothing, or refuse a parent with the 400. |
| DELETE | `/channels/:id` | ✅ | Delete a channel (Manage Channels; 404 for one the caller cannot view) and, through the foreign key, everything under it at any depth, messages included. 409 when that would take a channel the caller cannot see, with a sentence to show them: nothing is deleted, and someone who can see every channel has to do it. The owner and administrators see everything. Deleting the pinned clips channel, on its own or with its collection, turns clips off; a card table in any room it takes ends with `GameEnded {reason: "channel_deleted"}`. Every member is sent `ChannelUpdated` and refetches the list, and the server empties the rooms of everything it took (the same emptying a disband does): each call in a voice room is ended with `RoomLeft {reason: "room_gone"}` to the connections that held it (plain to the account's others), its LiveKit sessions are cut, and the readers of a text channel are sent a plain `RoomLeft`, so a client that does not leave by itself does not stay in a room that no longer exists. Answers 204. A delete that fails answers 500 and changes nothing: the clips switch is left as it was (it is written in the same transaction), and no member is sent `ChannelUpdated` and no room is emptied. |
| GET | `/servers/:id/voice-users` | ✅ | Who is in which voice channel of this server, limited to the channels the caller can VIEW. Rooms are matched by channel **id** only (`voice_<id>`); a channel's name is never read as a room id, so a channel called `voice_42` in a server you own no longer shows you the occupants of channel 42 somewhere else. |

---

## Messages

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/channels/:id/messages` | ✅ | Get messages (paginated). A history query that fails is a `503` with `Retry-After: 2`, never an empty page (which a client takes for the start of the channel's history). |
| POST | `/channels/:id/messages` | ✅ | Send message. A `reply_to_id` must name a message in **this** channel; one from any other channel (or a DM) is a 400. |
| PATCH | `/channels/:id/messages/:message_id` | ✅ | Edit message |
| DELETE | `/channels/:id/messages/:message_id` | ✅ | Delete message |
| GET | `/channels/:id/messages/:message_id/edits` | ✅ | Edit history of a message. Needs `READ_MESSAGE_HISTORY` in the channel, the same bit `GET /messages` checks; without it, 403. |
| GET | `/channels/:id/pins` | ✅ | List pinned messages. Needs `READ_MESSAGE_HISTORY` in the channel (pins are message bodies); without it, 403. |
| POST | `/channels/:id/messages/:message_id/pin` | ✅ | Pin message |
| DELETE | `/channels/:id/messages/:message_id/pin` | ✅ | Unpin message |
| POST | `/channels/:id/read` | ✅ | Mark the channel read. Gated on VIEW like every other channel route: 404 when the channel does not exist **or** the caller is a member who cannot see it (deliberately the same answer, so the route is not an existence check for hidden channels), and the same 404 for a non-member: nothing needs the 403 distinction on a write of read-state, and 403-vs-404 would confirm to an outsider which channel ids exist. |

> **There is no server-side message search, and there cannot be one.** Message
> content is stored end-to-end encrypted, so the column holds ciphertext. A
> `GET /channels/:id/messages/search` endpoint existed until 2026-07-28 and was
> removed: it ran SQL `LIKE` against that column, so it could never match a term
> a user typed — and because the envelope is JSON, its wrapper matched every
> row, making `q=ch` or `q=epoch` return the whole channel as confident false
> positives. Search is client-side over decrypted content
> (`frontend/src/api/searchMessages.ts`).

---

## Roles

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/servers/:id/roles` | ✅ | List roles |
| POST | `/servers/:id/roles` | ✅ | Create role |
| PATCH | `/servers/:id/roles/:role_id` | ✅ | Update role. `permissions` is stored as the bits it means: since `SWITCH_MODES` is `1 << 31`, a JavaScript client's mask for a role holding it can arrive negative (sign-extended), and this route keeps its low 32 bits. The two restricting bits, `STREAM_ONLY` (`1 << 29`) and `NO_RECEIVE` (`1 << 30`, see [STREAM_ONLY.md](STREAM_ONLY.md)), are refused on @everyone with 400 `Stream only and No receive cannot be set on @everyone`; an editor who is not the owner or an administrator can neither add nor remove them (the role keeps what it had). A caller without `SWITCH_MODES` can neither grant nor remove that bit: their value for it is ignored, and the answer is still 200. |
| DELETE | `/servers/:id/roles/:role_id` | ✅ | Delete role |
| PUT | `/servers/:id/members/:user_id/roles/:role_id` | ✅ | Assign role. Needs Manage Roles, a role below your highest, and no bit you lack. A caller who is not an administrator (or the owner) may not target **themselves**: 403 `Cannot change your own roles`. A role's channel overwrites are not bits, so without this a Manage Roles holder could give themselves a permission-less role whose allow overwrite opens a hidden channel. |
| DELETE | `/servers/:id/members/:user_id/roles/:role_id` | ✅ | Remove role. Same rules as assign, including the self-target refusal — removing from yourself the role that carries a deny overwrite would restore the channel it hides. |

---

## Invites

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/servers/:id/invites` | ✅ | List invites (Manage Server). Each row carries `creator_id` and `creator_username`. |
| POST | `/servers/:id/invites` | ✅ | Create invite. Needs the Create Invites permission; otherwise 403 with `You don't have permission to create invites on this server`. `expires_in_hours` absent means **168 h** (7 days); `0` means never expires and has to be sent explicitly (a 0.9.4 client choosing Never omits the field and gets 7 days); any other value is clamped to 1…8760. Written to the audit log as `invite_create`. |
| DELETE | `/servers/:id/invites/:code` | ✅ | Delete invite (Manage Server). A database refusal is a 500, not a false 200; an actual removal is written to the audit log as `invite_delete`. An invite is also removed automatically when its creator is kicked, banned, leaves, or deletes their account (migration 062). |
| GET | `/invites/:code` | ❌ | Get invite info (preview) |
| POST | `/invites/:code/join` | ✅ | Join via invite. 404 `Invite not found or expired` for an expired code and for one whose creator has left the server. The returned server's `clip_channel_id` is `null` unless the joiner can VIEW it. |

---

## Members & Moderation

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/servers/:id/members` | ✅ | List members. `is_online` is false for anyone hiding their online status, and (since 0.9.5) for anyone with a block against the caller in either direction — the same rule as the live presence frames; if the block lookup fails, every member in that response reads offline. |
| GET | `/servers/:id/members-with-roles` | ✅ | List members with roles. Same `is_online` rule as `/members`. |
| POST | `/servers/:id/kick/:user_id` | ✅ | Kick member |
| POST | `/servers/:id/bans/:user_id` | ✅ | Ban member |
| DELETE | `/servers/:id/bans/:user_id` | ✅ | Unban member |
| GET | `/servers/:id/bans` | ✅ | List bans |
| POST | `/servers/:id/voice-move/:user_id` | ✅ | Move a member between this server's voice channels (Move Members). 409 `That member is not in a voice channel` for **any** target not currently in a voice channel of this server — a non-member, a member who is in a call in some other server, and a member who is simply not in voice all get the same answer, so the route says nothing about where anyone else is. Since 0.9.5 the **caller** must also be able to VIEW the channel the target is in; otherwise the same 409, so a Move Members holder hidden from a channel cannot learn who is in it, disconnect them, or use the destination checks as an oracle. |
| POST | `/servers/:id/reports` | ✅ | Report a message or a member to the server's moderators (any member). `reported_message_id` must be a message in this server **that the reporter can VIEW** — a hidden, foreign-server, DM or unknown id all get the same 400 `reported_message_id is not a message in this server` — and `reported_user_id` must be a member of it (or the author of that message); anything else is a 400, so a report cannot plant a foreign or hidden message id, or a stranger's name, in the moderators' queue. A lookup that fails (of the message, or of the reporter's hourly count) is a `503` with `Retry-After: 2` and nothing is filed. |
| GET | `/servers/:id/reports` | ✅ | List reports (moderators) |
| POST | `/users/:user_id/block` | ✅ | Block a user: empty 200. In one transaction it also removes the friendship and any pending friend request between you, and revokes device shares between you. From then on you read as offline to them everywhere (presence frames, member lists, user search), and a friend request between you is visible only to whoever sent it (see `POST /friends/request`). The **same** empty 200, with nothing written, for an id that was never issued, one outside the 32-bit range, or a deleted account — the foreign-key 500 those used to raise was an existence oracle over the id space. 400 `Cannot block yourself`. A block does **not** affect the identity key (`/users/:id/public-key`), so a shared voice call stays end-to-end encrypted and an existing DM thread stays readable. |
| DELETE | `/users/:user_id/block` | ✅ | Unblock. Does **not** restore the friendship: when a block row is actually removed, any friends row still beside it and any friend request sent across it are deleted (to that request's sender this looks like a rejection). Pairs blocked before 0.9.5 had their friends and pending-request rows removed once at upgrade by migration 063. |
| GET | `/blocked` | ✅ | The users you have blocked (your own direction only). |
| GET | `/users/search` | ✅ | Search users by name. `is_online` is false for anyone hiding their online status and for anyone with a block against the caller in either direction (fail closed: a failed block lookup reads every result as offline). Deleted accounts are never listed. |

Both member lists, and `GET /friends`, also carry `status` (`online`, `idle` or `away`) for a row whose `is_online` is true, and omit it for an offline one. It is the status the live sockets were last sent (see *Idle and away presence* under WebSocket), so a poll never shows a change before the push does; it is `online` for anyone with "Show when I'm idle or away" off. `/users/search` deliberately does **not** carry it: search is instance-wide, and idle/away is shared only with the same audience as the live presence frames.

---

## Reactions

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/messages/:id/reactions` | ✅ | Who reacted with what. Needs `READ_MESSAGE_HISTORY` in the channel as well as VIEW — the bit `GET /messages` checks; a roster of who was in the conversation is history — otherwise 403 `You do not have permission to read message history in this channel`. DM participants always pass. |
| POST | `/messages/:id/reactions` | ✅ | Add reaction. Same gate as GET (since 0.9.5). |
| DELETE | `/messages/:id/reactions/:emoji` | ✅ | Remove reaction. Same gate as GET (since 0.9.5). |

---

## File Uploads

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/upload` | ✅ | Upload file (multipart). With request header `X-Puca-Want-Cap: 1` the response also carries `cap`, a per-file capability returned exactly once (the server stores only its SHA-256). With request header `X-Puca-Channel: <channel id>` (sent by the official apps for chat and checklist attachments) the upload is refused with 403 unless the caller holds `ATTACH_FILES` in that channel — checked before any body byte is read. Uploads naming no channel are not gated. A storage-quota sum, clip-part count or `ATTACH_FILES` lookup that fails is a `503` with `Retry-After: 2` and nothing is stored (the quota and the clip-part cap used to let the upload through). |
| GET | `/files/:id` | ✅ | Get file. A file uploaded with a capability is served only to a caller presenting it in request header `X-Puca-File-Cap`; a missing or wrong one is a 404 (no existence oracle). This enforcement is **on by default**; `FILES_ENFORCE_CAP=0` on the server drops back to checking a capability only when one is presented, which lets a client older than 0.8.134 keep fetching but also lets any signed-in account that learns a file id fetch it. A file **without** a capability is not public either: it is served to its uploader; an avatar or join/leave sound to accounts in its owner's identity context (friends, a shared server, or a conversation the owner started); a server icon, mode background or emoji to that server's members (or to everyone once the server is public, as `/discover` already shows it); a clip part to anyone who can view the channel the clip was posted in. Uploads that predate migration 054 keep working for every signed-in account — nothing can scope them. Anything else (a post-capability upload that asked for no capability and is referenced by nothing) is its uploader's alone, which is the 404 an attachment some client forgot to protect now gets from a stranger who learned its id (found 2026-09-07). `FILES_ENFORCE_CAP=0` lifts this scoping too. When the server cannot check (its database did not answer, or the stored blob would not open for a reason other than being gone), the answer is `503` with `Retry-After: 2`, never the 404: nothing is served, and a client may retry. A 404 means no such file, a malformed id, or a file this caller may not fetch. |
| DELETE | `/files/:id` | ✅ | Delete a file you uploaded. 404 unless the caller is the uploader — decided **before** the in-use check, so the 409 for a file still referenced as an avatar, sound, icon, mode background or emoji is only ever seen by its owner and does not confirm other people's file ids. A database fault (in the ownership lookup, the in-use check or the delete itself) is a `503` with `Retry-After: 2`, never the 404: a failed check deletes nothing, and the file is not to be taken for gone. A retry says what is true (a delete whose reply was lost after it committed then answers 404). |

---

## Direct Messages

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/dms` | ✅ | List DM conversations |
| POST | `/dms` | ✅ | Create/get a DM conversation with a user. 404 for an id that does not exist **or** belongs to a deleted account (a tombstone is not DM-able). 403 `DMS_NOT_ACCEPTED` unless the recipient is a friend, has already written to you, or shares a server with you **and** has "Allow DMs from server members" on — a stranger who shares no server is refused whatever the flag says. A blocked pair gets the **same** 403 and body (since 0.9.5; a distinct "You cannot message this user" told the sender they were blocked). An existing conversation is still returned across a block — history stays readable; only sending is refused. |
| GET | `/dms/:conversation_id/messages` | ✅ | Get DM messages. A participant lookup or history query that fails is a `503` with `Retry-After: 2`, never the 403 or an empty page. |
| POST | `/dms/:conversation_id/messages` | ✅ | Send DM. 403 `DMS_NOT_ACCEPTED` when the consent rule above no longer holds, and the same 403 across a block. |
| GET | `/users/:user_id/dm-keys` | ✅ | The signed per-device DM keys a sender wraps a v4 message to. Same relationship rule as `POST /dms` (friends, or a shared server while their "Allow DMs from server members" is on, or they already wrote to you), and 404 rather than 403 when it fails — how many devices someone uses is not a stranger's to count, and having opened a conversation yourself no longer satisfies the check. Never while either of you has blocked the other (until 0.9.5 a block left a former friend or server-mate polling the target's live session list). An id outside the 32-bit range is a 404, not an alias of your own account. A lookup that fails is a `503` with `Retry-After: 2` (it used to be a 404, or a 200 listing no sessions). |

---

## Identity keys

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/users/:user_id/public-key` | ✅ | The user's X25519 identity public key. 404 unless the caller is that user, a friend, a member of **any** shared server (regardless of the target's "Allow DMs from server members" setting: this key is what channel keys and voice media keys derive from, and `GET /channels/:id/member-keys` already serves it to every viewing member), or someone the user has already written to. The same 404 for a deleted account, a stranger and an id outside the 32-bit range. A block is **not** a refusal: this key is what a shared voice call's pairwise media key and DTLS pin derive from, and what decrypts a DM thread you already hold, and a block evicts nobody from a call — so blocking someone changes nothing about call encryption or DM history (unlike `/dm-keys`, which only serves new DMs and is refused across a block). Until 0.9.5 any signed-in account could read any id. A lookup that fails is a `503` with `Retry-After: 2`, never the 404: it used to be the 404, and a client that read it twice for its OWN key at sign-in refused the identity the password had just unlocked. |
| GET | `/users/:user_id/signing-key` | ✅ | The user's Ed25519 account signing key (device enrolment records, DM v4 key records). Same gate, same 404 and the same `503` for a failed lookup as `/public-key`. |

---

## Clips

The consent protocol is in [`docs/CLIPS.md`](CLIPS.md); these are the
boundary rules added in 0.9.5.

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/clips/pending` | ✅ | Proposals awaiting the caller's vote. A proposal is listed only while the caller can still VIEW its voice channel. `target_channel_id` and `target_channel_name` are both `null` when the caller cannot VIEW the text channel the clip would be posted to — they keep their consent seat, but not the channel's identity. |
| GET | `/clips/:clip_id` | ✅ | One proposal. 404 unless the caller is a participant who can still VIEW the voice channel (a kicked, banned or newly hidden-from member gets the same 404 as an unknown id). Same target redaction as `/clips/pending`. |
| POST | `/clips/:clip_id/vote` | ✅ | Approve or decline. Needs VIEW on the voice channel only; an approver hidden from the target channel can still vote, and approval is unanimous, so without this every proposal in such a call would have expired unanswered. 404 otherwise. |

---

## Enrolled devices

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| DELETE | `/devices/:device_id` | ✅ | Revoke one of your enrolled devices (idempotent 200). Revokes every session that device proved and hangs up every socket authenticated on any of them — including a second socket on the same token, or one opened with a device-minted token, which until 0.9.5 stayed up because only the connection that had attested as the device was killed. A later request on a revoked session is a 401; a later socket upgrade is refused. |

---

## Notes sync

Púca Notes' account-wide state and live updates ([`docs/NOTES.md`](NOTES.md)).
Neither route carries content the server can read.

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/sealed-blobs/:name` | ✅ | The caller's sealed-to-self document of that name: `{rev, blob}`. No document yet is `200 {"rev":0,"blob":null}`, never a 404 — a 404 means a server without this route, which the client treats as "stay local". The only name is `notes-prefs`; anything else is a 400. |
| PUT | `/sealed-blobs/:name` | ✅ | Compare-and-swap: body `{expected_rev, blob}`. Writes only if `expected_rev` is the current revision (`0` = create) and answers `{rev}`; otherwise `409` with the current `{rev, blob}` so the client re-applies its change and retries. `blob` is ciphertext, at most 256 KiB (`413` above that, checked on the raw body before parsing); an empty blob or a NUL is a 400. |
| GET | `/events/tasks` | ✅ | Server-Sent Events: "this changed" for the caller's task data, ids only — `{"t":"list","id":N}`, `{"t":"channel","id":N}` (only while the caller can VIEW that channel; a permission lookup that fails sends nothing), `{"t":"lists"}`, `{"t":"prefs"}`, `{"t":"blob","name":"notes-prefs"}`, `{"t":"resync"}` (events were dropped — including while the server's listening database connection was down: re-read), plus `hello`, `evicted` and `bye` framing. A comment every 20 s keeps it open; it ends at the token's expiry and within 60 s of the session being revoked. At most 4 streams per user (a fifth evicts the oldest, which is told) and `TASK_EVENTS_MAX_PER_IP` per address (429). The token rides the `Authorization` header — the client reads it with `fetch`, not `EventSource`. |

---

## Push Notifications (Mobile)

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/device/register` | ✅ | Register device for push (token, platform) |
| DELETE | `/device/unregister` | ✅ | Unregister device |
| GET | `/device/list` | ✅ | List registered devices |
| DELETE | `/device/:id` | ✅ | Remove specific device |
| GET | `/notifications/preferences` | ✅ | Get notification preferences |
| PATCH | `/notifications/preferences` | ✅ | Update preferences |
| POST | `/notifications/test` | ✅ | Send test notification |

### Web Push (the web app)

The push itself is the constant `{"w":"1"}` (src/wake/webpush.rs); these routes manage where it goes and what the woken service worker may ask.

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/push/web/key` | ❌ | `{"key": "<VAPID public key, base64url>"}`, or `{"key": null}` when the server has no `VAPID_PRIVATE_KEY`. |
| POST | `/push/web/subscription` | ✅ | `{endpoint, p256dh, auth, gates: {muted_servers, muted_channels, blocked_ids}, takeover}` from `PushSubscription.toJSON()` plus this device's mutes. Bound to the calling session and its token lifetime (a token with no `sid`, or no session row, is refused 409). Only the browsers' push services are accepted as `endpoint` (400 otherwise). One row per endpoint; one that belongs to ANOTHER account moves only with `takeover: true` (the switch tapped), else 409. Returns `{id, secret}`; every call mints a new secret, stored only as its SHA-256. 503 when Web Push is not configured. |
| PATCH | `/push/web/subscription` | ✅ | `{id, gates}`: this device's mutes or blocks changed; the app also sends it at every start. Only a row the calling session made; anything else is 404 (register again, which mints a new secret). |
| DELETE | `/push/web/subscription` | ✅ | `{endpoint}`. Returns `{removed}`. Signing the session out (`/auth/logout-session`) deletes its rows too. |
| POST | `/push/web/test` | ✅ | Pushes to the calling session's browser now. `{sent}`; 404 when it has no subscription, 502 when the push service refused. |
| POST | `/push/web/pending` | ❌ (the secret) | `{id, secret}` from the service worker: what knocked, as `{items: [{tag, title, body, nav, channels?, already_read?}], read: [{tag, channels?, all?}]}`, newest first, at most 4. A channel item (`chan:<server>`, one per server) carries `channels`, the ids of that server's channels it stands for. `read` names what the account had in front of it on ANOTHER device since the worker last asked (`ConversationRead`, below), whether or not the page was open in between (the page hears only the reads made while it is open): the worker closes those notifications before it shows anything new (a `dm:` tag outright; a `chan:` one only when every channel it stands for is in `channels` or was read before, which the worker and the page keep in that browser's IndexedDB, or `all`, the whole server marked read), and a message read after it arrived is not in `items`, unless nothing unread is left to show (the push has promised a notification, so it names who rather than the generic text): then every item carries `already_read: true`, and the worker closes it at its next wake. Ids only: only what arrived since that browser was last open and since its worker last asked, filtered by that subscription's mutes and blocks, and re-checked against what the member may see NOW, as the Android delivery socket re-checks what was parked for it: a channel message is named only if they can still view its channel, a clip prompt only if they can still view its voice channel, and a DM only if the sender could still send it (a conversation, no block either way, the recipient's consent). Titles name the sender ("alice sent you a message"); message content is never included. 404 for an unknown id or a wrong secret; 410 when the subscribing session has ended or its sign-in lapsed (the row is deleted). |

---

## Friends

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/friends` | ✅ | List friends. Never a deleted account, and never someone with a block in either direction, even where a friends row from before 0.9.5 survives. An online friend's row carries `status` (`online`, `idle`, `away`), as the member lists do. |
| GET | `/friends/:user_id/status` | ✅ | Friendship status with a user (`is_friend`, pending direction). Across a block `is_friend` is false and a request *received* from that user is masked (`request_received` false, `request_id` null); a request you *sent* across a block is reported as sent, like any other. |
| GET | `/friends/requests/incoming` | ✅ | List incoming friend requests. Never a deleted account, and never a request from someone with a block against you in either direction (a failed block lookup lists nothing). |
| GET | `/friends/requests/outgoing` | ✅ | List outgoing friend requests (deleted accounts are never listed). A request you sent across a block is listed — it is a real pending request on your side. |
| POST | `/friends/request` | ✅ | Send friend request: 201 with an empty body. 404 `User not found` for an unknown **or deleted** account; 400 for yourself; 409 when already friends or a request is pending. When either of you has blocked the other the request is written and behaves exactly like any other on the **sender's** side — the same bare 201, 409 `Friend request already pending` on a repeat, listed outgoing, `request_sent` true — but does not exist on the recipient's: it is absent from their incoming list and status, and accept or reject on its id answer 404. Unblocking deletes it. Before 0.9.5 a 403 told the sender who had blocked whom (`GET /blocked` shows your own direction). |
| POST | `/friends/requests/:id/accept` | ✅ | Accept request. 404 `Request not found` across a block (or when the block lookup fails), the same as for a request that does not exist. |
| POST | `/friends/requests/:id/reject` | ✅ | Reject request. Same 404 rule as accept. |
| DELETE | `/friends/:user_id` | ✅ | Remove friend |

---

## Personal task lists (Púca Notes)

A Púca Notes note is a personal task list ([`docs/NOTES.md`](NOTES.md)).
`title`, `body` and `attachments` are encrypt-to-self envelopes; the server
refuses a `body` or `attachments` value that is not one (400).

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/task-lists/features` | ✅ | What this server supports for lists: `{ body, attachments, trash, trash_retention_days, max_body_len, server_now_ms, content_rev, idempotent_creates }` (`trash_retention_days` 0 = kept until emptied; `server_now_ms` is the server's clock, which a client purging its own expired trash measures against instead of the device clock; `content_rev` = this server honours `expect_rev`, `idempotent_creates` = it honours `op_key`). An older server answers with an error (405), or omits the newer keys, which clients read as "none of it" — the detection does not depend on the account having lists. |
| GET | `/task-lists` | ✅ | Your live lists with progress counts, `body`, `attachments`, `trashed_at` (null on every live list), `is_self` (true only for the Notes-to-self list, which cannot be trashed) and `content_rev` (always present from a 069 server: how many times this note's own `title`/`body`/`attachments` were written — an item write never moves it). Trashed lists are not listed. `?trashed=true` lists only the trash, most recently trashed first. |
| POST | `/task-lists` | ✅ | Create a list: `title` (required), optional `body` and `attachments`. Optional `op_key`: a RANDOM client id for this one create, 16–64 url-safe characters (a bad shape is a 400), repeated on every retry. A replay of a key already used is answered **200 with the note that create already made** — same id, same `created_at` — and nothing new is written; 409 if that note has since been deleted, or if that key was spent on an item rather than a note (a key belongs to one create, and the two id spaces are independent). Absent = today's unguarded create, so older clients are unaffected. Keys are per account and are swept after `NOTES_OP_KEY_RETENTION_HOURS` (default 24; 0 keeps them). |
| PATCH | `/task-lists/:id` | ✅ | Change `title`, `body` and/or `attachments`; each is optional (absent = unchanged, `""` clears `body`/`attachments`), an empty request is a 400. Optional `expect_rev`: the `content_rev` this edit is based on — a mismatch is **409 with a JSON body** `{"conflict":"stale","content_rev":…,"title":…,"body":…,"attachments":…}` (the sealed current copy, exactly what a GET would have returned) and **nothing is written**; absent = no check. A success answers `{ "content_rev": <new> }`, so a run of saves needs no refetch between them. Still 409 (plain text) while the list is in the trash, and 409 for an edit that would downgrade a newer envelope (`reads_up_to`, as for tasks) — a client must treat an unrecognised 409 as it always did. `body` over 64 KiB of envelope is a 413. |
| POST | `/task-lists/:id/trash` | ✅ | Move a list to the trash: `{ trashed_at }`. Idempotent — a second call keeps the first time. 400 for the Notes-to-self list; 404 for anyone else's list. While trashed, every write to the list or its items is a 409, its items leave `GET /task-reminders`, and the six-hourly sweep deletes it once it is older than `NOTES_TRASH_RETENTION_DAYS` (default 30). |
| POST | `/task-lists/:id/restore` | ✅ | Take a list out of the trash (a no-op 200 on a live list). 404 for anyone else's list. |
| DELETE | `/task-lists/:id` | ✅ | Delete a list and its items immediately and for good, trashed or not. The uploads its sealed attachment refs name are not touched — the server cannot read them; clients delete those with `DELETE /files/:id` first. |

A lookup of the list or of an item that FAILS is a `503` with `Retry-After: 2`
on every list route above and on the items (`/task-lists/:id/tasks`, and
`PATCH`, `DELETE`, `/move` and `/reorder` on `/tasks/:id`), never the 404
`List not found` or `Task not found`: Púca Notes drops a queued edit that the
server refuses with a 404, and retries one that gets a 503. A `/move` whose
neighbour lookup fails is a 503 too, not the 200 of an item already at the
edge.

## Task timing (calendar, repeats, snooze)

Migration 066. `schedule` and `snooze` are client-sealed envelopes (never
plaintext — a non-envelope value is 400; on a checklist-channel item only a
v3 channel envelope, `"t":"ch"` with `v` ≥ 3, is accepted — an unbound v2 or
a self envelope is 400) with the same three-state contract as
`attachments`: absent = keep, `""` = clear, value = set. Every task response
carries `schedule`, `snooze` and `updated_at` keys (null when unset), and from
migration 071 `schedule_changed_at`: when the item was created or its
schedule, tick or parent last changed (rendered like `updated_at`; a text,
attachment, due-time or snooze edit does not move it). What the server can
see of them is in `docs/SECURITY_MODEL.md` §2.

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/task-features` | ✅ | `{"version":1,"features":["schedule","snooze","updated_at","schedule_changed_at","expect_due_at","recurrence_aware","expect_schedules_as_of","reopen_subtree","reminder_feed_v2","op_key"]}`. Static. A server older than 066 answers 404, which clients read as "none of these" — the probe works for a note with no tasks, where a `[]` list response carries no keys to detect. |
| PATCH | `/tasks/:task_id` | ✅ | Adds `schedule` (creator or MANAGE_TASKS, like the description; sealed cap 16 KiB), `snooze` (COMPLETE_TASKS or MANAGE_TASKS, like ticking; cap 1 KiB), `expect_due_at` (compare-and-swap on `due_at`: `""` = expect NULL; a mismatch is 409 and nothing is written), `recurrence_aware` (default false: completing an item whose subtree carries any schedule is **409** without it, so an older client cannot silently end a repeating series), `expect_schedules_as_of` (RFC3339: the newest `schedule_changed_at` the client saw on the item — and, for a completion, on its subtree; `updated_at` from a server older than 071, which is never behind it — echoed as the server rendered it. A completion is **409** when an open row with a schedule under it — or a row between that one and the item — changed after it; an advance (anything stamped that is not a completion) is **409** when the item itself changed after it, its repeat removed included, or when it has no schedule at all. The item's own row is judged again inside the write, so a change committed during the request is refused too, and nothing is written; a row deleted meanwhile is 404. Absent = no check; not RFC3339 = 400) and `reopen_subtree` (reopens everything under the item). The envelope downgrade guard covers `schedule` and `snooze`. |
| POST | `/task-lists/:list_id/tasks` | ✅ | Also accepts `schedule` (as does `POST /channels/:channel_id/tasks`), so an item and its timing land in one request. Both create routes also accept `op_key`, with the same contract as `POST /task-lists`: a replay is answered with the item that create already made (same id, same position), and no `ChecklistUpdate` is broadcast for it; a key spent on a note is a 409 here, and vice versa. A replay is recognised **before** the request is judged as a new one, so a checklist standing at its 2000-item limit — or one whose parent item has since been deleted — still answers the retry with the item rather than a 400 the client would read as "it was never saved". |
| GET | `/task-reminders` | ✅ | Each row adds `created_by` and its sealed `schedule` and `snooze`. The 100 most recent past-due rows and the 400 soonest upcoming ones are selected separately, so a pile of never-ticked past items cannot push every future reminder out of the feed. A channel task is left out once its channel can no longer be seen; when a channel's permissions cannot be READ, the whole feed is a `503` with `Retry-After: 2`, never a `200` that leaves that channel's reminders out (Púca Notes and the web loop forget every reminder that a successful feed no longer lists). |

---

## WebSocket

**URL:** `ws://localhost:3000/ws`, authenticated with the WebSocket
subprotocol header `Sec-WebSocket-Protocol: bearer, <JWT>` (the server echoes
`bearer` back as the selected protocol). A token in the query string
(`?token=`) is **refused** since 0.9.1 — it used to land verbatim in every
proxy access log.

**Client capabilities and device kind.** The URL also says what the client
can read and what it is: `/ws?caps=own_voice,presence,games,push_away,read_elsewhere&kind=<desktop|mobile|browser>[&form=tablet]`,
all optional. `caps` is ONE comma-separated list carrying every capability
(`own_voice`: the account's call on another device, below; `presence`: idle
and away, below; `games`: the in-call card games, below; `push_away`: the web
app saying when its page cannot notify by itself, below; `read_elsewhere`: a
conversation read on another device of the account, below); names are trimmed
and compared case-insensitively, and an
unknown name is ignored, so a client can announce what an older server has
never heard of. A query parameter rather than a frame because an older server
ignores a parameter it does not know, whereas an unknown client→server frame
draws an `Error`. **Send each parameter at most once:** a repeated `caps=` (or
`kind=`, or any other parameter the server reads) fails the upgrade with
`400 Bad Request` (`Failed to deserialize query string: duplicate field ...`)
before authentication, so two features must share the one list, never each
append their own `caps=`. `kind` outside the three is
dropped, and it is self-reported — it only labels the account's own devices
to each other. `form=tablet` beside `kind=mobile` says the device is a tablet
(the official client sends it for a touch screen whose short side is 600 CSS
px or more; a phone sends no `form`). Any other `form`, or one beside another
kind, is ignored. It is a parameter of its own, not a fourth kind, so a
server that predates it ignores it and records `mobile`; frames carry it as
`device_form` / `by_form` beside `mobile`, so a client that predates it reads
`mobile` and says "your phone".

Frames are `{"type": "<Variant>", "payload": {...}}`; the variants and their
payloads are defined in `src/protocol.rs` (`ClientMessage` / `ServerMessage`),
which is the source of truth — the list is long and changes with every release.

**Media announcements are permission-gated and come first.** `CameraStart` and
`ScreenShareStart` are refused with an `Error` frame when the caller lacks
`VIDEO` / `STREAM` in the voice channel (`"You don't have permission to turn on
your camera in this channel"`, `"…to share your screen in this channel"`) or is
not in the room (`"Not in this room"`). An accepted announcement is broadcast to
every member **including the sender** as `CameraStarted` / `ScreenShareStarted`;
the official client publishes its tracks only after that echo, and mesh
receivers render a peer's video only while the server has announced it — a
track that arrives without an announcement is held, not shown.

**Voice rooms: joining and the right to speak.** `JoinRoom` for a
`voice_<id>` room needs `VIEW_CHANNEL` and `CONNECT`. A member who can see the
channel but lacks `CONNECT` is refused with `"You don't have permission to join
this voice channel"`; a non-member, a member who cannot see the channel, and a
channel that does not exist all get the same `"Not a member of this channel's
server"`, so the refusal says nothing about a channel the caller cannot see.
`SPEAK` is not needed to join. Instead the server is the authority for each
occupant's speak right and tells the room with a server→client frame:

```json
{"type":"VoiceSpeakState","payload":{"room_id":"voice_42","user_id":7,"can_speak":false}}
{"type":"VoiceSpeakState","payload":{"room_id":"voice_42","user_id":7,"can_speak":false,"receives":false}}
{"type":"VoiceSpeakState","payload":{"room_id":"voice_42","user_id":7,"can_speak":false,"receives":false,"stream_only":true}}
```

`stream_only` is present, and `true`, only for a member capped by
`STREAM_ONLY`; when it is absent the member is not. Clients leave such a
member out of spoken join/leave announcements and, for a viewer who chose
**From stream-only accounts** under **Open streams automatically** (Off by
default), start watching its share without a click. Same frames, same
delivery, as `can_speak` and `receives`; a change mid-call reaches the room
through the perms sweep. Pinned by
`frontend/src/tests/fixtures/voiceSpeakStateStreamOnly.json`.

`receives` is present, and `false`, only for a member whose roles carry
`NO_RECEIVE` ([STREAM_ONLY.md](STREAM_ONLY.md)); when it is absent the member
receives. It rides the same frames, to the same connections, on the same
changes as `can_speak`. A client reading `false` for a peer sends that peer no
audio or video; read for itself, it plays nothing it is sent. On an SFU
channel the join token of such a member carries `canSubscribe: false`, and a
change mid-call is applied to the live session through `UpdateParticipant`.
The second shape is pinned by
`frontend/src/tests/fixtures/voiceSpeakStateNoReceive.json`.

A member capped by `STREAM_ONLY` resolves to no permissions in every channel
but the voice channels opened for one of its roles, so `JoinRoom` refuses it
every other room with the generic text; it is also refused the
`channel_<id>` room of an opened voice channel, and a `ChatMessage` in a
voice room that is not a status ping is not relayed to it.

`can_speak` is the member's channel-effective `SPEAK` (role permissions layered
with the channel's overwrites; `ADMINISTRATOR` and the server owner always
have it). It is sent only for voice rooms: to the joining connection right
after its `RoomJoined`, one frame for every member then in the room (itself
included, each an explicit `true`/`false`); to every other occupant, and to
the joiner's own other connections already in the room, the joiner's frame;
and, when a permission change flips the right of someone who stays in the
room, to every other occupant and to that member's connections in the room.
A connection of the member that is not in the room is not told. A join that
races a permission change is resolved again by a further sweep, so the last
frame a room sees is the newest answer. Mesh voice is
peer-to-peer, so the server cannot silence anyone itself: a client that reads
`false` for itself does not transmit, and every receiver refuses audio from a
member flagged `false`. The shape is pinned by
`frontend/src/tests/fixtures/voiceSpeakState.json`, which the server's and the
client's tests both parse. On an SFU (`sfu_mode`) channel the right is also
enforced by LiveKit itself, independently of whether the member's socket stays
in `voice_<id>`: a join token grants the `microphone` source only with `SPEAK`,
and whenever a live session's microphone grant no longer matches the member's
current `SPEAK` (a permission change mid-call, or a join with a token minted
before one), the server changes it through LiveKit's `UpdateParticipant`.
LiveKit then unpublishes a microphone the new grant does not allow, and the
member stays in the call, listening. Only the microphone moves on a live
session, including every call in progress when the server restarts. The one
exception is a join-time grant LiveKit did not confirm: that session's grant
is then treated as unknown, and the next permission change sends it the
whole grant. `VIDEO` and `STREAM` are checked by the server when a camera or
screen share starts (`CameraStart` and `ScreenShareStart` are refused without
them), on both transports; a camera or share already running is not stopped.
LiveKit's own grant of them, a deny as well as an allow, is brought up to date
at the member's next join, including a rejoin with a token minted earlier.
Until then, on an SFU channel, the start check binds Púca's own client only: a
modified client that skips it can still publish what its join grant allowed.
LiveKit can only be told about a session the server knows, which it learns
from the `participant_joined` webhook or from the resync that
`LIVEKIT_API_URL` enables (see `deploy/livekit/README.md`); with neither, the
SFU side of all of this rests on the join token alone.

**Rooms (0.9.5).** A `LeaveRoom` for a room this connection never joined is
ignored — no `UserLeft` is broadcast (it used to be, into rooms the caller
could not see). Fully leaving a voice room retracts the leaver's media to the
room (`StreamStopped`, plus `ScreenShareStopped` / `CameraStopped` for what
this connection had announced) whether or not `StopStream` was sent first; the
official client closes its peer connection to anyone the roster drops. A
`JoinRoom` that the server refuses after admitting the connection (its
permission re-check comes back negative) removes only that connection. If the
user had been announced in the room, through this connection or another one
that has since gone, the refusal is announced like a `LeaveRoom` (`RoomLeft`
to the connection, `UserLeft` and media retractions to the room when the
user has fully left); a user never announced is not. A
`ChatMessage` into a `voice_<id>` room is gated like one into `channel_<id>`:
VIEW and `SEND_MESSAGES` (`Not a member of this channel's server` otherwise),
then the member-timeout deny list (`Could not verify timeout status` when the
database cannot answer) — with one carve-out: a `content` that starts with
`__VOICE_STATUS__` (the mute / deafen / clip-armed ping) sent by a connection
currently joined to that voice room is admitted on VIEW + `CONNECT` alone and
skips the timeout check. A ping from a connection not in the room, or any
other content, keeps the full gate.

**The account's call on another device.** A client that can show "You're in
Lounge on your PC" says so by putting `own_voice` in its `caps` list, and its
device kind in `kind` (see *Client capabilities and device kind* above). Only
such a connection, never a delivery socket, is sent

```json
{"type":"OwnVoiceState","payload":{"room_id":"voice_42","channel_id":42,"server_id":"…","channel_name":"Lounge","server_name":"Friends","here":false,"device":"desktop","device_form":null,"self_muted":true,"deafened":false}}
```

once right after connecting (every key present, `null` when the account is in
no voice room) and again to every such connection of the account whenever the
account's voice membership changes. `here` is true on the connection(s) in
the room; `device` is the kind another connection in the room reported, and
`device_form` is `"tablet"` when that is a `mobile` device that said
`form=tablet` (null otherwise; absent from a server before it). The
frame's arrival is also the client's proof that THIS socket's server
understands the two requests below; a server that predates them answers an
unknown client frame with an `Error`, so the official client sends neither
until it has the frame. The shape is pinned by
`frontend/src/tests/fixtures/ownVoiceState.json`, parsed by both sides' tests.
`self_muted` and `deafened` are the member's own mute choice and deafen in
that call, as the device in it last reported them in its `__VOICE_STATUS__`
room ping (`selfMuted` when the client sends it, else `muted`); null until it
has reported, so a device joining by Move here starts the call as it was.

- `LeaveOwnVoice { room_id }` ends the call on the account's OTHER
  connections in that voice room. There is no target: it acts only on the
  sender's own account, and a room the call is no longer in ends nothing (the
  sender is sent a fresh `OwnVoiceState`; never an `Error`).
- A device whose socket died in a voice call is out of the room at once, but
  the account's other devices are told only after the rejoin grace
  (`WS_REJOIN_GRACE_SECS`), so their bar still offers Leave / Move here for
  it. A `LeaveOwnVoice` for that room, or any deliberate voice `JoinRoom`
  (with or without `take_over`), sent within the grace plus 15 s marks that
  device's sign-in session like a displaced one, so its replay below does not
  rejoin.
- `JoinRoom { room_id, take_over: true }` ("Move here") joins this connection
  first and only then takes the account's other connections out of that room,
  so the room never sees the user leave: no `UserLeft`, no `StreamStopped`,
  no `UserJoined`; the voice claim passes to the new connection, and only a
  share or camera that lived on the old device is retracted. On an SFU channel
  the server removes exactly the LiveKit sessions minted by the old device's
  session (`sfu-token` records which session minted each identity), never the
  new device's.
- `JoinRoom { …, replay: true }` marks the client re-sending a room it
  remembers after its socket came back. A replayed voice join is refused —
  answered with a `RoomLeft` (`reason` `"moved"`, `"left_elsewhere"` or `"mode_ended"`),
  never an `Error` — when another device of the account has since ended or
  moved the call away from this session (Leave, Move here, or joining another
  voice channel), and whenever the account's call is live on another device
  at all (a connection of another sign-in session, in this or any other voice
  room; a reconnect of the same device keeps its session and rejoins). So a
  laptop that slept through its `RoomLeft`, or whose call moved while it was
  already gone, neither rejoins with an open microphone nor takes the call
  back. A deliberate join (no `replay`) always works and clears that mark.

The displaced connection, and only it, is sent
`RoomLeft { room_id, reason, by, by_form }`: `reason` is `"moved"` (Move here, the
same channel tapped on the other device, or another voice channel joined
there) or `"left_elsewhere"` (Leave), `by` the kind of device that did it,
and `by_form` `"tablet"` when that was a `mobile` device that said
`form=tablet` (absent otherwise, so a phone's frame is the one it always was).
A server mode turning off, or switching to one that does not list the channel, sends
`reason` `"mode_ended"` to the connections that held the call, with no `by`.
Every other `RoomLeft` is unchanged and carries neither field. A connection
that is not itself in a voice room cannot touch the account's call in it:
its `StopStream`, `ScreenShareStop` and `CameraStop` are no-ops — so a
displaced client's ordinary teardown, which sends all of these, cannot
retract the call that moved. Its `StartStream`, `ScreenShareStart` and
`CameraStart` are ignored without an `Error` when the account is in that room
on another connection, or when this session's replay of the room was refused
as above (the client re-claims its media right after its replay); any other
connection that is not in the room is answered `Not in this room` as before.

**Frames parked for an offline device are re-authorised when it connects.** A
`MessageNotification` is dropped when the channel is no longer visible; a
`ClipPending` when the recipient can no longer VIEW the clip's voice channel
(the same rule as the REST clip routes: the voice channel gates participation,
and a target channel the approver cannot view is redacted, never a refusal); a
`DirectMessage` and a `FileOffered` when a block or a DM-consent change now
forbids the pair (the file offer stays parked and later expires as "never came
online"). `UserOnline` / `UserOffline` are never sent to an account with a
block in either direction, and the REST member lists and user search report
the same pair as offline.

**Idle and away presence.** A client announces it by putting `presence` in
its `caps` list (see *Client capabilities and device kind* above) — not by a
frame, because an older server answers an unknown client→server **frame**
with an `Error` (which the stock client shows as a notice). The announcement is
latched for the life of the socket. A server that supports a capability
confirms it to that connection only, right after connect:

```json
{"type":"ServerFeatures","payload":{"features":["presence"]}}
```

An older server sends nothing, so a client assumes nothing until this arrives,
per socket — a reconnect may land on an older host. With `presence`
confirmed, the client reports its own local activity on a **transition** only
(and once on each socket that confirms it):

```json
{"type":"SetActivity","payload":{"inactive_secs":null}}
{"type":"SetActivity","payload":{"inactive_secs":75}}
```

`null` means someone is active at this device; a number means nobody has been,
for that many seconds (clamped to a day). The server owns both clocks: a user
is `idle` after **10 minutes** and `away` after **1 hour** of combined
inactivity, the most active of their connections deciding; any report of
activity brings them straight back. A connection that never announced the
capability (an older client) counts as active; the phone's delivery socket and
headless device sessions (the LAN waker, the sign-in-screen service — their
tokens come from `/devices/token`) do not count at all, and a user online
through nothing else reads `away`. A `SetActivity` from a connection that did
not announce the capability is ignored, never answered with an `Error`. One
over its own small rate limit (6 burst, one per 5 s) is still **taken** —
silently, with no `Error` — and only its immediate broadcast is skipped: the
client reports transitions once and never repeats one, so dropping it would
leave the server holding a stale state; the next sweep publishes the change.
A new connection is not itself taken as activity: until its first report it
carries whatever the user's other connections say (active if nothing is
known), so a reconnect does not flash an idle or away user online.
Changes go out as:

```json
{"type":"UserStatus","payload":{"user_id":7,"status":"idle"}}
```

`status` is `online`, `idle` or `away` (a client reads any other value as
online). It is sent **only** to connections that announced `presence` — an
older client keeps receiving just `UserOnline` / `UserOffline` — to the same
audience as `UserOnline` (shared servers and friends, blocks removed) plus the
user's own devices; never for a user with "Show online status" off (their own
devices still see it); and as plain `online` to others when the user has
"Show when I'm idle or away" off (`show_idle_status` in `GET`/`PATCH
/profile`, default on; absent from an older server's profile). A
`UserOnline` means plain `online` until a `UserStatus` says otherwise. A
user's status is broadcast at most once per 10 seconds when it drops (a
return to online is never held); a held change is delivered by the server's
sweep. The shapes are pinned by `frontend/src/tests/fixtures/userStatus.json`
and `serverFeatures.json`, which both sides' tests parse.

**Web Push: a page that cannot notify by itself.** A browser that turned Web
Push on is pushed only while it is away (see *Web Push (the web app)*). A
client that puts `push_away` in its `caps` list, and whose socket's
`ServerFeatures` confirms it, may say when its page cannot show a notification
by itself, and when it can again:

```json
{"type":"SetPushAway","payload":{"away":true}}
{"type":"SetPushAway","payload":{"away":false}}
{"type":"SetPushAway","payload":{"away":true,"carried":true}}
```

The third is the first word of a NEW socket from a page that has been away
without a break since it last said so (a phone that reconnected in the
background): the browser goes away as with the first, but the moment it
really left is kept, so what arrived since is still named and the reconnect
does not count as a return. The server honours `carried` only as a
connection's first report; after any other it is a plain `away`.

The web app sends them only where this account has turned Web Push on in that
browser: `true` when it goes to the background on an iPhone, iPad or Android
device, and as any page is closed (`pagehide`), and `false` back on screen;
never from a desktop browser's hidden tab, which keeps running and notifies by
itself, nor from the desktop or Android apps. From `true` that
connection no longer keeps its browser present, so a message wakes it although
the socket is still up (iOS freezes the page within seconds; the socket stays
until the 75 s idle reaper takes it), and only what arrives after it is named
to the woken worker. A connection starts present. The frame is never answered
and never an `Error`; from a delivery socket it changes nothing. A server that
does not confirm the capability is never sent it, and a client that never
announces it is never told (an older client is pushed, as before, once its
socket is gone). Shape pinned by `frontend/src/tests/fixtures/pushAway.json`.

**Read on another device.** A client that puts `read_elsewhere` in its `caps`
list, and whose socket's `ServerFeatures` confirms it, says when it has READ a
conversation: when it marks it read for itself, by the rule its own unread
marks follow (`frontend/src/api/conversationReads.ts`; docs/USER_GUIDE.md,
*When a read counts*: shown and in front of its person, not locked, the
messages on screen with nothing over them and at their newest, the window used
in the last minute), once per socket until something new arrives in it; a read
made before a socket is never sent over it (what came while the socket was
down was never on that device's screen); a channel by id or a DM by
conversation id:

```json
{"type":"ConversationSeen","payload":{"channel_id":42}}
{"type":"ConversationSeen","payload":{"conversation_id":"<uuid>"}}
```

It moves no read cursor (`POST /channels/:id/read` does). The server checks the
account may read it (`VIEW_CHANNEL`; a participant of the DM) and tells the
account's OTHER connections that announced `read_elsewhere`, so each takes its
notification of that conversation away. `POST /servers/:id/read` tells them
too, after its write, with every channel it marked and `whole_server`:

```json
{"type":"ConversationRead","payload":{"server_id":"<id>","channel_ids":[42]}}
{"type":"ConversationRead","payload":{"server_id":"<id>","channel_ids":[42,43],"whole_server":true}}
{"type":"ConversationRead","payload":{"conversation_id":"<uuid>"}}
```

Ids only: no content, no sender, no count. Never to the connection that sent
the `ConversationSeen` (for the REST route, never to any connection of the
session that asked), never to another account, never to a delivery socket,
never to a client that did not announce it; a read the account may not make
(a hidden channel, somebody else's DM, a lookup that failed) tells nobody and
is never answered or an `Error`. A browser whose page is not up learns of it
from `/push/web/pending`'s `read` at its next push: a read is never pushed.
Shapes pinned by `frontend/src/tests/fixtures/readElsewhere.json`, which both
sides' tests parse.

### Games (Poker, Blackjack in a voice call)

A client that reads the game frames puts `games` in its `caps` list; a server
that plays games confirms it in `ServerFeatures`. Send a game frame only on a
socket that confirmed it (a reconnect may land on an older host, which answers
an unknown frame with an `Error`). Whether this server's owner allows games is
`games_enabled` on the server object (`GET /servers`); it is ON by default for
every server, new and existing, and the owner can switch it off. Clients show
games as Discord-style activities: a launcher in the call's controls, a notice
and a tile for everyone in the call ([GAMES.md](GAMES.md#activities)).
The full contract - every view field, event, refusal code and end reason, with
the JSON fixtures both sides' tests parse - is [GAMES.md](GAMES.md#frames);
this is the summary.

Every frame, both ways, carries `room_id` (the call, `voice_<channel id>`).
One table per call, of either game; `table_id` is a safe JavaScript integer,
never reused while the server runs. Nothing persists: a restart ends every
table, and chips are free and per table.

| Client frame | Payload (besides `room_id`) | Who |
|---|---|---|
| `GameCreate` | `kind` (`holdem`/`blackjack`), `config` (optional: `starting_stack`; `small_blind`/`big_blind` or `min_bet`/`max_bet`) | in the call, `CONNECT` + `PLAY_GAMES` |
| `GameSit` | `table_id`, `seat` | same |
| `GameStand` | `table_id` | seated (get up; not the Blackjack action) |
| `GameAct` | `table_id`, `turn` `{hand_no, turn_seq}`, `action` | seated, your turn |
| `GameBet`, `GameClearBet` | `table_id` (+ `amount`) | seated, Blackjack, between rounds |
| `GameSitOut`, `GameSitIn`, `GameRebuy`, `GameShowCards` | `table_id` | seated |
| `GameResync` | `table_id` | in the call; at most one a second per connection |
| `GameClose`, `GameRemovePlayer` | `table_id` (+ `seat`, `user_id`) | in the call, `MOVE_MEMBERS` |

| Server frame | When |
|---|---|
| `GameTable {table_id, version, view, opened_by}` | the table opened (to everyone in the call); after your `RoomJoined` for a call that has a table; in answer to `GameResync`; when something only the server knows changed (a seat's `away`, a countdown). `opened_by` is the user id of whoever opened it (for "<name> started Poker"); absent only where nobody did |
| `GameEvents {table_id, version, events, view}` | an engine call: its public events (the same for everyone) and the table after them as THIS connection may see it |
| `GameEnded {table_id, reason}` | the table is gone (`closed`, `call_ended`, `idle`, `disabled`, `channel_deleted`), or the answer to a frame naming a table that is not open in that room (`gone`, which is also what a restart looks like) |
| `GameRefused {table_id, op, code, ...}` | your frame was refused; to you only, never as an `Error` |
| `GamesEnabled {server_id, games_enabled}` | the owner switched games on or off for that server: sent right after the change committed (after every table already ended, for off), carrying the value then STORED (two quick toggles converge on the row), and sent even if the owner's request was dropped after the commit, to EVERY connection of every member of the server that announced `games` - in a call or not - so the launcher appears or goes without a reload. Not a table frame: it names no `room_id` |

Game frames go to one connection at a time, and only to connections that
announced `games` AND are in the call; never to a delivery socket, never to a
connection of yours that is not in the call. `GamesEnabled` follows the same
capability rule but goes to every member's `games` connections, in a call or
not; a client that did not announce `games` never receives either. A view carries your own hole
cards and nobody else's (a face-down card is `"??"`); `legal` appears only in
the view of the seat whose turn it is. `version` goes up by exactly one per
change, so a client that missed a frame (`try_send` drops under backpressure)
applies the next one's view without animating. `clock_ms` and
`next_deal_in_ms` are relative milliseconds as of the frame. The turn clock is
30 s (check if free, else fold; Blackjack: stand); two expiries in a row sit a
player out. A player who leaves the call keeps their seat, stack and cards for
the rejoin grace (`WS_REJOIN_GRACE_SECS`, `away` in the view), then gets up
(mid-hand: folded); a player removed from the call by a moderator, or who
loses `PLAY_GAMES`, gets up at once - also when the loss happened while they
were away from the call: their next `JoinRoom` stands them up. Blackjack deals
when every player at the table has bet, 1.5 s after the last bet (or 15 s after
the first bet, whichever comes first). A room id is only its canonical spelling
(`voice_42`, never `voice_042`): any other spelling is refused at `JoinRoom`
and answered `not_a_voice_room` by the game frames.

---

*Last Updated: 2026-10-03*
