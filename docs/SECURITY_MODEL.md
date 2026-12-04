# Púca security model: what it protects, and what it does not

You have read access to this repository. This document exists so you can use it.

Every claim below names the file and, where it matters, the function or constant that
enforces it — search for the name: line numbers drift with every release, names do not —
and, where possible, a command you can run yourself. Where the answer is unflattering, it is written down as plainly as the
answers that aren't — because you can check, and anything omitted here would read as
concealment when you found it.

Two things this document will not do: it will not tell you the software is safe, and it
will not tell you a closed-source competitor is bad. Both would be easy to write and neither would survive
you reading the code.

Verified against the tree you are reading. Pinning a version number here would go stale
the next time anything ships — as it already did once — so the commands below are the
claim, not the numbers beside them. Re-run them; they are cheap.

**Why the history starts at a single commit.** The published history begins with one root
commit, on purpose — anything after it is ordinary development you can review normally.
What preceded that root commit was the private development of one person's own deployment, and
it named their servers, containers and home network throughout. Publishing a redacted
history would ask you to trust that every redaction pass caught everything. So the tree is
published and the history is not. That costs you the ability to review the change history —
which is a real loss, and is exactly the kind of thing this document exists to state
plainly rather than let you discover. Every claim below is about code you can read now.

---

## 1. What you are actually being asked to trust

Not one thing. Three, and they fail independently:

| # | You are trusting | What it means if it's wrong |
|---|---|---|
| 1 | **The person running the server** | They see all metadata, can impersonate any account, and can serve you a malicious *web* client. They cannot read properly-encrypted content, and cannot take over your machine. |
| 2 | **The binary you install** | The desktop app is built on one person's Windows machine, is not reproducible, and is not code-signed. If that build is bad, nothing else in this document matters. |
| 3 | **This code** | One author, no second reviewer, and no external audit. |

Most of the reassuring facts in this document are about **#1**. They are cryptographic and
they hold. Almost none of them help with **#2** or **#3**, which are trust decisions about
a person and a process, not about mathematics.

Self-hosting **relocates** trust. It does not remove it. With a hosted closed-source tool you
trust a vendor's PKI, which you cannot inspect. Here you trust whoever runs the server and builds
the installer — and you *can* inspect that. That is the actual trade, stated honestly.

### Known limits, in one place

Each of these is explained where it belongs; this is the list to read before deciding
whether the tool fits your threat model.

- **Metadata is visible to the operator.** Who talks to whom, when, how much, which
  channels and calls you are in. Content is sealed; the shape of your life on the server
  is not (§2). This is the largest gap between this tool and a metadata-minimising
  messenger such as Signal.
- **Forward secrecy is per session, not per message.** A stolen session key opens what
  was sent to that device during that session, and there is no ratcheting to heal after a
  device compromise. The 12-word recovery code is a root secret that opens all history, by
  design, so history survives losing every device (§7).
- **The browser client runs whatever the server serves.** An operator, or anyone who
  controls the CDN in front of the server, can hand a web user modified JavaScript. The
  desktop and Android apps update only over signed channels whose keys never touch the
  server; use those if this matters to you (§1, trust #1).
- **Calls are end-to-end encrypted only where the engine allows it.** Chromium-based
  clients seal media frames through `createEncodedStreams`, and Firefox 117+ and Safari
  15.4+ (iPhone and iPad included) through the standard `RTCRtpScriptTransform`; Safari
  runs the same code but has not yet been tried on a device. An engine with neither falls
  back to transport encryption with a notice, and "Require encryption for calls" (on by
  default) refuses rather than falls back (§4).
- **Nothing here is post-quantum.** Every key agreement is X25519. A future quantum
  computer could recover those keys from the public halves, and the ciphertext it would
  need is exactly what the database stores indefinitely — the "harvest now, decrypt
  later" case. No such machine exists today; treat content as secret for years, not
  decades, until a hybrid key agreement lands.
- **No outside human has audited this.** It has been reviewed hard, repeatedly and
  adversarially, by machines, and its findings fixed (§8); an independent cryptographer
  has not read it. The DM v4 design shipped in 0.9.3 is days old.
- **A decrypted attachment is a readable file on your device while it is on screen** —
  in the Android app always, on a PC when it runs short of memory. The browser engine
  writes the files a page has decrypted to its own storage as they are, and a page
  cannot tell it not to. Púca keeps that to what you are looking at, lets go
  of it when you scroll away or switch apps, and the Android app removes what a crash
  left the next time it starts; a crash or a kill of the app with media on screen
  leaves those files until then (§3, *Decrypted attachments on your own storage*).
- **The Windows build is not code-signed** until the operator buys a certificate; the
  pipeline is in place and idle (`docs/CODE_SIGNING.md`).
- **Personal notes' sealed fields are not bound to where they are stored.** The operator
  can move or replay your own note text and picture lists between your own notes without
  the client noticing, though never read them (§2, "Can do").
- **A sign-in in the Púca desktop or Android app, or the Púca Notes phone app, stays signed in for up to a year unless you say otherwise.**
  Their sign-in forms tick *Stay signed in on this device* by default (a browser's
  starts clear and has to be ticked; the answer is stored per device and shared by both
  forms): the token then lives
  30 days and renews on use, up to a year from the sign-in, and on the Notes phone app the
  background reminder check is use. In a browser Notes and Púca share one token, so the web
  app gets the same session. A copied token is therefore good for up to 30 days, renewable
  until the year is up, unless the session is ended. It also reads this account's
  password-wrapped seed (`GET /keys/wrap`): the same offline target a database thief
  gets (§7), for one account, crackable only as far as the password is weak; it cannot
  rewrite it without a fresh password proof. A renewal never extends a token past
  the year: its expiry is clamped to it. (The one exception is transitional: a token that a
  server from before that clamp renewed in the session's last month keeps the expiry it was
  given, at most 30 days past the year.) From another device, ending the session takes *Sign
  out of every device* or a password change; revoking a device does not reach a Notes
  session, which proves no device (`docs/NOTES.md`, *Staying signed in*).

---

## 2. What the server operator can see

### Cannot read

Message and DM bodies, attachments, and voice/screen media, **provided they were encrypted
by a real client** (see §3 and §4 for what that proviso is doing).

### Can see, unavoidably

- Who talks to whom, and when
- Message sizes and timing; channel membership; epoch numbers
- Presence/online state, voice-channel join and leave events, and when each
  of your devices last went quiet or came back (idle/away presence, below)
- A server's modes (docs/SERVER_MODES.md): their names and which channels they
  list, their background picture and accent colour, which one is on, who switched
  it and when, and when its voice channels last had someone in them
- For a personal note (Púca Notes, migration 065): whether it has text,
  pictures or a voice note and roughly how much (the sealed envelopes' sizes,
  which also hint at how many pictures), the encrypted uploads themselves as
  it sees any upload, and when you moved the note to the trash and restored it
  (`trashed_at`, plaintext timing like a due time). The text, the pictures,
  the recordings and WHICH uploads a note uses stay sealed — a recording is
  uploaded through exactly the same seal as a photo, so the operator sees one
  more encrypted blob and its size (which hints at how long it is) and cannot
  tell a recording from a picture. That is also why the server cannot delete a
  note's uploads itself when its trash time runs out (`docs/NOTES.md`). A
  transcript, where the phone makes one, is made ON the phone and stored as
  ordinary sealed note text; the recording is never sent anywhere to be
  transcribed. A web address inside a note's text or an item is found and
  rendered as a link entirely on the device, with no request of any kind, so
  neither the server nor the site learns that the note holds a link or that it
  is being read (`docs/NOTES.md`, *Links in a note*).
- IP addresses and device tokens
- When a phone with the Púca Notes app is alive: while signed in, the app
  asks `GET /task-reminders` about once an hour even while it is closed (and
  once more just before a reminder fires), so the operator sees that phone's
  requests, their timing and its IP, and the session keeps renewing while the
  app is unopened — for up to **a year** from the sign-in when it was opened
  with *Stay signed in on this device*, which the Notes app's sign-in ticks by
  default (30 days without it), and killed by *Sign out of every device* or a password
  change. Revoking the phone under My Devices does NOT end it: Notes never
  proves a device, so its session is bound to none (`docs/NOTES.md`, *Staying
  signed in*). The request carries nothing new: the feed is task ids and due
  times, which the server already holds in clear. The copy of the session
  token this needs lives in the app's private storage, excluded from backup
  and device transfer. Nothing about saved places is ever sent (they stay on
  the phone), and no notification carries note text.
- Which app is asking for updates, and when: the Android update check is
  unauthenticated and names its channel (`?variant=lite` for Púca Lite,
  `?variant=notes` for the Púca Notes app), so the operator's logs show that
  some device at that IP runs that app and when it launched — never who, and
  nothing of its content. The update manifests themselves are public release
  metadata (version, bundle URL, signature, and for Notes an optional
  minimum-APK version).

  This used to say the session token lands in every proxy access log too, because
  the WebSocket carried it in the query string. It no longer does: every client —
  browser, desktop, mobile, and both background services — now sends it in
  `Sec-WebSocket-Protocol` as `bearer, <jwt>`, which no proxy on this path logs
  by default (`bearer_from_subprotocol`, [`src/ws.rs`](../src/ws.rs)). Since
  0.9.1 the server REFUSES a token in the query string outright (an install
  older than 0.9.0 must update), so nothing new can land in a log this way.
  Existing log files, of course, still contain what they already captured.

- **Púca Notes sync metadata.** A note's colour, labels and archive flag, plus
  the four reminder times (what Morning, Afternoon and Evening mean to you and
  the time a new reminder starts at — personal enough to say when you sleep),
  are one document sealed to your own key (`/sealed-blobs/notes-prefs`, its own HKDF key
  and an AAD naming your account and the document); the server stores ciphertext
  and a revision number, and so learns its **size, how often and when it is
  written** — roughly how much you organise, never what. Púca's own Tasks view
  reads and writes the SAME document (docs/NOTES.md, *Both front doors agree*),
  so a read or a write of it says only that one of the two is open, not which.
  The live-update stream
  (`/events/tasks`) is held open per signed-in Notes page, so the server also
  sees **when Notes is open** and which of your lists or checklists changed —
  ids it already held, never a title, item, label or time. Neither route adds
  anything about another user. The server cannot forge the prefs document, but
  it could serve an OLDER one it kept: Notes refuses any revision below the
  highest it has seen, and that memory is scrubbed at sign-out, so a replay
  aimed at a fresh sign-in would be accepted (it can only bring back your own
  earlier colours and labels). That memory holds the last synced document in
  clear in localStorage, so a sync still in flight at sign-out must not write
  it back after the scrub: every sync step re-checks the account and a
  sign-out counter after each await and does nothing if either moved, and the
  app's record store refuses any account but the signed-in one. The same check
  keeps one account's colours and labels out of the next account's copy when
  both sign in on the same page without a reload. A refused older copy is shown, not applied, and
  the user chooses: take it (a genuine restored backup) or overwrite it with
  this device's.
- **On your device, not the server:** Notes keeps an offline copy of your
  decrypted notes, any edits made offline, and any picture or file added
  offline in IndexedDB, sealed with a key derived from your identity seed
  (`sealLocal` in
  [`frontend/src/api/e2ee.ts`](../frontend/src/api/e2ee.ts)). A picture waiting
  to be uploaded is kept as the ciphertext that will be uploaded PLUS the key
  that opens it, so that record is only as private as the seal around it —
  which is why it goes in the same sealed database and nowhere else. It is at
  rest under the same trust as the seed itself, which already sits in this
  browser while you are signed in, and sign-out deletes it — along with the
  decrypted previews of any picture still waiting, which are object URLs held
  by the page rather than by the database (Notes' sign-out does not reload
  the page, so they would otherwise outlive the account). Edits made offline reach the
  server when the queue replays: it sees them arrive together after the device
  reconnects, stamped with the replay time, not when they were made.

### Tasks, Púca Notes and the calendar: what the server sees of the timing

Item text, attachments, and (since migration 066) each item's **schedule**
(event or to-do, all-day, start/end, time zone, repeat rule, skipped dates,
place, alerts) and **snooze record** are sealed on the device. The server
stores them and cannot read them. Since migration 068 a **note itself** may
carry a reminder, with its own `due_at` and its own sealed `schedule`, and
everything below applies to it word for word. What the server CAN see, per
task and per note:

- **`due_at`, in plaintext.** For a plain dated item that is its due time, as it
  always was. For an item with a schedule it is the **next reminder instant**,
  so reminders reach your other devices. **A note may carry one too** (068),
  so a set of notes with reminders is likewise a server-visible list of
  timestamps, and the server can see that *this* note reminds you at *that*
  moment — never what the note says. A calendar full of events is therefore
  a server-visible list of timestamps — and a round local time such as 09:00
  also reveals your UTC offset. The one-tap Morning / Afternoon / Evening times
  make round local times more common, and a time you chose yourself (07:30,
  say) is a small fingerprint of its own — the times themselves stay sealed,
  but what they produce is an ordinary `due_at`. The switch **Keep the time
  private from the server** (off by default) keeps `due_at` NULL, and it sits
  on the same dialog as the preset row. It works per item and per note alike
  — a note has its own sealed schedule for the time to live in — and what it
  hides then shows in the calendar but cannot notify from the server's
  reminder feed.
- **Which reminders are a note's own.** They ride the same feed under a
  negative id (`-list_id`), which tells the server nothing it did not write
  itself: it already holds the row the time is on.
- **That a schedule exists, and its size bucket.** The client pads the sealed
  plaintext to 256, 1024, 4096 or 8192 bytes, so the server learns roughly how
  large it is (for example, many skipped dates or a long place name), not what is in it.
  Whether a schedule repeats is not visible, and neither is its zone.
- **When a snoozed item will remind, in most cases.** A snooze by someone who
  may edit the item's time (its creator, a task manager, anyone in their own
  personal notes) moves the plaintext `due_at` to the **snooze instant** — the
  same rule as above: the server sees the next reminder instant, so a phone
  reminding with Púca Notes closed goes off at the snoozed time. The server
  already knew the time it replaced. What stays sealed is only the time the
  snooze pushed back (which Unsnooze restores) and the fact that this new
  `due_at` is a snooze rather than an edit. A member who may only tick the
  item gets a sealed snooze alone: `due_at` does not move, and the server
  cannot read that snooze's time.
- **That a snooze exists** (it is padded to one fixed size), and **when** it was
  set, because the write is a PATCH at that moment.
- **`updated_at`** on every task and personal list: when its content last
  changed (a reorder, a snooze or a reminder advancing does not count). The
  server already saw these writes arrive. Now it also stores the time. A tick
  or a repeating item's advance sends one of these times back
  (`expect_schedules_as_of`, the newest the device was given for the rows it
  decided about) so a tick made on an old view is refused rather than ending
  a series; it is the server's own value echoed, so it tells the server
  nothing it did not have, beyond roughly how stale that device's copy was.
- **`schedule_changed_at`** on every task (migration 071): when it was
  created, or its sealed schedule written, its tick changed or its parent
  changed — each a write the server saw arrive and could already tell apart
  (a PATCH carrying `schedule` or `is_completed`, a reparent). It is the
  time a tick sends back now (`expect_schedules_as_of`), because a text,
  due-time or snooze edit cannot start or end a series; a client older than
  it, or one talking to a server older than it, sends `updated_at` instead.
  No content, and nothing that is not in the write.
- **`content_rev`** on every personal list: how many times that note's own
  text, title or pictures have been written (migration 069). Ticking or
  reordering an item does not move it. It is what lets a save say which copy
  it was based on, so two devices editing one note cannot silently overwrite
  each other. The same class of fact as `updated_at`, and derivable from the
  write times the server already sees — no content, and nothing about which
  field changed.
- **A short-lived create id** per note or item (`task_create_keys`, migration
  070): a random value the client makes when you create something and repeats
  if it has to send the create again, so a create whose answer was lost is not
  made twice. It is never derived from what you wrote — a digest of a title
  would be a fingerprint the operator could correlate across notes and
  accounts — and the row is deleted after a window (default 24 hours,
  `NOTES_OP_KEY_RETENTION_HOURS`; 0 keeps them). While it exists the server
  holds: that one create happened, which row it made, and when.
- **The timing pattern of writes.** A repeating event's `due_at` is advanced by
  a PATCH shortly after each alert fires (15 minutes after, with a
  compare-and-swap), and ticking a repeating to-do moves its `due_at` forward
  rather than completing it. An observer of writes can tell those items recur
  even though the rule is sealed. Púca Notes' *Uncheck all* and *Delete
  checked* add nothing new to what a write says — they send the same per-item
  tick and delete requests the server already sees — but they send a run of
  them within a few seconds, which is recognisable as "a list was reset in one
  go", and the size of the run says how many items had been ticked. They are
  paced (one at a time, ~50 ms apart) for the API limiter's sake; that blunts
  the signal, it does not remove it.

**Swaps the server could make.** A checklist item's schedule and snooze bind the
channel, epoch and creator into their tag (`chan-taskevt`, `chan-tasksnz`,
`docs/E2EE.md`) but not the task id. For personal lists, both are self
envelopes with no bound context. So a malicious server could move one item's
schedule onto another item of the same owner, or replay an older one. It still
cannot read or forge one. A plaintext value in either column is never opened as
one: the client treats it as unreadable. Nor is an unbound v2 channel envelope:
a shared item's timing opens only from v3, and the server refuses anything
older for those two columns.

**Leaving the encrypted boundary on purpose.** An **.ics export** is a
plaintext file (titles, times, places), and the app says so before writing
it. Its event UIDs are an HMAC of the task id under a key derived from your
identity key, so they name neither the server, the user nor the task. **Add to
phone calendar** (Púca Notes on Android) hands one event's title, time and
place to the phone's calendar app, which may sync it to its own provider. The
app says this once, before the first use.

### Card games: the server deals, so the operator could see the cards

Poker and Blackjack in a voice call ([GAMES.md](GAMES.md)) are the one place
where the server is not just a relay: **it deals.** It shuffles with the
operating system's random number generator, holds every hole card and the rest
of the deck in its own memory, and sends each player only their own cards. That
protects players from each other - a modified client never receives another
player's hidden card, cannot act out of turn and cannot invent chips - but it
does NOT protect them from whoever runs the server. **The operator, anyone with
root on the box, or a patched backend can read every live hole card and the
order of the deck.** On a friends' server the owner is often also a player.
Nothing in this design changes that, and nothing claims to; the table says so
to each player the first time they sit down: *"Chips are free and worth
nothing. This server deals the cards and its operator could see them."*

What the server learns that it did not already know: who sat at a table and how
chips moved between them - in memory only, gone when the table closes (and
every restart closes every table). Chips are free, per table, never bought,
sold, kept or turned into anything. Games are available on every server by
default (Discord-style activities) and the owner can switch them off; the
table frames go only to connections in that call, and the owner's on/off
switch (`GamesEnabled`, a server id and a boolean) only to the server's own
members. Who is playing is shown only to the people in that call.

### Can do

**Mint a valid session token for any user, at any time.** The JWT is a symmetric HMAC; the
party that verifies is the party that can sign, and the operator holds the secret
(`validate_token` in [`src/auth.rs`](../src/auth.rs), which the socket uses too; the
secret is `JWT_SECRET`, read at startup in `main`, [`src/main.rs`](../src/main.rs)). The only
additional check is `token_version`, a plain integer in their own database
(`token_session_live` in [`src/auth.rs`](../src/auth.rs)).

This does not give them your keys — the identity seed is stored only wrapped
(§7) — but it does mean **any username you see could have been chosen by the operator**.
That matters most in §5.

**Move your own sealed personal-note fields between your own rows.** A personal note's
title, text (`body`) and pictures sidecar (`attachments`, migration 065) — like a personal
task's text — are encrypt-to-self envelopes with no context bound into them: nothing in
the ciphertext names the note or the field it belongs to (`encryptSelf`, a constant key
derivation and no associated data). The operator cannot read or forge them, but can
rearrange them undetected: show one note's text on another, replay an older version of a
note's text, put a note's pictures sidecar (which holds its files' keys) into a text
field, where it would open and display as text, or copy another note's sidecar into a
trashed note so that *Delete forever* deletes files a live note still uses. The planned
fix is a v3 self envelope that binds (list id, field) as associated data, so a moved or
replayed field fails to open instead of opening in the wrong place.

The client at least does not reproduce that last hazard itself: *Make a copy*
re-encrypts a note's pictures into FRESH uploads under fresh keys rather than
pointing the copy at the original's files
([`frontend/src/api/noteMedia.ts`](../frontend/src/api/noteMedia.ts) `resealRefs`), so no
two notes ever name one upload and *Delete forever* on either is safe. It also means a
copy of a SHARED note, which is a personal note, holds no channel-scoped ref that would
stop opening when you leave that server.

---

## 3. Is chat encrypted?

Yes, and the send path fails closed rather than falling back to plaintext.

- **DMs:** X25519 ECDH → HKDF-SHA256 (`sovereign-dm-v2`) → AES-256-GCM with a fresh
  12-byte random nonce (`sealDmEnvelope` in [`e2ee.ts`](../frontend/src/api/e2ee.ts)) —
  and, since 0.9.3, once both sides can read it, the **v4 envelope** instead: a fresh
  random key per message, wrapped to each side's signed session and history keys, so a
  cracked password reads none of it (`sealDmEnvelopeV4`; §7 below).
- **Channels:** a random 32-byte group key per epoch, wrapped per member client-side. The
  server stores only wrapped blobs and never holds an unwrapped channel key
  (`migrations/014_e2ee_channel_keys.sql`, `src/key_handlers.rs`).
- **Attachments:** separately AES-256-GCM encrypted under a per-file key carried inside the
  already-encrypted message, and decrypted on your device only while they are shown (below).
- **Photos are stripped of metadata before they are encrypted**, and so are GIFs, TIFFs, HEIC and
  AVIF photos, videos and SVG drawings
  ([`fileMetadata.ts`](../frontend/src/api/fileMetadata.ts), which hands each format to its own
  stripper, called from `sealFileForUpload` in
  `attachments.ts`, which every attachment of every surface passes through: composer, DMs, tasks,
  notes, including a note's photo sealed offline). Two other doors are covered the same way:
  `uploadFile` in [`uploads.ts`](../frontend/src/api/uploads.ts), through which every picture
  the server stores in the clear passes (avatar, server icon, the create-a-server wizard's icon,
  emoji, a server mode's background), and `fileTransferManager.offerFile`, the peer-to-peer path a DM file over the 25 MB
  upload cap takes instead of the seal. The cap is checked on the file as chosen, before the
  strip. A test walks the source and fails if anything else posts to `/upload`. The recipients of an attachment are exactly the
  people its EXIF would be shown to, and end-to-end encryption does nothing about them. It is
  **lossless**: the compressed picture is copied byte for byte, never decoded or re-encoded.
  JPEG loses APP1 (Exif, XMP, extended XMP), APP13 (Photoshop/IPTC), APP11 (JUMBF/C2PA), every
  other application segment except JFIF's header, the ICC profile (APP2) and Adobe's colour
  transform (APP14), COM comments, a JFIF thumbnail, and everything after the end of the image
  (Motion Photo video, MPF secondary images). PNG loses eXIf, tEXt, iTXt, zTXt, tIME, every
  unknown ancillary chunk and anything after IEND. WebP loses EXIF, XMP and unknown chunks
  (inside animation frames too) and anything after the RIFF. **Orientation is kept**, as the only
  entry of a minimal EXIF block Púca writes itself (32 bytes in a JPEG, a 26-byte `eXIf` chunk,
  a 26-byte `EXIF` chunk with the VP8X flag), never copied from the file; the alternative,
  baking the rotation in, would mean re-encoding. A JPEG, PNG or WebP (by its magic bytes, not its
  declared type) whose segments or chunks cannot be walked is **refused with a message**, not sent
  (padding between a JPEG's segments is skipped as every decoder skips it, and a PNG clipped inside
  its last chunk's CRC passes, so a received file saved to a note or copied can still be re-sealed):
  passing it on would be the way a block the parser could not see still reaches the recipient. A
  JPEG or PNG merely cut off inside its picture data is sent after the part before the cut is
  checked. The other formats, each by its bytes (an SVG, being text, by its type or name, or by its
  bytes when the device said nothing), since 2026-11-22:
  - **GIF** ([`gifMetadata.ts`](../frontend/src/api/gifMetadata.ts)), lossless: loses comment and
    plain text extensions, application extensions (XMP among them) and anything after the trailer;
    keeps every frame byte for byte, the delays, the loop count (an animated GIF stays animated)
    and an ICC profile. A byte that starts no block after a frame (padding, junk after the last
    frame with no trailer) ends the GIF there, as Chromium's and Firefox's decoders read it: the
    frames before it are sent with a trailer, and what follows, which no browser shows, is not.
  - **TIFF** ([`tiffMetadata.ts`](../frontend/src/api/tiffMetadata.ts)), in place: each directory
    keeps only the tags that describe the picture (an allowlist: size, sampling, compression,
    strips or tiles, colour, resolution, page number, orientation, ICC); the rest (Make, Model,
    Software, DateTime, Artist, ImageDescription, Windows' XP tags, XMP, IPTC, Photoshop's
    resources) go, and the GPS, EXIF and interoperability directories are overwritten with zeros
    with every value in them. The strips are untouched.
  - **MP4, MOV, M4A, 3GP, HEIC, AVIF** ([`isoBmffMetadata.ts`](../frontend/src/api/isoBmffMetadata.ts)),
    in place, nothing moved, by an **allowlist** at the top of the file and in `moov`, each track,
    its `mdia` and each fragment header: a box a player needs (the media data, the movie and track
    headers, edit lists, sample tables, fragments and their indexes) is kept, and every other box,
    whatever it is called, becomes a `free` box of zeros. That takes Android's `©xyz` and 3GPP's
    `loci` location, the iPhone's `com.apple.quicktime.location.ISO6709`, make, model, software and
    creation date, iTunes-style tags, GoPro's GPMF and camera serial and XMP (in `udta`, `meta` and
    `uuid` boxes), a Novatek dashcam's `moov/gps ` index, a Samsung HEIC's `sefd` trailer and its
    Motion Photo video (`mpvd`, dropped as a JPEG's is), and any vendor's box of its own. Free space
    (a top-level `free`, `skip`, `wide` or `junk`) is zeroed where it holds anything, since cameras
    write into it (Kodak's serial number, a Pittasoft dashcam's GPS log, Canon's thumbnail). The
    creation and modification times in `mvhd`, `tkhd` and `mdhd` become zero and a video's
    compressor name empty; a timed metadata track (a GoPro's GPS, a phone's motion, a car's: handler
    `meta`, `camm`, `data` or `ctbx`) is freed and every one of its samples in `mdat` zeroed; a
    dashcam's GPS blocks in the media data (`freeGPS `, Novatek's format, listed in its index or not)
    are found the way ExifTool finds them (the first 20 MB of the media data, and all of it once one
    is found or the movie has a `gps ` index) and zeroed; a compressed movie header (`cmov`) is
    refused. In a HEIC or AVIF picture the Exif and XMP items are overwritten in place, as for a HEIC
    that cannot be converted ([`heifMetadata.ts`](../frontend/src/api/heifMetadata.ts)). The frames
    are not touched.
  - **WebM, MKV** ([`matroskaMetadata.ts`](../frontend/src/api/matroskaMetadata.ts)), in place:
    Tags and Attachments (files carried inside) become Void elements of the same size, the
    segment's date becomes Void, and its title, muxing and writing application, file names and
    each track's name are overwritten with zeros (a CRC-32 over what changed becomes Void too).
    The clusters are untouched.
  - **SVG** ([`svgMetadata.ts`](../frontend/src/api/svgMetadata.ts)), parsed by the engine and
    written back: loses comments, `<metadata>`, every element and attribute outside the SVG and
    XLink namespaces (Inkscape's export path and file name among them), every attribute SVG does
    not define, which draws nothing (draw.io's `content`, its copy of the diagram for editing it
    again, whose `<mxfile>` header names the site, the browser and system and the time it was
    drawn on; Mermaid's and any other editor's own attributes; a `data-*` attribute stays only when
    the drawing's own CSS selects on it or reads it, since taking it out would change how it
    looks), so the recipient gets the picture and not the editor's file (Excalidraw's copy of its
    scene, which it keeps in `<metadata>`, goes the same way), and everything that runs
    or calls out when the file is opened as a document (`<script>`, event attributes, `href`s
    other than links within the file, http(s) and mailto links and embedded pictures, an
    animation that would put an address back, CSS `@import`, `image-set()` and outside `url()`s,
    the CSS read the way the engine reads it, so an escaped `u\72l(` is a `url(`). The HTML in a
    `<foreignObject>`, which is how Mermaid and draw.io write a diagram's labels, keeps its text
    and the elements that lay it out, with only the attributes that say how it looks; an iframe,
    a form, a video, a style sheet or script in it goes. A font embedded as a `data:` URL (as
    Excalidraw writes them) stays as it is. An embedded PNG, JPEG, GIF or WebP loses its own
    metadata, judged by its bytes rather than the type it claims. An embedded SVG (a
    `data:image/svg+xml` URL, base64 or percent-encoded, which is how draw.io writes its library
    icons and Excalidraw an SVG placed in a scene) is cleaned the same way, as a drawing of its own,
    up to four deep; one no browser would draw either (not well-formed, compressed, deeper) and an
    embedded picture of any other kind are taken out. Púca never draws a received SVG; this is
    about the person who downloads it.

  Each refuses, with a message, a file that claims to be its format and cannot be walked (a
  damaged structure, a BigTIFF, a compressed `.svgz`, a timed metadata track inside a fragmented
  MP4) rather than send it with what it could not read; a video or TIFF merely cut off inside its
  media data goes. A large video, TIFF or GIF going peer to peer is never read into memory whole:
  a video's header boxes and the first 20 MB of its media data are read (all of it for a dashcam's
  recording), a TIFF's directories, and a GIF a window at a time, and the file sent is the
  original's slices with the overwrites between them (a GIF's, the blocks it keeps). An SVG is
  read whole, since it is parsed as one document.
  **Known limits:** audio other than M4A (an MP3's ID3 tags, FLAC and Ogg comments), camera raw
  files (DNG, CR2, CR3, NEF, ARW and the rest, by name or structure: raw software needs the
  camera's data to develop them), PDFs and archives pass through unchanged; a video's subtitle
  tracks are kept (some drones write their position into one, as text), and so is a HEIC's
  thumbnail; so are GoPro-format GPS records some cameras leave in the media data without listing
  them anywhere, and a dashcam's `freeGPS ` blocks that first appear past the media data's first
  20 MB in a recording with no index (ExifTool's own `-ee` stops there too); chapter marks kept in
  an MP4's `udta` go with it; files sent before each change keep
  their metadata; the ICC profile is kept because removing it changes the colours.
  Checked by `frontend/src/tests/imageMetadata.test.ts` and `frontend/src/tests/fileMetadata.test.ts`
  (real files from Pillow and FFmpeg; truncation at every byte, thousands of random corruptions,
  absurd lengths), `frontend/src/tests/svgMetadata.test.ts`,
  `frontend/src/tests/attachmentMetadata.test.ts` (the real seal and upload, opened with the key as a
  recipient would) and `frontend/e2e/photo-metadata-real-browser.mjs` (real decoders: the same
  pixels, still upright, every GIF frame (a GIF with junk after its last frame shown and sent as
  the frames before it), a video's first and last frames, a dashcam's and vendors' boxes among them;
  an SVG drawn the same, an editor's drawing and a diagram with HTML labels, an embedded font,
  draw.io's icons and a `data-*` attribute its own CSS selects on alike, without draw.io's copy of
  the diagram, and opened as a document, running nothing and asking nothing of anyone
  where the original did; a large video, TIFF and GIF sent peer to peer without being read whole).
- **Fail-closed:** if the key isn't available the client throws rather than sending
  (`sendChannelMessageEncrypted` in [`servers.ts`](../frontend/src/api/servers.ts),
  `encryptDMContent` in [`dms.ts`](../frontend/src/api/dms.ts)). Edits go through the same path.

Cryptographic primitives come from `@noble/curves`, `@noble/hashes`, `@scure/bip39` and the
browser's WebCrypto — not home-made.

### Decrypted attachments on your own storage

A picture, video or song has to be decrypted to be shown, and the browser engine underneath
every Púca app (Chromium: the Android WebView, WebView2 on Windows, Chrome or Edge) decides
where the result lives. It keeps a page's files in memory only up to a limit — **1% of the
phone's RAM in the Android WebView**, 2 GB on a 64-bit PC — and writes the rest to its own
folder (`app_webview/Default/blob_storage` in the Android app's private storage,
`EBWebView/Default/blob_storage` in the desktop app's) **exactly as they are, unencrypted**.
On a PC that also happens to everything at once when Windows reports memory pressure.
Measured 2026-10-05 on a 2 GB Android emulator: 79 of the 85 MB of a channel's three
videos, three pictures and a song were on disk; before 0.9.834 they stayed there while the
app sat in the background, and after the phone killed it, until Púca was next opened.

What Púca does about it, since 0.9.834:

- **Only what you are looking at is decrypted.** A file is decrypted when it comes near
  the screen and let go when it scrolls away, when you open another channel or
  conversation, and about two seconds after the app goes to the background, unless it is
  playing, open in the picture viewer or being saved (a paused video in its player's own
  full screen is let go like any other). (The friends list on the home screen covers
  the channel you were in rather than leaving it: what was on screen stays decrypted
  under it until one of those happens.) The copies kept so that coming back needs no
  download stay **encrypted**, in the browser's private file system (OPFS), never as one
  of those blobs: Chromium writes several blobs into one file and keeps the file while
  any of them lives, so an encrypted copy kept that way had kept a picture's plaintext on
  disk after the picture was gone. Tasks and Notes work the same way; they used to keep
  every picture and voice note they had shown decrypted until sign-out. Saving a message
  to a note and copying a note decrypt each attachment only to encrypt it again under a
  new key, as bytes, never as one of those blobs.
- **Let go means gone from the disk, within seconds.** A decrypted file is registered by a
  small worker that is stopped when the file is let go, and the app then makes the page
  collect its garbage, so the engine deletes the file within about two seconds instead of
  minutes later (`frontend/src/api/plaintextHost.ts`). Small files share a worker; one let go
  while others in its worker are still shown is not stopped with it, so that worker is made
  to collect its garbage at the same moment as the page (its own copy of the file is garbage
  it would otherwise keep, and the file with it, for as long as the others were shown).
  That needs every blob written into the same file to go too, so nothing the app keeps for
  the whole session is a blob:
  avatars, server icons and custom emoji are `data:` URLs (`frontend/src/api/authedMedia.ts`;
  as blobs, an avatar written into the same file as two pictures kept their plaintext on
  disk after they were let go, on screen, in the background and after a kill). Both are
  checked on a real disk by `frontend/e2e/plaintext-disk-real-browser.mjs`, with a
  control that keeps blobs alive beside the pictures and must leave one behind.
- **What a crash left behind goes at the next start** (the Android app,
  `PucaApplication.java`): before any web view exists, so also when the phone starts the
  app for a push wake and not for you. The web view itself clears it only when it next
  opens, and the desktop app relies on that: WebView2 removed a killed run's files within
  seconds of the next start (measured in Edge, the same engine). Púca Notes' own Android
  app gets the rest of this with its update, but not the removal at start.
- **A HEIC photo shown through the device's own decoder stays in the same lifecycle.** No
  engine but WebKit decodes HEIC, so the desktop and Android apps decode one for display
  natively (Windows Imaging Component from a memory stream; Android's ImageDecoder from a
  buffer) and get a JPEG back over the app's bridge, in memory; that JPEG is hosted in
  place of the plaintext, under the same worker, and goes when it would have gone
  (`frontend/src/api/heif.ts`, `frontend/e2e/heic-real-browser.mjs`). Sending one, the
  device makes the JPEG before it is encrypted, and the JPEG carries no metadata: the
  location, camera and time stored in the HEIC are not sent. A HEIC that cannot be
  converted is sent with its Exif and XMP items overwritten in place (an empty EXIF block,
  an empty XMP packet; `frontend/src/api/heifMetadata.ts`), and one whose structure that
  code cannot read with certainty is not sent at all, with the reason on its chip. A
  received HEIC is sniffed by its bytes, not the ref's type, and the Android app hands at
  most 16 MB to its decoder, one at a time. A HEIC someone ELSE sent is
  decoded by the Android app by itself (the OS parses and decodes it in its own sandboxed
  media processes), but by the desktop app only when the reader presses **Show photo**:
  WIC loads the HEIF and HEVC codecs into the app's own process, which has none of the
  sandbox WebView2 decodes every other picture in, and decoding whatever arrives would
  give any channel member a zero-click path into codecs that have had remote-code-execution
  bugs.

What remains: the files of what is **on screen** can be on the Android app's storage while
they are shown (inside the app's private, encrypted-by-the-phone storage, which other apps
cannot read), and a **crash or kill with media on screen** leaves them until the app's
process next starts; a kill within the two seconds after the app goes to the background
is a kill with media on screen. A small picture let go while another one written into the
same file by Chromium is still shown (or kept in the background: playing, in the picture
viewer) stays until that one goes too. Clips play through MediaSource and are never
written there, except on an engine that has no MediaSource or cannot play the clip's
format through it: there a clip of up to 32 MB plays from one decrypted blob, which can be.
Files you save with **Download** are yours, in your Downloads, Documents or Pictures
folder, and are not affected by any of this.

Three more, since 2026-11-22, that used to stay on disk after nothing showed them
(`frontend/e2e/plaintext-disk-real-browser.mjs` measures each on a real disk, the old way
as the control):

- **A Púca Notes picture still waiting to upload** is decrypted from this device's sealed
  copy only while something shows it, hosted by the same worker, and let go when the last
  card or editor showing it closes (`frontend/src/api/parkedPreview.ts`). It used to stay
  decrypted until it uploaded or you signed out.
- **A picture pasted into the message box** has its chip's thumbnail hosted by the same
  worker and let go with the chip (sent or removed), and the page then collects its garbage,
  so the pasted file goes from the disk within seconds (`frontend/src/api/composerPreviews.ts`).
  While the chip is there, the file is kept for the upload and a Retry, as before.
- **A clip's Download** leaves nothing but the saved file. The desktop app hands the clip to
  the shell from memory and makes no blob of it; a browser downloads from a blob the worker
  hosts, let go of 10 seconds after the click (`frontend/src/api/clipDownload.ts`). It used to
  be a blob the page kept, revoked 30 seconds later and gone only at the page's next garbage
  collection.

Not covered yet: a picture pasted, a drawing made or a recording taken in Púca Notes'
quick-add box, which is a blob until the note is saved or it is removed, and leaves the disk
only at the page's next garbage collection after that.

### What a sign-out takes away from the running app

A sign-out does not reload the app (a reload would drop the desktop app's own state that
is not the account's), so everything the app holds in memory for the account has to be
emptied by name. `logout()` in [`frontend/src/api/auth.ts`](../frontend/src/api/auth.ts)
scrubs storage and runs every feature's sign-out hook
([`frontend/src/api/logoutHooks.ts`](../frontend/src/api/logoutHooks.ts)). After a
sign-out the app no longer holds:

- **the keys**: the E2EE identity, the DM session and history keys, the unwrapped channel
  keys, the TURN credentials;
- **what was decrypted**: every decrypted attachment (above), the parsed messages (the
  last few hundred messages read, kept as trees of their decrypted words, with an
  attachment's key in its link), the addresses of the link cards drawn, the preview of a
  Púca Notes picture still waiting to upload, a recovery code still waiting to be shown;
- **what the account was told**: the server and channel lists, members and roles (the
  query cache), who is in which call in every server, the server rail's unread counts, a
  clip approval request and the account's own clip proposal, and a dialog still on screen;
- **its notifications, wherever they are shown**: the page's own (each conversation's,
  the task reminder) and their counts, the desktop app's toasts in Windows' notification
  centre, Android's message notifications in the shade, and what the web app's push worker
  showed. Only Chat closing used to take the first two away, so a sign-out from Púca
  Notes' page left them, and nothing took the rest away at all.

A sign-out in another tab of the same browser (Púca or Púca Notes) runs the same hooks in
this one ([`frontend/src/api/sessionSync.ts`](../frontend/src/api/sessionSync.ts)): they
are registered per page, and only a page's own sign-out used to run them. A session that
**ends without a sign-out** (it ran out, or the app was closed) keeps all of it for the same
account signing back in, since that is not somebody else. When a **different** account
signs in instead:

- **on the same running app** (the session ran out and somebody else signs in on the form,
  in that tab or another): what the app holds of the above in memory goes before they are
  drawn anything. The hooks run as at a sign-out, and the unwrapped channel keys, the
  decrypted attachments, the pictures fetched with the last account's credentials and the
  people it blocked go with them (`accountSignedIn` in
  [`frontend/src/App.tsx`](../frontend/src/App.tsx); Púca Notes' page runs the shared part,
  `forgetPreviousAccount` in `sessionSync.ts`). Before, only the lists went: the next
  account was shown the last one's clip approval request at once, and its unread counts
  until the rail was read again; a tap on one of its Steam Deck toasts opened its
  conversation in the new session; the people it had blocked were hidden from the new one
  until its own list arrived; and what it had read stayed in memory. Kept, because by then
  they are the new account's: the DM keys (stored per account, and the sign-in just stored
  its own) and the E2EE identity the sign-in restored;
- **after the app was closed**: what was in memory went with it, but the notifications it
  left where the operating system keeps them belong to that account, so they are taken
  away first, at start or on the form (`notificationsAreFor` in
  [`frontend/src/api/desktopNotify.ts`](../frontend/src/api/desktopNotify.ts)).

**Deleting the account**, and Settings' **Clear Local Storage & Reload**, are not
sign-outs: they wipe everything the app stored on the device and reload, which empties its
memory but not what the operating system shows. So the notifications are taken away first
(`wipeLocalStorageTakingNotificationsAway` in `desktopNotify.ts`), and the wipe waits until
the desktop shell, Android and the push worker have each answered, because a reload drops a
call still on its way. One that has not answered within 1.5 seconds does not hold the wipe
up; the wipe then keeps the record of whose notifications they are (a user id), so the next
account to sign in takes them away. Before, a deleted account's notifications stayed, and
the wipe took that record with everything else, so nothing ever took them away.

And a recovery code is shown only to the account it was made for: a registration whose
automatic sign-in failed used to leave its code for whoever signed in next on that form. A
sign-in as somebody else does not take away one bound to its account, since nobody else is
handed it and that sign-in may be the one that follows its own registration. The same goes
for the reminder that a code was never confirmed saved (the app closed before **Done**): the
device keeps it per account, by username (`frontend/src/api/recoveryPrompt.ts`). It was one
marker for the whole device, so whoever signed in next with no code of their own was told
that theirs was never saved, and their **I already saved it** took the warning away from the
account it was for. It is kept through a sign-out, as it always was, since it is that
account's only warning until it signs in again; this device then holds that account's
username until it does. A marker from an older version, which has no owner, goes to the
first account to sign in.

What this cannot promise: memory the page let go of is gone from the app, not wiped,
until the JavaScript engine reuses it; what an operating system copies into its own
notification history (Android's, if turned on) stays there; Púca for Steam Deck's toasts
are Steam's to keep (a tap on one after the sign-out opens nothing). Deliberately kept:
the trust-on-first-use pins of other people's keys (`verified_key_*`, `control_pin_*`),
which a sign-out must not reset, and this device's own settings and its **Stay signed
in** answer, which hold no account.
`frontend/src/tests/signOutForgetsReadContent.test.ts`,
`signOutTakesNotificationsAway.test.ts`, `signInAsSomebodyElse.test.tsx`,
`signInAfterExpiryForgetsLastAccount.test.tsx` and
`deleteAccountTakesNotificationsAway.test.tsx` fill each of these and sign out, let the
session run out and sign in as somebody else, or delete the account, through the real path.

### The honest limit

**The server does not enforce this; the client is what tells you.**

All three write paths bind the client's string verbatim (`send_message` in `src/message_handlers.rs`,
`send_message` in `src/dm_handlers.rs`, and the `ClientMessage::DirectMessage` arm of
`handle_message` in `src/ws.rs`) with no envelope validation, and `key_epoch`
is a client-supplied nullable integer documented as "None = plaintext". That is not a gap
the server could close: the attacker in this section *is* the server, and a server
validating its own writes proves nothing to you.

So: **confidentiality of real ciphertext is structural** — the operator genuinely cannot
read it, because they never hold an unwrapped key. But **the guarantee that what you are
reading was ever encrypted is client-side only.** Content that is not a recognised
envelope is returned as ordinary text, and the client marks it: every such row — in
channels and DMs, live and from history — carries a visible **"Not encrypted"** tag
(`NotEncryptedBadge` in `frontend/src/components/Chat.tsx`, driven by `messageEncState`),
so a plaintext message an operator injected is distinguishable from a decrypted one.
What the client does not do is refuse to show it: pre-E2EE history consists of exactly
such rows, and hiding them would hide real messages. An injected plaintext message is
therefore *labelled*, not *blocked*, and the label is only as trustworthy as the client
you are running.

> **And "they never hold an unwrapped key" was not always true.** The 2026-08-20 audit
> found that the client accepted a wrapped channel key from any user id the server put on
> the row, pinning it on the spot — so an operator could attribute a key of their own
> choosing to an invented account and the client would encrypt every later message under
> it. No member's private key required, effective against desktop users, repeatable
> forever, and visible to nobody. It is fixed: a wrapper now has to be you, or an id the
> server also publishes as a member of that channel under the same key. What is NOT fixed,
> because it cannot be without out-of-band verification, is an operator who forges the
> membership list itself — that still yields the group key, but it now requires putting a
> stranger in the member list where you can see them: since 0.9.847 the client wraps the
> key only for, and trusts a first-contact wrapper only from, an id that is ALSO in the
> server's member list it shows, and names the channel when the server lists anyone else
> (audit 2026-10, F-2; until then an id listed only for the channel's key, a list no
> screen shows, got the key unseen). Compare safety numbers if that matters to you. This is the kind of thing this document exists to tell you about.

---

### Notifications while the web app is closed (Web Push)

The desktop app notifies from its own connection, and the Android app from its own
socket with an optional Google doorbell that carries a constant (§2's wake signal). A
web page that is closed has neither, so the web app — the iPhone and iPad Home Screen
app above all — uses the browser's standard push service, which Púca does not run and
cannot choose: Apple's for Safari, Google's for Chrome, Mozilla's for Firefox,
Microsoft's for Edge. It is off until you turn on **Notifications while Púca is
closed** (Settings → Notifications), and absent unless the operator configured a VAPID
key.

**What the push service learns: that a wake happened, and when.** Every push is the
constant `{"w":"1"}`, encrypted to your browser (RFC 8291), so it is the same 112 bytes
for every user and every reason; its headers (`TTL`, `Urgency`, `Topic`) are constants
too. There is no way for the server's code to put anything else in one — the sending
functions take a subscription and nothing more (`src/wake/webpush.rs`, with tests
that decrypt a real push and pin the constant). It never learns a sender, a
conversation, a channel or a byte of a message. Exactly what it does see:

- **The deployment.** The server's own address (it makes the request), and on every
  push the VAPID authorization the standard requires: the deployment's public key
  (`k=`) and a signed token naming a contact (`sub`: `VAPID_SUBJECT`, or the web
  app's address). So every wake says which Púca server sent it.
- **The browser, and through it often a person.** The push address is one the
  service issued to your browser; Apple and Google can usually tie it to the account
  signed into the phone or browser.
- **The timing.** When your server had something for you while Púca was closed (or, on
  a phone, in the background), a burst being coalesced: at most one wake per browser
  per 30 seconds while it stays away. A browser that came back on screen after a wake
  and went away again starts a new burst and can be woken sooner (the reply after you
  answered must not wait) — once your server has heard it come back, over its
  connection or a new one — so two wakes close together can also say that you looked
  in between.
- **Correlations between people.** A channel message wakes every away, subscribed
  member, each after a random delay of up to 3 seconds (`web_push_jitter_ms`). A
  service that serves several members of one server sees them woken by the same
  deployment close together and can infer a shared channel; wakes that alternate
  between two accounts suggest who talks to whom. The delay blurs this; it does not
  hide it. Notifications while Púca is open (on a phone: on screen), and the Android
  app's own socket, involve no push service at all.

**What your device shows, and why it is not the message.** Woken, the browser's worker
(`frontend/public/sw.js`) asks YOUR SERVER, directly over TLS, what arrived, and shows
what the Android app shows: "alice sent you a message" or "bob sent a message", with
the body "New message". The sender's name is something your server knows anyway (§2);
the message is not fetched, not decrypted and not shown. Decrypting it in the worker
would mean giving the worker your private keys in storage it can read with the app
closed, and would put plaintext on a lock screen and in the operating system's
notification history, which survive Púca and sign-out alike. If the server cannot be
asked (offline, too slow, signed out), the notification says only "New activity in
Púca": iOS cancels a web app's notifications if a push shows nothing, so something is
always shown.

**What it asks with.** The worker cannot read the page's sign-in, so it holds its own
credential: a random secret made when you turned notifications on, kept in the
browser's IndexedDB and stored on the server only as a SHA-256. It can read the titles
of what is waiting for you and nothing else — it is not a session — and it dies with
the subscription. Nothing else is written to disk for this but one list of ids beside
it: for a server's notification still up, which of the channels it stands for you have
read on another device since it was shown (*Read on another device*, below), dropped with
that notification and at sign-out. No message, no cache
(the worker has no fetch handler and caches nothing), and the notification text itself
is held by the operating system like any notification's.

**When pushes stop.** Each subscription belongs to the session that turned it on, and
a push is sent — and its worker's secret honoured — only while that session is live.
Signing out (the server row is deleted and the browser unsubscribes), signing that
session out from another device, revoking the device, **Sign out everywhere**, a
password change or a recovery reset, deleting the account, the session's maximum
lifetime, and **its sign-in lapsing** each stop it: a sign-in lapses 24 hours after the
browser last used it (30 days with **Stay signed in**), and signing in again is a new
session, which makes a new subscription with a new secret rather than reviving the old
one. The row is deleted when next looked at. A push service that answers that a
subscription is gone (404 or 410) deletes it at once; other failures back off (30
seconds, doubling, at most 6 hours), and a subscription that has failed for a day is
given up on. Signing out also closes the notifications the worker has already shown on
that browser, and so does somebody else signing in there after a session that ended
without one (see *What a sign-out takes away from the running app*). What the operating
system has copied into its own notification history is out of Púca's reach.

**One account at a time, by choice.** The switch is remembered per account on that
browser, not per browser: whoever signs in next on a shared browser is not opted in by
the previous person, and the server moves a browser's push address to another account
only when that account turns the switch on itself.

**Mutes are applied before anything is sent.** Your muted servers and channels and
the people you blocked on that device are copied to its subscription (they otherwise
live only on the device), and the server skips the push when the event concerns one
of them, because the browser could not then stay silent. A server set to **Only
@mentions** counts as muted for a push: the server cannot see a mention inside an
encrypted message. Your notification preferences apply as on Android. A clip approval
prompt is never silenced by a mute or a block: it asks whether YOU may be recorded.

**When a push is sent at all.** When something you would be notified about arrives while
THAT browser is away — whatever your other devices are doing, just as the Android app is
notified while the desktop app is open. A browser that is open is told directly and
notifies by itself, so it is not pushed to as well. Away means it has no connection to
your server, or its page has said it cannot show a notification by itself: the web app
on an iPhone, iPad or Android phone says so the moment it goes to the background (iOS
freezes it within seconds, though its connection can stay up for about 75 seconds more,
and Android's Chrome cannot show a notification from a page at all), and any page says
so as it is closed; back on screen it says so again (`SetPushAway`,
`frontend/src/api/webPushAway.ts`). While it has said so, the page shows none of its own,
so a message is one notification, not two. What your server learns is when that page went
to the background and came back, which the same page mostly reports already for idle and
away (`SetActivity`) — but not while you are talking in a call, when it reports you active
and this still says the app is in the background. It is held in memory per connection,
sent only by a browser where the setting is on, and read by nothing but the decision to
push. A hidden tab of a desktop browser does not say so: that page keeps running and
notifies by itself.

### Read on another device

Reading a conversation on one of your devices takes its notification off your others
(`src/read_elsewhere.rs`, `frontend/src/api/readElsewhere.ts`). The device that marked a
conversation read tells your server which one it is (`ConversationSeen`: a channel id,
or a DM's conversation id), and your server tells **your own other devices**
(`ConversationRead`), over their own connections to it. When a device has read a
conversation is one rule (`frontend/src/api/conversationReads.ts`, docs/USER_GUIDE.md
*When a read counts*), the same one its own unread marks follow, so it never tells your
other devices about a read it would not count itself.

- **Ids only.** The frame names a server, its channels, or a DM conversation: no
  content, no sender, no count. It goes only to your account's connections, never to
  anybody else's, never to the device that read it, and never through a third party:
  the Android app's Google doorbell and the web app's push service carry nothing new
  (every push is still the constant). A browser whose page is closed hears of it from
  your server when its worker is next woken by a push, in the answer it already asks
  for (`/push/web/pending`), and closes those notifications then; a read is never
  pushed on its own, because a push must show something. A server's notification there
  stands for several channels and closes once all of them were read, one at a time if
  need be: the channels of it read so far are kept in that browser's IndexedDB, ids
  only, until it closes or is replaced, and at sign-out.
- **Read means read.** A conversation counts as read on a device only with the page
  shown and in front of you, the PC not locked (the desktop app's own lock event), its
  messages what Púca shows with nothing over them (no dialog such as Settings or one of
  the desktop app's own questions, no picture viewer, no video, stream or camera in
  fullscreen, no remote screen or call dialog over the whole window, no other view or
  phone panel in their place), the list at its newest messages, and the window
  used in the last minute: a click, a key, the wheel or a touch in it, brought to the
  front, a message sent, the app opened. Nothing outside the page is asked: not the
  system's idle time, not input on another monitor, not a cursor crossing the window,
  and no focus kept from before you left. It is decided when the conversation opens,
  the window comes back, you send, or a message arrives, and a refused one at your next
  click, key, scroll or touch in Púca. The window coming back reads what it shows a
  moment later (1.5 s), and not at all when what brought it up was a click on a
  notification for something else: every notification raises the window before it opens
  its conversation, and the page may hear which one it was only after the window is in
  front (`frontend/src/api/notificationClicks.ts`), so the conversation left open would
  otherwise be read, and taken off your other devices, without ever being in front of
  you. Until you use the window, nothing but the clicked one is read: not a message
  arriving meanwhile in the one left open, nor the catch-up after the PC wakes. The clicked
  one is read when it opens. The page's own focus is not trusted where the app
  runs inside another program that hides it (Púca for Steam Deck keeps it in a hidden
  Steam browser view, which reports focus all the time): there the host's answer to "is
  Púca on screen?" decides (docs/EMBEDDING.md, `isForeground`), so a game in front of you
  takes nothing off your phone. A read made before a device's connection came back is
  never told over the new one, however recent: whatever arrived while it was down was
  never on that device's screen. Once the device has fetched what it missed and shown it,
  the open conversation is read again by the same rule, and that read is told.
- **What your server learns** is when one of your devices read a channel or a DM. For a
  channel it knew already (the read marker moves with it, by the same rule); for a DM it
  saw the conversation's history being fetched when you opened it, and now also hears
  each later time it is read with something new in it. Nothing of this is stored: it is
  held in memory, and for an account with notifications while Púca is closed, kept for
  an hour beside the notifications its browsers' workers will ask about.
- **It is checked.** A device can only report a channel it may see or a DM it is in; any
  other report tells nobody anything. Taking a whole server's notifications away (**Mark
  as Read**) tells your other devices which of its channels it marked.
- **Where it cannot reach.** The Android app while it is in the background: its own
  socket reads no such frame (that needs a new APK), so its notifications stay until you
  open the app, which clears them as it always has. Android keeps one notification per
  server, so even with the app running a channel read elsewhere takes it away only when
  the whole server was marked read; a DM's goes on its own.

## 4. Is voice (and screen share) encrypted?

Yes — and this is the one place where **you should change a setting**.

Voice and screen share are mesh peer-to-peer WebRTC by default, with every frame
encrypted AES-256-GCM by a transform on each sender and receiver (the format:
[`frameCrypto.ts`](../frontend/src/api/rtc/frameCrypto.ts)). Two APIs carry those
transforms, one per engine (`mediaTransformApi` in
[`mediaCrypto.ts`](../frontend/src/api/rtc/mediaCrypto.ts)): Chromium's
`createEncodedStreams` (WebView2 on Windows, the Android WebView, Chrome and Edge), and
the standard WebRTC Encoded Transform, `RTCRtpScriptTransform`, in a worker (Firefox 117+
and Safari 15.4+, iPhone and iPad included —
[`scriptTransform.ts`](../frontend/src/api/rtc/scriptTransform.ts)). Both run the same
frame functions, so the two kinds of client share one encrypted call. The server and any
TURN relay see ciphertext they have no key for. The LiveKit SFU is opt-in per channel
(`sfu_mode` defaults `false`) and is fail-closed when used — no Encoded Transform support
means no call, never a plaintext one (`doConnect` in
[`sfuManager.ts`](../frontend/src/api/rtc/sfuManager.ts)).

The mesh sealer leaves a few leading bytes of each frame in the clear so the RTP
packetizer can still see the codec header — 10 on a keyframe, 3 on a delta, 1 on audio,
bound into the AEAD so they cannot be altered undetected. Those numbers are the **VP8**
payload descriptor and the **Opus** TOC byte; they are not correct for H.264 or VP9.
Chromium and Firefox offer VP8 first, Safari offers H.264 first, so a client that seals
frames makes VP8 the video codec of every link: VP8 first in its codec preferences
before it offers a new video transceiver, VP8 first in its answer to an offer that did
not already list it first, and, once negotiated, VP8 chosen for its own video senders
(`preferSealableVideoCodecs` and `sendSealableVideoCodec` in `mediaCrypto.ts`). The last
step is needed because, measured in Edge and Firefox, an answerer sends the first codec
of the OFFER whatever its own answer lists — even an answer listing VP8 alone. The
preferences go no further than that because Firefox, given preferences on a transceiver
whose codecs were negotiated in the other side's payload numbers, writes its next offer
for it with feedback lines Chromium refuses ("Failed to parse codecs correctly") — the
call then stalls into a rebuild the moment that peer turns a camera on. If a sealed link
ever carried H.264 anyway the failure is availability, not
confidentiality: Chromium's H.264 packetizer finds no NAL units in ciphertext and emits
nothing, so the call shows no video rather than plaintext video, and the handful of clear
bytes would be a start code plus the SPS profile and level — no resolution, no picture.
The SFU path is unaffected: LiveKit's frame cryptor is codec-aware and walks H.264 NAL
units. Refusing to seal frames of any other codec is not built.

What this rests on is checked in real browsers by
`frontend/e2e/mesh-e2ee-interop-real-browser.mjs`, a release gate: Edge on
`createEncodedStreams` against Firefox on `RTCRtpScriptTransform`, each side's
microphone a tone the other must hear — only under the right key, never from frames
passed through unopened, again after a new key mid-call — plus Safari-shaped H.264-first
offers, glare followed by renegotiation, plaintext refused inside Firefox's worker, a
spoiled DTLS pin held both ways, the audit below catching a transform frames go by (and
the next call trying again), the audit raising no alarm over a mute, a microphone
swapped, cameras turned off or a share at one frame a second, a worker that arrives 20 s
late, a sender transform the engine ignores (its sender sends only a silent stand-in, and
the path is given up; for a camera turned on well into a call too, where the peer is shown
black and never the picture), an engine with neither API, and the worker under every
Content-Security-Policy the app ships. **Safari itself runs the same standard API but had
not been exercised on a device when this was written** (Playwright's Windows WebKit has no WebRTC). Two engine
behaviours the code handles: Chromium ignores an `RTCRtpScriptTransform` set on the
OFFERING side's receiver in `ontrack` — it reports the transform attached and decodes
what arrives unopened — so on that path every receiver is wrapped before negotiation
(its own transceivers when they are made, and each one a remote offer creates as soon as
it is applied); and a worker that cannot start (a policy without `worker-src 'self'`)
makes the engine report that it cannot encrypt, and every connection is rebuilt as on an
engine without the API — blocked under enforcement, labelled transport-only without it.

Because the first of those shows that an attached `RTCRtpScriptTransform` is no proof
that frames go through it, nothing on that path is taken on trust
([`scriptTransform.ts`](../frontend/src/api/rtc/scriptTransform.ts), the audit). The
worker counts what each transform did with every frame; every two seconds the page asks
for the counts and reads the connection's own counters for the same sender or receiver.
A peer is reported **encrypted** only once a window shows every transform that carried
frames sealing or opening them. Under enforcement a receiver's track is silent until its
transform has opened a frame, and a sender carries a silent, black stand-in of its track (a
disabled clone) until its transform has sealed one (`holdUntilSealed` in
[`manager.ts`](../frontend/src/api/rtc/manager.ts)): what goes past a transform the engine
ignores is silence and black, never the microphone, camera or screen. One valve, for an
engine that sends nothing for a disabled track: ten seconds into a hold with encryption on
and nothing at all sent on that sender by the connection's own counters, its track goes on
without that proof (and the audit keeps watching); a sender that did send keeps its hold.

Encryption is given up **for the call** — every connection rebuilt as on an engine
without the API, so under enforcement nothing is sent or played, and the panel says it
"could not be confirmed on this call", never that the browser cannot encrypt, and never
that the setting should go off — when frames go by a transform (none at all since it was
first looked at, under a quarter of them over the latest windows, or, steadily, under three
quarters since it was first looked at once enough have moved to tell), when a transform
passes frames on unsealed while none may pass, when a sender's frames are not sealed
although encryption is on, or when the worker reports an error after starting, stops
answering while the page itself is awake, or has not started after thirty seconds of the
page being awake. It is tried again when the call ends, and within the call after thirty
seconds, doubling with each give-up in a row up to five minutes. Only a path that cannot
run on the page at all — a worker script that never loaded, a worker that will not take a
key, a transform that cannot be built — is given up for the page and reported as an engine
that cannot encrypt.

A connection whose DTLS fingerprint does not match the pin the peer made under the
pairwise key (`a=sovereign-dtls`, on every engine) is held both ways
([`manager.ts`](../frontend/src/api/rtc/manager.ts) `holdMediaWith`): our tracks come off
its senders and nothing is put back, every frame either way is dropped where a transform
runs, and its receivers are silenced — with enforcement on or off. Before, with
enforcement off, such a call went on, its frames unsealed, over a connection whoever
substituted it could read. The pin is checked before a remote description is applied and
before our answer is made, so the hold is in place before any media can flow, and the
worker gets it as one state copy, never half of it.

### The gap

**Enforcement is ON by default** since 0.8.130 — `requireMediaE2ee = true`
(`defaultSettings` in [`settingsStore.ts`](../frontend/src/components/settingsStore.ts)), and a
one-time migration armed it for existing installs
([`settingsStore.ts` `migrateRequireMediaE2ee`](../frontend/src/components/settingsStore.ts)).
Read that migration before quoting the default at anyone: it deliberately did NOT arm
the setting on an engine that could not satisfy it, because doing so would have taken
working calls away from those users for a setting they never touched. When it ran, that
meant Firefox, Safari, iOS and the WebKit desktop shells. Firefox and Safari can satisfy
it now, so a second one-time migration
([`settingsStore.ts` `migrateRequireMediaE2eeStandardPath`](../frontend/src/components/settingsStore.ts))
switches a stored off back on in exactly those engines (`RTCRtpScriptTransform` and no
`createEncodedStreams`), and a notice at the top of the app says so and where to change it
(`CallEncryptionNotice.tsx`); a Chromium profile is never touched by it, and an off chosen
after it sticks. A fresh install gets the fail-closed default. An engine that still
cannot (an older browser) is told before it joins.

The capability is advertised as a line in the SDP, which the server relays. If someone who
can terminate TLS *substitutes* that line, the tag check catches it and the call stays
transport-only with reason `verification-failed`. If they simply **delete** it, the code
takes the `!remote` branch of `enableMediaWithRemote` ([`manager.ts`](../frontend/src/api/rtc/manager.ts)) and
both ends fall back to plain DTLS-SRTP — at which point the same attacker can substitute
DTLS fingerprints and read the media.

**This is not silent.** The reason is surfaced in the voice panel
([`VoicePanel.tsx`](../frontend/src/components/VoicePanel.tsx) via
`mediaE2eeExplanation`), so a downgraded call is visible if you look. But it is not
*refused*.

**Fix:** turn on **"Require encryption for calls"** — per-user in Settings, or server-wide
in Server Settings, where it is owner-only
([`ServerSettingsModal.tsx`](../frontend/src/components/ServerSettingsModal.tsx); the server's
`update_server_settings` refuses anyone else).
With it on, a peer that can't do E2EE is refused instead of downgraded. Ask for it to be on
server-wide before you join a call.

> **Correction (2026-08-20).** That sentence was true only for a *remote* peer. If **your
> own** browser lacked the WebRTC Encoded Transform API — Safari, iOS, Firefox, and the
> macOS/Linux WebView builds — the setting did **nothing**: enforcement lives inside the
> encrypt/decrypt transforms, and those never attach when the API is missing, so media flowed
> in the clear while the UI told you it was blocked. Fixed by making both directions fail
> closed (audit finding H-3; the full write-up is withheld for now — see the README for why
> and for the condition that releases it). Two things follow for you as a
> reader: check which release you are on, and note that the advice this page previously gave
> — "use the desktop app" — is **wrong on macOS and Linux**, whose builds use WKWebView and
> WebKitGTK and hit exactly the same gap. On those platforms, and on any browser other than
> a Chromium one, verify the call reports *Encrypted* rather than assuming the setting did it.
>
> **Correction (2026-10).** That fix covered the tracks present when a call connection was
> built, and inbound media. On the same engines, a camera turned on or a screen shared
> *during* the call still went out encrypted only in transit, and turning the setting on in
> the middle of a call changed only what the panel said. The server-wide setting, besides,
> reached no member's call but the owner's until their app fetched its server list again.
> Fixed in 0.9.847: the camera and share paths refuse to publish there, a change of the
> setting mid-call rebuilds every connection under it, and the server pushes the owner's
> change to every member at once, which needs the server update as well as the app (audit
> 2026-10, F-1 and its second review: [`docs/AUDIT_2026-10.md`](AUDIT_2026-10.md)).
>
> **Update (2026-10-23).** Firefox and Safari (iPhone and iPad included) now encrypt mesh
> calls end to end through the standard `RTCRtpScriptTransform`, so on them the setting
> no longer holds media back: the call is encrypted like a Chromium one. The two
> corrections above still describe an engine with neither API — an older browser, or a
> web view without one — and their guards still hold there.

---

## 5. The remote-control agent

This is the real question, so it gets the most space.

**Yes, the installer ships a remote-control agent.** `puca-agent.exe` is a Tauri
sidecar (`bundle.externalBin` in [`tauri.conf.json`](../frontend/src-tauri/tauri.conf.json)) installed next
to the app. There is no opt-out at install time. Windows only — on macOS/Linux it is inert.

Now, what it can and cannot do.

### It cannot log your keystrokes

The agent can **inject** input; it has no ability to **intercept** it. There is not a single
input hook in it:

```bash
rg -c 'SetWindowsHookEx|WH_KEYBOARD|WH_MOUSE|RegisterRawInput' crates/puca-agent/src/ crates/puca-input/src/
```

Returns nothing. (Low-level hooks do exist — in the *app* process, `frontend/src-tauri/src/hotkeys.rs` —
serving push-to-talk and the remote-control kill switch.)

### The agent is dormant, and it cannot survive you closing the app

- **No scheduled task, and no Windows service unless you install one yourself.** This bullet
  used to say a LocalSystem service existed in the tree but was "unshipped and unreachable —
  not in `externalBin`, and referenced by zero lines of app code". That is no longer true, and
  correcting it matters more than the reassurance it gave: `puca-service` ships as a
  bundled binary (`externalBin` in `tauri.conf.json`) and the app links and calls it
  (`src-tauri/Cargo.toml`, `src-tauri/src/lock_screen.rs`). Same rule as the Run key below — a
  sentence that loses to one command costs more trust than the thing it was denying, and the
  command here is `sc query SovereignRemote` — the service keeps its original
  registration name, because renaming it would orphan every already-installed copy.

  What is still true is the part that actually matters: **installing Púca registers
  no service.** No service is created, nothing is written to Program Files, and no elevation
  prompt is raised unless you turn on "Let me reach this computer's lock screen" in Devices,
  which states what it installs *before* you agree. If you do turn it on, it runs as
  LocalSystem and starts with Windows — that is the whole point, since the lock and sign-in
  screens are deliberately out of reach of anything less — but it supervises a capture agent
  **only while the machine is locked or nobody is signed in**, and it holds **no network
  connection at all** while you are signed in and unlocked
  ([`supervisor.rs`](../crates/puca-service/src/supervisor.rs), `desired()`/`wants_link()`).
  Two further switches are off by default on top of that: whether the machine is reachable at
  all (enrolled), and whether a passphrase may authorise a session (armed). Remove it by
  unticking the box, or from `services.msc`, independently of the app.
- **One Run-key entry, and only if you asked for it.** Turning on "Start Púca when you
  sign in to this computer" writes `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` —
  per-user, no admin rights, removable by unticking the box or by deleting that value.
  Verified present on the author's own machine as `Púca : ...\app.exe --hidden`, which
  is why this bullet no longer claims there is none: this page is meant to survive someone
  running `reg query`, and a sentence that loses to one command costs more trust than the
  entry itself. It starts the APP, never the agent — the app's agent has no persistence
  mechanism of any kind.
- **One link scheme, `puca://`, written by the installer.** Both installers (full and Lite)
  register `HKCU\Software\Classes\puca` — per-user, no admin rights — with
  `shell\open\command` = `"<install dir>\Puca.exe" "%1"` (`Puca-Lite.exe` for Lite) and a
  `DefaultIcon`, so the web invite page's **Open in the Púca app** can start the app
  ([`installer-url-scheme.nsh`](../frontend/src-tauri/installer-url-scheme.nsh)). The
  uninstaller deletes the key, but only while it still names that install's exe. Check it with
  `reg query HKCU\Software\Classes\puca /s`. Any website can fire a `puca://` link, so the
  most one can do is open **Join a Server** with an invite code looked up: the shell accepts
  exactly `puca://invite/<code>` with an optional `?host=<hostname>`, drops anything else
  without logging its text, and hands the page only a URL rebuilt from the parts it accepted
  ([`deep_link.rs`](../frontend/src-tauri/src/deep_link.rs)). It never joins, navigates the
  webview or runs anything, and a link naming another server's web app — or one it cannot
  confirm is its own server's, when `GET /config` does not answer or names no web address —
  is not looked up.
- **No new windows, except a stream's own pop-out.** The desktop shell refuses every request
  a page makes to open a window (`window.open`, `target="_blank"`) — links leave through
  the scheme-allowlisted `open_external` command instead. The one exception is exact:
  `about:blank#puca-pop-<1-8>` becomes a stream pop-out window; anything else, including
  a real URL carrying that fragment, is refused without its text being logged
  ([`popout.rs`](../frontend/src-tauri/src/popout.rs), `requested_slot`). A pop-out can only
  ever show `about:blank`: every navigation of it is refused, so nothing from the network
  or a dropped file is ever loaded there. Its picture is the stream the app already decoded,
  bound by the app's own page, and it has no sound. Its window size, place and
  keep-on-top setting are saved in `popout-windows.json` in the app's config folder — no
  names, no stream contents.
- **No listening TCP socket.** `rg -c TcpListener crates/puca-agent/src/` → 0. Its only
  endpoint is a Windows named pipe with SDDL `D:(A;;GA;;;OW)(A;;GA;;;SY)` — owner and SYSTEM
  only, not "everyone" (`PIPE_SDDL` in [`pipe.rs`](../crates/puca-agent/src/pipe.rs)) — gated by
  a 24-byte random per-launch token.
- **It dies with the app**, both by explicit kill on exit and by a parent-process watchdog.
  (The one exception is the separate SYSTEM-flavour agent the lock-screen service starts if
  you installed it — a different process with a different lifecycle, described in the first
  bullet, and one that runs only while the machine is locked or signed out.)
- Idle, it holds zero captures and zero sessions and is not authenticated.

It starts when you open the Devices tab, or when a connect request arrives from one of your
*own* already-paired devices. Starting is not capturing: capture requires the gates below.

### Nobody else can control your machine

- **Another user cannot — unless you explicitly shared the device with them.**
  The device lookup is scoped in SQL: your own live device, OR a device whose
  owner holds an *accepted, host-device-signed, un-revoked* share naming the
  caller as grantee (the `device_share_invites` join in the `DeviceConnect`
  handler, `src/ws.rs`). The share state is re-read fresh on every connect, so
  a revoked share cannot be replayed back to life. That grant is not a server
  row taken on faith: it exists only after a mutual-consent flow (you invite,
  they accept), it is signed by the **host device's own key** — which never
  leaves that machine and is not derivable from any password, so neither the
  server nor a password thief can mint one — and the host re-verifies the
  signature, the capabilities, and the connecting device's enrolment record
  (against the friend's TOFU-pinned account signing key,
  `users.account_sign_pub`) before accepting anything. A user you never shared
  with is exactly where they were before this feature existed: their probe
  never even resolves the device row, and the refusal is indistinguishable
  from "no such device".
- **The server operator cannot**, even with root and full database write. This was tested
  against eight separate attack paths. They can mint a JWT, insert a devices row with their
  own keypair, and pass every server-side gate — and then your machine refuses them, because
  a controller's key is only accepted from an enrolment record whose signature verifies
  under an account key your client derives from *its own* seed, which the server never holds
  (`deviceStaticPubFor` in [`peerKeys.ts`](../frontend/src/api/devices/peerKeys.ts),
  whose answer `establishKey` in [`session.ts`](../frontend/src/api/devices/session.ts) keys the session from).
  Flipping the `host_enabled` database column doesn't help them either — the client reads
  armed state from a local file, not from the server.
- **The signalling is sealed**, so the operator cannot MITM the WebRTC handshake to watch
  your screen: every signal frame is AES-GCM sealed under a key derived from that verified
  device key, with no unsealed fallback.

### Audio Hub hand-over is yours alone

If you run Audio Hub on a PC, My Devices can ask that PC to hand your
headphones to your phone or take them back (`docs/REMOTE_CONTROL.md`, *Audio
Hub from My Devices*). It rides the same sealed device session as everything
above, so the server cannot read, forge or replay a request. The PC's own app
is the gate: it serves only your own enrolled devices — never a friend's
device share, whatever it grants — only after the unattended passphrase on an
armed machine, and only five fixed calls to Audio Hub on `127.0.0.1:47392`
(`frontend/src-tauri/src/audio_hub.rs`). The request names one of those five
and nothing else; no address, path, method or header in it can be chosen by
the sender. It opens no port and talks to no third party.

### Screen-share control needs your click, every time

Separate, older feature: someone watching your screen share in a voice channel can request
mouse/keyboard control, or touch control of a phone (`docs/REMOTE_CONTROL.md`, *Controlling
a phone*).

- **Default deny.** `state.controlledBy` is only ever set inside the "Allow control" handler.
  There is no auto-accept setting anywhere (`rg 'autoAccept|allowRemoteControl'` → nothing).
- Auto-denies after 45s unanswered; repeated denials enter a growing cooldown. On a phone,
  opening Android's settings from the prompt (to switch the control service on) gives it
  up to 120 s from when the request arrived, and Android's own dialog then has 30 s.
- Requires you to be actively sharing, with E2EE handshake material, from one of the two
  apps that can be controlled: the Windows desktop app, or the full Android app sharing its
  WHOLE screen. Browsers, the iPhone and Púca Lite cannot be controlled at all.
- **On a phone, your Allow is asked twice.** After the page's Allow, Android's own dialog
  (*Let X control this phone?*, `Consent.java`) must be answered too, and only its Allow
  starts a session. Script in the page cannot press a native dialog, so a page that runs
  hostile code (a rendering bug, an update signed with a stolen key) still cannot start
  one by itself. The control service must also be switched on in Android's Accessibility
  settings, which the page can open for you but not switch.
- **Revocable six ways** on a desktop — Stop button, Esc, a configurable kill key, a native
  low-level hook that works even when a game has focus, partner disconnect, and a 90s
  inactivity timeout. Teardown releases every held key so nothing sticks down. On a phone:
  the **Stop** drawn over every app, **Stop control** in the share's notification and in
  Púca, locking the phone or its screen going off, switching the service off, the share
  ending or no longer being of the whole screen, partner disconnect and the same 90 s
  timeout. Control of a phone never resumes by itself: the viewer asks again and you answer
  again.
- **The server cannot read the input.** It relays an opaque AES-256-GCM blob it has no key
  for — the `ClientMessage::ControlInput` arm in [`src/ws.rs`](../src/ws.rs) moves `event` through
  untouched, and the section header above it calls itself a dumb pipe. Forged frames fail GCM and are dropped.

### What is genuinely against you here

1. **The name in the consent prompt is not trustworthy.** `from_username` is stamped by the
   server from the authenticated connection (the `ClientMessage::ControlRequest` arm in [`src/ws.rs`](../src/ws.rs)) — so
   another *user* cannot spoof it, but the *operator* can mint a token bearing any username
   (§2). The cryptographic gates hold; the human one becomes a judgement call about a name
   the server chose. On a phone, the name in Android's own dialog is that same name.
2. **Granted control is whole-desktop, not window-scoped.** Once you click Allow, the
   controller can alt-tab out of the shared game and act anywhere — absolute mouse moves
   span the virtual desktop and keystrokes go to whatever has focus. Limited only by
   Windows UIPI (no elevated windows, no UAC prompt, no lock screen) and by your revoking
   it. Revoke-on-any-physical-input exists but is **off by default**.
3. **Granted control of a phone reaches every app on it.** Android's accessibility service,
   which is how the taps land, is not limited to the shared picture: the controller can
   press Home or Recents, open any app and type into the field that has the focus (nothing
   while the phone is locked). What the controller types (text, Backspace, Delete) is never
   put into a password field (`PhoneControlService.edit`), but that does not keep them out
   of one: their Enter is still sent to it (on Android 11 and later, as Android's IME Enter
   action, which `edit` tries before it checks for a password field), and a tap lands
   wherever they aim it, on the phone's own keyboard too. An orange frame and "X is
   controlling this phone" stay over every app while it lasts. A share of ONE app that
   fills the screen passes Allow, because Android does not say which was chosen; control
   ends when Android reports that app hidden behind another, but that report comes a moment
   after the switch, so a tap sent in that moment can land on the app now in front. Share
   the entire screen to know what the controller can reach.
4. **Unattended access, if you ever turn it on, has no password-distinctness check.** The
   only rule is 8 characters (`armUnattended` in [`unattendedHost.ts`](../frontend/src/api/devices/unattendedHost.ts)).
   If you reuse your account password there, someone who phishes that password gets silent
   unattended control — and an armed host deliberately does not prompt, with only a tray
   tooltip as indicator. **Default is off; if you arm it, use a different passphrase.**
   (The mechanism itself is sound: Argon2id-derived Ed25519, the host stores only a salt and
   a *public* key, and the server is never consulted and cannot influence the result.)
   Online guessing is limited on the host: after 5 wrong passphrases in a row it refuses
   every challenge, and every answer to one already issued, for 30 s, doubling with each
   further miss up to 15 minutes. A right passphrase clears the count
   ([`crates/puca-ua/src/lib.rs`](../crates/puca-ua/src/lib.rs), `FREE_FAILURES`). The
   count lives in the running agent and app, so restarting them resets it.
5. **Use the desktop app, not the web app.** The desktop build loads bundled local assets
   and verifies updates against a pinned minisign key, so a malicious server cannot backdoor
   it. In a browser, the server serves the code that does your encryption — a hostile
   operator there is total compromise, and no amount of cryptography in this repo changes
   that.

---

## 6. Attack scenarios, worked

Four adversaries, run against the actual code. The ones that **failed** are listed too —
they're what make the rest credible.

| Adversary | Goal | Result |
|---|---|---|
| Server operator (root + DB + modified backend) | Open a control session on your machine | **Blocked** — enrolment signature verified under a key derived from your seed |
| Server operator | Flip DB columns to mark your machine "armed" so it skips consent | **Blocked** — armed state is read from a local file; DB columns are decorative |
| Server operator | MITM the WebRTC handshake to watch your screen | **Blocked** — signalling is sealed, no unsealed fallback |
| Server operator | Serve a backdoored client to your desktop app | **Blocked** — bundled assets, minisign-pinned updater |
| Server operator | Serve a backdoored client to your *browser* | **Reachable — total compromise.** Use the desktop app |
| Server operator | Impersonate a trusted name in your consent prompt | **Reachable** — see §5 |
| Ordinary user on the server | Reach your machine via My Devices | **Blocked** — same-user SQL scoping, unless you granted them a device share (mutual accept + host-device-signed, instantly revocable) |
| A friend you shared a device with | Exceed the share (input on view-only, files without the files capability, your other devices) | **Blocked** — capabilities are in the host-signed grant and enforced by both the host client and the server relay; the share names ONE device and cannot list the rest |
| Ordinary user | Inject input while you share your screen, without your click | **Blocked** — fails closed with no pairwise key |
| Ordinary user | Spoof the requester name to social-engineer your click | **Blocked** — server stamps the real username |
| Ordinary user | Ask nicely, then alt-tab out of the game once granted | **Reachable** — social, not technical. See §5 |
| Network attacker on a relay/TURN hop | Read your screen or keystrokes | **Blocked** — DTLS-SRTP / sealed signalling |
| Network attacker who can terminate TLS | Strip the media-E2EE line and MITM voice | **Blocked by default** (enforcement is ON since 0.8.130); reachable only if the user turned it off — see §4 |
| Network attacker who can terminate TLS | Substitute an identity key on *first contact* | **Reachable once per peer** (trust-on-first-use); fails closed after, and since 0.9.847 the safety-number screen says the key is not the one this device has been using |
| Someone with your password | Enrol a new device on your account | **Reachable** — no second factor on enrolment |
| Someone with your password | Control your machine from that device | **Blocked** — needs your click at the keyboard, or the separate unattended passphrase |

---

## 7. Your password is the root of everything

Worth understanding before you decide.

Your identity seed is stored on the server wrapped under a password-derived key (Argon2id,
m=19456 KiB, t=2, p=1) and under a recovery-phrase key. The server never sees the seed or
either wrapping key.

**The same database row holds the SRP verifier.** Until 0.9.3 SRP applied no stretching at
all: `x = SHA-256(salt ‖ SHA-256(username:password))`, two SHA-256 calls, so an attacker
with a database dump attacked the verifier at roughly one hash per guess — about four
orders of magnitude cheaper than the Argon2id blob beside it. Since 0.9.3 the verifier is
derived at the same Argon2id cost (`x = Argon2id(password, salt ‖ username)`, m=19456 KiB,
t=2, p=1): every new registration, password change and reset uses it, and an existing
account is moved across inside its first successful sign-in from a current client. The
server records which derivation each account uses (`srp_version`) and cannot perform the
move itself, because it never sees the password. **An account whose owner has not signed in
since the upgrade still carries the SHA-256 verifier**, and a database dump taken before
then is attackable at the old rate regardless.

Practically: **seed confidentiality against a database thief reduces to your password
strength.** And the decrypted seed sits in `localStorage` on your device, described in the
code as password-equivalent.

### What the seed no longer unlocks: direct messages sealed as v4 (0.9.3)

Until 0.9.3 every DM was sealed under a key derived from the two long-term identity keys,
and those derive from the seed — so recovering the seed (a cracked password, above)
recovered every DM the account ever exchanged. **v4 changes what the seed can reach.** Each
direct message is sealed under a fresh random key, and that key is wrapped only to:

- the **session keys** of each side's signed-in devices — an X25519 key a client mints
  for its session, keeps private on that device, and publishes against its server
  session (`token_sessions.dm_pubkey`); a new sign-in mints a new one, and revoking the
  session retires it *on a server that honours the revocation* — see below;
- each account's **history key** — its private half wrapped under the 12-word recovery
  code and under nothing else (`users.history_wrapped_rc`).

**WHO VOUCHES FOR THOSE KEYS.** The server keeps the list of an account's keys; it does
not get to write it. Every published key carries a signature by the account's Ed25519
signing key (`users.account_sign_pub`, the key device enrolment already publishes;
`dmKeys.ts` `dmKeyRecord`), over a record naming the key's role and value. A sender
verifies each entry against that signing key and wraps to NOTHING that fails, so a server
that lists an extra "session" of its own gets nothing (the review of 2026-09-05 found the
first cut trusted that list, which would have let an operator read every v4 DM silently —
fixed before release).

And the signing key is not taken on sight either. Each account vouches for it to each
contact **under the PAIRWISE IDENTITY SECRET**: an HMAC over the signing key, keyed by
X25519 between the two identity keys — which only the two identity private keys can
produce or check (`e2ee.ts` `dmSignAttestMac`, stored per conversation, published by a
client whenever it opens the conversation). The sender recomputes it from the peer's
*pinned* identity key — the one the safety number covers — and trusts the served signing
key only when the two agree. A server that substitutes a signing key fails that check
(the re-review of the first fix found that a bare trust-on-first-use pin on the signing key
gave a hostile server one silent shot per conversation at upgrade time; this closed it),
and the conversation simply stays on v3 — which those same pinned identity keys protect.
The signing key and
each session's key are write-once on the server for a bare bearer token, so a stolen
token cannot replace them; a session that has just proved the password may replace the
signing key, which is how an owner recovers from a first write that was not theirs. What a server CAN still do is hold a conversation on v3 — the rollout gate below
is its word — or keep listing a session the owner revoked (revocation is the server's to
honour); it cannot add a reader **that no device of that account ever signed**.

**Session revocation is the server's to enforce; it is not something the maths does for
you.** The record a client signs to publish a session key names the key's role and its
value and nothing else (`dmKeys.ts`, `dmKeyRecord`) — no session id, no issue time, no
sequence — so it never goes stale, and a dishonest server can keep serving a revoked
session's key to your contacts, who will keep wrapping new messages to it. Read what that
actually buys an attacker before rating it: the only place that session's private half has
ever existed is the device's own storage, which also holds the identity seed
(`e2ee_seed_v2`), and the seed derives the account signing key. Whoever copied one copied
the other, and a seed holder can sign a *fresh* session key of their own and attest a
new signing key to your contacts (`e2ee.ts`, the pairwise attestation is keyed by the seed) —
replaying the old one gains them nothing they did not already have. So a signed session
roster or an expiry on the record would not protect anyone this does not already fail. The
honest statement is: **a device someone else has kept a copy of cannot be un-trusted by
revoking its session.** Treat it as the account itself being compromised. The intended
"soft expiry" that keeps the identity usable on a revoked session (`App.tsx`) is part of
why: revocation ends the *session*, deliberately not the device's copy of the keys.

None of those derive from the password. **A database copy plus a cracked password reads no
v4 message.** What it does read: v2/v3 history (already stored, cannot be re-sealed
without every device re-encrypting it — an optional later migration), and anything a
device with a stolen session key was sent during that session. This is not per-message
ratcheting: a session key opens whatever was wrapped to it while the session lived. The
recovery code is the root secret by design — someone holding it reads everything, as they
could already reset the password.

Sender authentication does not come from the body key any more (it is random), so a
server holding the public session keys could forge an envelope. Every v4 envelope carries
an HMAC under a key derived from the pairwise identity DH — the same pinned identity keys
v3 relied on — over the whole sealed record, wraps included: nothing can be added,
removed or re-pointed. Either party can compute it (no non-repudiation, as before).

**What a user sees.** A device signed in with only the password receives new v4 messages
normally (they are wrapped to its session key) and shows older v4 messages as locked until
the recovery code is entered on that device — it then stays there until that device signs
out (sign-out removes it; the code is asked for again). Regenerating the recovery code
re-wraps the history key under the new code; a client from before 0.9.3 is refused
that operation by the server, because a code that cannot open the history key would lock
every v4 message for good. Accounts from before 0.9.3 have no history key until their
owner regenerates the recovery code from a current client; until both sides of a
conversation have one, and every recently-seen session on both sides can read v4, the
conversation stays on v3 — nothing an existing install has can be sent a message it cannot
open. A session not seen for fourteen days is not counted; its owner, returning with a
pre-0.9.3 client, sees v4 rows as "update the app".

**One consequence to know before upgrading (0.9.3, SEC-01).** The first sign-in from a
current client replaces the SHA-256 SRP verifier with an Argon2id one. Clients that are
already signed in keep working; a client from before 0.9.3 can no longer make a *fresh*
sign-in to that account until it updates — it derives the old verifier and cannot prove the
password. Desktop auto-updates and the mobile bundle updates over the air, so this reaches
only an install that has neither.

Use a long, unique password here. It is doing more work than passwords usually do.

---

## 8. On the code being AI-written

Provenance isn't a useful axis. "Written by a person" is not a security property — plenty
of hand-written remote-access software has been catastrophic. The useful axes are **whether
it's reviewed** and **whether you can check it**. Here are the real numbers.

Reproduce them:

```bash
rg -t rust --no-filename -o '#\[(tokio::)?test\]' | wc -l          # 794
rg --files -g '*.test.ts' -g '*.test.tsx' frontend/src/ | wc -l    # 182
grep -c 'run: cargo test --workspace' .github/workflows/tests.yml   # 2  <-- the important one
rg -t rust --no-filename -o '\bunsafe\b' src/ tests/ | wc -l       # 0   (backend)
rg -t rust --no-filename -o '\bunsafe\b' crates/ frontend/src-tauri/src/ | wc -l   # 260
git log --format='%an' | sort | uniq -c                            # 1 author (see the note at the top)
```

| | |
|---|---|
| Rust test functions | **782** (src 145, tests 17, crates 522, src-tauri 98) |
| …that CI actually runs | **163** |
| Frontend tests | **176** files, **1714** cases, 0 skipped |
| e2e scripts / run in CI | **49** / **1** |
| CI backend database | real Postgres 16 container; actions pinned by commit SHA |
| `unsafe` blocks | **252** — all in the Windows desktop/capture/agent layer; **zero** in the backend |

### Read that table adversarially, because it deserves it

**This used to be the worst line in the document, and it is worth reading what it said.**
Until 2026-09-03: *"782 tests is only honest if you immediately say 'of which CI runs 163.'
The root `Cargo.toml` has no `[workspace]` section... 619 Rust tests are never built in CI.
And those 619 uncompiled tests and the 252 `unsafe` blocks are largely the same code — the
screen-capture and input-injection layer, which is precisely the part you care about."*

That is fixed. The root `Cargo.toml` is a workspace over `crates/*`, and CI runs
`cargo test --workspace --exclude puca` on **two** runners — Linux and Windows — plus the
desktop shell's own suite by manifest path. Two runners because roughly half of that code
is `#[cfg(windows)]`: a Linux-only job would have gone green having never compiled the
capture and injection layer, which is a worse lie than no job at all.

Verify it rather than believing it — the commands below print the counts, and check 7 in
the audit section shows CI passing `--workspace`. What has NOT changed: tests needing real
hardware still carry `#[ignore]`, so a headless runner skips them, and no CI runner has a
GPU or a physical display. Read `#[ignore]` as "a human has to run this".

Note the direction of travel: at v0.8.41 this said 418 tests / 92 in CI / 112 `unsafe`.
Every one of those numbers has roughly doubled, and **the untested-and-`unsafe` gap grew
faster than the tested part did**. The counts are re-measured per revision; the structural
problem behind them has not been fixed.

Other things you'd find anyway:

- **41 of the 42 e2e scripts are manual harnesses**, needing a hand-started backend and real
  audio/video hardware. Evidence of investigation, not regression protection.
- **No CI job builds the Windows installer.** The binary you'd install is an unreproducible
  local build from one machine, and it is **not code-signed** — you'd be clicking through a
  SmartScreen warning. **And it has been quarantined as malware**: Defender flagged v0.8.82
  as `Trojan:Win32/Bearfoos.B!ml` on a user's machine and closed the app. That is a
  behavioural ML detection reacting to things the remote-access agent genuinely does —
  SYSTEM-service persistence, screen capture with no on-screen indicator, synthetic input
  injection, autonomous network egress. The verdict on intent is wrong; the description of
  the behaviour is not. If you are weighing whether to trust this build, "an unsigned binary
  that does all of that" is the accurate framing, and no amount of documentation substitutes
  for a code-signing certificate this project has chosen not to buy.
- **This project's verification scaffolding has been silently broken before**, by its own
  account: `npx tsc --noEmit` was checking an empty program and always exiting 0, and a CI
  branch filter meant 309 commits shipped without CI ever running. Both are documented in
  `CLAUDE.md`. A "the tests pass" reassurance from this repo has been worth nothing before.
- **Hand-rolled protocol code**, and this is the honest core of the objection: SRP-6a
  reimplemented in TypeScript (including its own variable-time `modPow`) and matched to the
  Rust crate "empirically", with **no test vector**; an 864-line TURN client; a 512-line
  STUN gatherer; the media-frame AEAD envelope; a bespoke control-channel handshake that is
  neither Noise nor X3DH. **Only 2 of roughly 8 such constructions have known-answer tests.**
  This subsystem has already produced one full authentication bypass — found, fixed, and
  written up, but produced.
- **Dependency scanning covers only part of the tree.** CI's
  `supply-chain` job runs `cargo audit` over all three Rust lockfiles (the backend and
  `crates/*` in `Cargo.lock`, the desktop shell's `frontend/src-tauri/Cargo.lock`, the
  noise-suppression wasm's `frontend/df-wasm/Cargo.lock`) and fails on any vulnerability
  advisory that `.cargo/audit.toml` has not accepted with its reasoning; informational ones
  (a crate unmaintained, unsound or yanked) are printed as warnings and do not fail it,
  since neither the job nor that file denies warnings. The frontend job runs `npm audit`
  over `frontend/package-lock.json` through `frontend/scripts/check-npm-advisories.mjs`,
  which fails on a high or critical advisory against a package with no row in
  `docs/NPM_ADVISORIES.md`. Both run only when CI does (a push to `main` or a `work/**`
  branch, a pull request, a manual run), never on a schedule, so an advisory published
  after the last push waits for the next one. Nothing in CI scans the rest: the Steam Deck
  plugin's `integrations/decky/package-lock.json`, Púca Notes'
  `frontend/notes-app/package-lock.json`, the Android apps' Gradle dependencies (no
  lockfile), the iOS app's Swift package (`frontend/ios/App/CapApp-SPM/Package.swift`, no
  `Package.resolved`), or the GitHub Actions pinned by SHA in `.github/workflows`.
  `.github/dependabot.yml` asks Dependabot for security updates only:
  `open-pull-requests-limit: 0` on every ecosystem stops its routine version-update pull
  requests, and its alerts and security updates arrive only while the repository has them
  switched on in its settings, which is not something this tree can show. While they are
  on, GitHub's dependency graph covers the npm lockfiles too, but still not the Gradle
  builds, the Swift package or the pinned actions, as far as the tree shows: it reads
  Gradle only through dependency submission (a workflow, of which the tree has none, or
  GitHub's automatic submission, which is another repository setting), Swift only from a
  `Package.resolved`, which the tree does not have, and it raises no alert for an action
  pinned by SHA rather than by version. There is no Renovate.
- **Bus factor 1.** One author, no second reviewer, and no outside audit has ever been
  performed. The source is now public, so one is at least *possible* — but
  "auditable" and "audited" are different words, and only the first one is true here.

### What's fair on the other side

The backend has **zero** `unsafe`. Cryptographic primitives are `@noble` / WebCrypto /
`dalek`, not home-made. The security-policy modules have genuinely adversarial tests —
including one that fails if anyone adds an input-injection verb to the service protocol.
The authorisation design deliberately puts the load-bearing check on the client using key
material the server cannot obtain, which is the correct place for it, and it survived eight
attacks. And the failure modes throughout are fail-closed, not fail-open.

---

## 9. On centralized, closed-source remote-access tools

Not a hit piece against any specific vendor. Modern commercial remote-access software
generally has competent cryptography — mutually authenticated TLS with strong ciphers is
standard, and reputable vendors document a user-checkable connection fingerprint (the same
construction as an SSH host key), which would detect key substitution if you actually use it.

The differences that are actually load-bearing, for the category as a whole, not any one
product:

- **A vendor-operated master cluster is typically a mandatory trust anchor.** It issues the
  certificates both endpoints check, and it is usually distinct from the (sometimes
  independently-audited) session-routing infrastructure — a disclaimer that exonerates
  routing servers says nothing about the certificate authority behind them. It is common for
  a large share of sessions to relay through vendor infrastructure by default.
- **The client is typically closed source, not reproducibly built, and auto-updates
  silently.** Published independent audits of the cryptography are the exception, not the
  rule. This class of software has a real history of shared-secret and hardcoded-key
  incidents — a single embedded key common to every installation, discovered years after
  shipping, is not a hypothetical failure mode for centralized remote-access tools.
- **You cannot check any of it.** You can check all of this.

Which is the whole argument, and it is not a claim that this software is categorically
better than any specific alternative. It's a claim about what kind of trust each model
asks for.

---

## 10. If you want to check this yourself

Highest value first.

```bash
# 1. Can the agent log keystrokes?
#    Expect: no output at all, exit code 1 (ripgrep's "no matches").
rg -c 'SetWindowsHookEx|WH_KEYBOARD|WH_MOUSE|RegisterRawInput' crates/puca-agent/src/ crates/puca-input/src/

# 2. Does the agent listen on the network? Same: no output, exit 1.
rg -c 'TcpListener' crates/puca-agent/src/

# 3. Can another user reach your machine? Every device lookup is scoped to the
#    owning user id; there is no query that finds a device without one.
rg -n -A3 'FROM devices' src/ws.rs

# 4. Does the server see your keystrokes during remote control? Read the relay.
rg -n -A12 'Remote-control relay' src/ws.rs

# 5. What stops a malicious server from controlling your machine?
sed -n '70,82p' frontend/src/api/devices/peerKeys.ts
rg -n -B2 -A6 'enrolment record verified under the account signing key' \n  frontend/src/api/devices/session.ts

# 6. Is media E2EE enforced? (expect: `requireMediaE2ee: true` — ON by default since 0.8.130; the migration below it deliberately leaves it off on an engine that cannot satisfy it)
rg -n 'requireMediaE2ee' frontend/src/api/rtc/manager.ts frontend/src/components/settingsStore.ts

# 7. Does CI actually run the crates' tests, or only the backend's?
#    (expect 2 → a Linux job and a Windows job both pass --workspace)
grep -c 'run: cargo test --workspace' .github/workflows/tests.yml
#    ...and the desktop shell, which is excluded from the workspace on purpose:
grep -c 'frontend/src-tauri/Cargo.toml' .github/workflows/tests.yml

# 8. Who wrote this?
git log --format='%an' | sort | uniq -c | sort -rn
```

If any of it doesn't say what this document says it says, that is a bug in this document.
Report it — it is the kind of error that matters most here.

---

## 11. What "delete my account" actually deletes

Deletion is a **tombstone**, not a `DELETE FROM users`. The row survives with
every identifying and cryptographic field cleared, because messages, tasks and
moderation records reference it by foreign key and a hard delete would either
fail or take other people's history with it. Concretely
(`delete_account`, `src/handlers.rs`), all inside one transaction:

**Cleared on your row.** Username becomes `deleted#<id>`; display name, avatar,
join/leave sounds, email, public key, both wrapped identity seeds, both KDF
salts, the DM history key (its public half, its recovery-code wrap and its signature)
and the account signing key are nulled; every session row is revoked and its published
DM session key and signature are nulled, so an honest server stops serving them and a
database copy taken afterwards holds nothing to replay; the SRP salt and verifier are replaced with fresh RANDOM bytes
(not zeroes — a zero verifier is forgeable); `deleted_at` is set and
`token_version` is bumped, which revokes every outstanding JWT. Every live
socket for the account is hung up after the commit. On the device you delete it from,
the app takes the account's notifications away and wipes what it stored there (*What a
sign-out takes away from the running app*, above).

**Deleted outright.** Push/device tokens, the web app's push subscriptions
(each browser's push address and the mutes mirrored with it), notification preferences, friends,
friend requests, blocks, role assignments, server memberships, per-server
nicknames, email-verification and password-reset tokens, cross-user device
shares in both directions, your wrapped channel keys, and every invite you
created (the membership rows going away fires migration 062's trigger, the
same as a kick or a leave). The role and
membership rows matter more than they look: leaving them behind would silently
restore your old grants — an Admin role included — if the account ever rejoined.

**Kept, deliberately.**

- **Your messages and tasks**, as ciphertext attributed to the tombstone. They
  are other people's conversations too, and the server cannot read them to
  decide otherwise. Your personal notes' sealed text and picture refs
  (migration 065) are the exception: nobody else could ever open them, so
  they are nulled (`ACCOUNT_DELETE_CLEANUP`); the list rows stay, like the
  items in them.
- **Your enrolled devices**, REVOKED rather than deleted, because device shares
  reference those rows and "a revoked device stays revoked" is what stops a
  machine that still holds its Ed25519 key from minting fresh account tokens.
  The user-chosen machine NAME and the encrypted LAN details are wiped; the
  public keys and platform remain.
- **Moderation records** — audit-log and report rows — with the actor
  anonymised rather than removed. Erasing them on request would let an account
  delete the record of what it did.

**Your uploaded files are kept for a grace period (30 days by default — `DELETED_ACCOUNT_FILE_GRACE_DAYS`), then purged.** Your avatar, sounds, clip parts and every attachment you uploaded are stamped
`purge_after = now + 30 days` when the account is deleted, and the retention
sweep removes the file and then the row once that passes. Until then they
still open for anyone who could open them before. The grace period exists
because attachment ids live inside other people's end-to-end encrypted
messages: the server cannot see which channel a file was shared in, so it
cannot warn anyone — the delay is the warning, and the deletion confirmation
says so. An operator can clear `purge_after` within the window to undo a
mistaken deletion's file loss; nothing else about the tombstone is reversible.
Server icons, custom emoji and mode backgrounds you uploaded are NOT purged: they
belong to the server now and its members still see them.

If that changes, it needs to change as a product decision with three parts: the
deletion confirmation must say what happens to files you shared, there should be
a grace period (mark for deletion, purge after N days) so an accidental deletion
is recoverable, and the release notes have to say so. Until then, the honest
statement is the one above: **your account becomes unusable and unidentifiable,
your files do not go away.**

---

## 12. Who else on the server can see what: the permission boundary

Everything above is about the operator. This section is about the other people
signed in to the same server — the boundary between a member and a non-member,
and between a member and a channel that has been hidden from them. An
adversarial audit of that boundary (2026-09-05) confirmed the headline: **no
non-member can read content.** It also found a set of smaller leaks and stale
grants around the line, all of which are closed. A second pass the next day,
against the tree that closed them, looked for what a member who has been
removed, blocked or hidden from a channel could still do or learn, and found
twenty-five more in that family; they are closed in 0.9.5 and marked as such
below. The ones worth knowing about, because they change what a member can do:

**Manage Roles cannot be used on yourself unless you are an administrator.**
Assigning or removing a role checks that the role sits below your highest and
carries no permission bit you lack (`assign_role` / `remove_role`,
[`src/role_handlers.rs`](../src/role_handlers.rs)). But a role's per-channel
overwrites are not bits. A role with *zero* permissions passes the subset test,
and if it carries an allow overwrite for `VIEW_CHANNEL` on a hidden channel,
giving it to yourself opens that channel; removing from yourself the role that
carries the *deny* does the same. So a caller who is not the owner or an
administrator gets `403 Cannot change your own roles` when the target is
themselves. Administrators are exempt because they can see every channel
already — the check buys nothing against them.

**A check the database cannot make refuses the request.** A permission,
ownership or rank lookup, a quota, a rate limit or a block lookup that FAILS
(a busy pool, a dropped connection) answers `503` with `Retry-After: 2`, and
nothing is served, stored or sent ([`src/try_again.rs`](../src/try_again.rs)).
Several used to fold the failure into a pass: with the server's owner
unreadable for a moment, a moderator's kick, ban, timeout or role change
reached the owner (`can_moderate` read them as "not the owner, no roles"); an
upload skipped the storage quota and the clip-part cap; a blocked user's
reaction to a DM went through; slowmode, the report limit, the
verification-mail and password-reset limits and the reactions and checklist
caps opened; an owner could delete their account while still owning
servers; a new recovery code could be set without re-wrapping the v4 history
key (stranding every v4 message); and `PATCH /keys/public` could write over an
established identity key (each of those last three behind the password proof
or recovery proof it also needs). Others folded it into
a refusal the client believed, such as "Channel not found" for a channel that
is there, or a 404 for your own public key that, read twice at sign-in, made
the client refuse the identity your password had just unlocked. And some
answered with something made up: `GET /channels/:id/keys` served a failed
read of the channel's epochs as a channel with no keys yet (`current_epoch`
0), which a device with no epoch floor answers by minting epoch 1, and on the
409 that follows it could take up the superseded epoch-1 key that a removed
member still holds; a failed read of the wrapped keys was `keys: []`. And a
switch of a voice channel between mesh and SFU whose read of the channel
failed committed without putting the call out, so the room went on in two
halves. The real 404
and 403 are unchanged. The forgot-password route keeps its one answer
whichever way its limit lookup goes (it sends nothing when it cannot count),
because a different answer there would say which addresses have an account.

**Revoking CONNECT now removes you from the call, on both transports.** The
eviction sweep that runs after a kick, ban or permission change
(`broadcast_perms_changed_and_evict`, [`src/ws.rs`](../src/ws.rs)) used to
re-check `VIEW_CHANNEL` only, while both join gates require `CONNECT` as well:
a member denied CONNECT could not rejoin, but was never removed. It now
re-checks CONNECT for voice rooms and evicts from the mesh room (`RoomLeft`)
and from the SFU room alike. The sweep runs in a task of its own, one at a
time per server, so a request the client abandons still gets it; a kick or
ban starts it straight after the membership change commits, before the audit
row is written. A sweep stops calling LiveKit after the first call LiveKit
does not answer and leaves the rest to the resync, so a hung LiveKit delays
it by about one 5 s timeout. The request waits for it for at most 10 s and
then answers while the sweep finishes.

**A member without Speak can be in a call, but nobody plays their
microphone.** Until this change Speak was enforced nowhere on mesh channels,
and on SFU channels it broke the join outright. Mesh voice is peer-to-peer,
so the server cannot take a member's audio off the wire. It is the authority
instead: everyone in a voice room is told each member's Speak right when they
join, and again whenever a role, a role assignment or a channel overwrite
changes it (`VoiceSpeakState`, [`src/ws.rs`](../src/ws.rs)). Every receiving
app refuses to play a member flagged as not allowed, and stops one already
playing (`SpeakGate`,
[`frontend/src/api/rtc/speakGate.ts`](../frontend/src/api/rtc/speakGate.ts)).
The member's own app never opens the microphone in that channel, and closes it
on a mid-call revoke. A second audio stream from a peer with no screen share
announced behind it is held as well, so it cannot be passed off as share
audio. On SFU channels LiveKit enforces it too: a join token grants the
microphone only with Speak, and when a live session's microphone grant no
longer matches the member's Speak (a change mid-call, or a token minted
before it) the server changes the grant through LiveKit's
`UpdateParticipant`, which unpublishes the microphone and refuses a new one
([`src/sfu.rs`](../src/sfu.rs)). The limits:

- On mesh channels enforcement happens at the receiver, so an app older than
  this change still plays a denied member who also runs an older or modified
  app. SFU channels do not depend on the receivers (given the webhook or the
  resync; see the last point).
- Screen-share audio is governed by Stream, not Speak: a member allowed to
  share can be heard through their share. Deny Stream as well to silence
  someone completely.
- On a mesh channel, a receiver that misses the one frame about a member (its
  connection so far behind that the server drops frames to it) treats that
  member as allowed until their right changes again or they rejoin.
- A Speak granted mid-call takes effect when the member rejoins. Video and
  Stream are checked when a camera or share starts; one already running is
  not stopped.
- On an SFU channel only the microphone grant changes on a live session,
  including every call in progress when the server restarts. LiveKit's grant
  for camera and screen share catches up with a Video or Stream change at the
  member's next join (or, after a join-time grant LiveKit did not confirm, at
  the next permission change in that server). A rejoin whose
  `participant_joined` webhook was lost is caught only if its grant differs
  from the one last confirmed, so after a Video- or Stream-only change such a
  rejoin can keep its old camera or share grant until the next join the
  server sees. Until then the start check above
  binds Púca's own app only; a modified app can publish what its join grant
  allowed.
- LiveKit's side needs the server to know the session, from the
  `participant_joined` webhook or the resync (`LIVEKIT_API_URL`). A deploy
  with neither falls back to the join token alone: a Speak revoked mid-call
  is then enforced by the receivers only, as on mesh.

**Queued and in-flight state is re-authorised against the permissions you have
now, not the ones you had.** Frames parked for a device that was offline are
re-checked when it connects (the delivery branch of `handle_socket`,
[`src/ws.rs`](../src/ws.rs); a visible client's parked queue is discarded
outright): a `MessageNotification` has VIEW re-resolved before it is sent; a
`ClipPending` is dropped unless the recipient can still VIEW both the voice
channel the clip came from and the text channel it would be posted to
(0.9.5 — stricter than the live rule below, so an approver hidden from the
target channel who was offline at proposal time learns of the proposal from
`GET /clips/pending` on reconnect rather than from the parked doorbell); a
parked `DirectMessage` is dropped, and a parked `FileOffered` left
parked, when a block in either direction or a change to "Allow DMs from
server members" now forbids the pair (`users_can_dm`, 0.9.5) — the file's
sender is later told the recipient "never came online", exactly what they are
told about an absent one. A live clip proposal ([`docs/CLIPS.md`](CLIPS.md))
checks, on every read and every vote, that the caller can still VIEW the voice
channel it was recorded in (0.9.5); a kicked or newly hidden-from member gets
a 404, is omitted from `GET /clips/pending`, and their vote no longer counts.
The target text channel decides what a participant may *see*, never whether
they are one: an approver who cannot VIEW the channel the clip would be posted
to keeps their consent seat — their voice is in the footage and approval is
unanimous, so refusing them the doorbell or the vote would not protect the
hidden channel, it would deadlock every proposal in that call into a silent
expiry — and `target_channel_id` and `target_channel_name` are both `null`
for them on `GET /clips/:id` and `/clips/pending` (`clip_access` /
`ClipAccess::sees_target`, [`src/clip_handlers.rs`](../src/clip_handlers.rs);
before 0.9.5 they read the hidden channel's id and name from the proposal; a
database error resolving the target reads as redacted, one resolving the
voice channel as not-a-participant). Every clip frame — proposed, pending,
vote update, resolved — carries only the clip id, counts and an outcome, and
is re-authorised per recipient against the voice channel at the moment it is
sent (`still_views_voice_channel`), so a proposer or approver kicked mid-vote
stops receiving them over the socket the kick left open. The approver list's
`online` flag is what everyone else sees — visibly online *and* "Show online
status" on — rather than raw socket presence.

**Servers created before migration 004 carried a mask nobody chose.** That
migration backfilled an `@everyone` role into every server that existed at
the time with the literal `104324673`
([`migrations/004_add_missing_tables.sql`](../migrations/004_add_missing_tables.sql)).
That number is Discord's default `@everyone` value, and under this schema's
bit layout ([`src/permissions.rs`](../src/permissions.rs)) it decodes to
`MANAGE_CHANNELS`, `MANAGE_ROLES`, `KICK_MEMBERS` and `BAN_MEMBERS` for every
member — and, because a base `MANAGE_CHANNELS` used to retain VIEW through
any deny (`layer_overwrite_rows`, until 0.9.5 — see the next paragraph),
every "hide this channel from that role" overwrite on such a server was
inert. Servers created after that migration got the ordinary
member defaults and were never affected. Migration 061
([`migrations/061_retire_discord_everyone_mask.sql`](../migrations/061_retire_discord_everyone_mask.sql))
resets the rows that still carry that whole mask to what 004 should have
written, and first bumps those servers' member generation, which makes clients
rotate the channel keys so the next epoch is wrapped only for the members the
corrected permissions still let see each channel. If you are a
member of such a server you will notice you have lost channel and role
management you never should have had; the owner can grant it back through a
real role. Nothing here recovers what a member may already have seen.

**A "hide this channel" overwrite now binds Manage Channels holders too
(0.9.5).** Before, the resolver put `VIEW_CHANNEL` back after layering for any
member whose roles carried `MANAGE_CHANNELS`, so that a channel manager could
not lock themselves out. But a member's base permissions are the OR of every
role they hold *and* `@everyone`, and the resolver could not tell which role
the bit came from — so an `@everyone` role carrying Manage Channels (the
migration-004 fossil above, or an owner ticking that box for `@everyone`)
made every explicit VIEW deny on the server a no-op for every member, and the
key distributor, which shares that resolver, wrapped each channel's epoch key
for them. Migration 061 only repairs rows still carrying the *whole* 004 mask;
an `@everyone` edited since, or granted the bit deliberately, kept the hole.
The special case is gone: the only thing that overrides a deny is
`ADMINISTRATOR` (the owner resolves to it before layering), the same rule
Discord applies. A Manage Channels holder who is VIEW-denied on a channel now
gets the same 404 as any other member the channel is hidden from, cannot manage
it from inside, and is not in its key-wrapping set. In the official client
this is a real lockout — the channel editor is reached only from the sidebar
row, and the sidebar and Server Settings omit a channel the caller cannot
VIEW — so recovery is through the owner or an administrator, through another
manager editing the role or overwrite from a place they can see, or through
the overwrite endpoints directly, which gate on *server-level* Manage
Channels (`require_manage_channels`), not on the channel-effective bit, so
that honest path stays open even while the channel itself answers 404 (the
comment on `layer_overwrite_rows` says the same). The VIEW gate, the bulk
channel listing and the key-wrapping viewer set (`get_channel_viewer_ids`)
all go through the one layering function, so the three cannot disagree about
who is a viewer. `MANAGE_CHANNELS` itself still cannot be granted through a
per-channel allow mask.

**A collection's deny reaches the channels inside it (decided 2026-11-05).**
Until then the three resolvers read only the overwrite rows of the channel they
were asked about, so a member denied View on a *collection* could still list,
read, write in, fetch the epoch key of, join the voice room of and receive live
traffic from every channel inside it (only the official client's sidebar hid
the rows); a deny on the channel itself or on the whole server was always
complete. Now `layer_with_collections` in `src/permissions.rs`, which all three
resolvers call, carries a collection's removals down to its channels and
nothing else: it is the **intersection** form. For a member, what the
collections above a channel removed from their base permissions is taken from
the channel's own result, except the bits the channel's own overwrites allow
back; a collection's *allow* contributes nothing to a channel, it only lifts
the collection's own deny on the collection. So the result is never more than
the channel's own rules give (a test over thousands of generated rows checks
exactly that), nobody gains anything at deploy, and members who reached those
channels through a denied collection lose that. Collections are followed up to
any depth (no limit, which would drop the outermost collection, the one most
likely to hold the deny) and a loop ends the walk (PATCH refuses to build one;
two requests at once could, and the walk survives it). The channel's own allow
restores a bit whichever role it is on, so it does not follow the one-channel
rule that a role's cross beats @everyone's tick. `create_channel` announces a new channel inside a collection to the
resolver's viewer set, not to base permissions, and moving a channel to another
collection runs the same perms sweep as an overwrite edit. **Not changed:** a
member who held the keys before keeps them, and can read what they already hold;
the sweep rotates the key for what is written afterwards (see
SFU_TIER2_DESIGN.md).

**Read Message History covers reactions (0.9.5).** Who reacted to a message,
and reacting or un-reacting yourself, need `READ_MESSAGE_HISTORY` in the
channel as well as VIEW (`require_message_history!`,
[`src/reaction_handlers.rs`](../src/reaction_handlers.rs)) — the bit the
message list, pins and edit histories already check; a member denied it gets
the same 403 on all three reaction routes. A reaction roster is a list of who
was in the conversation, which is history. The live `ReactionUpdate` frame
stays VIEW-gated: it carries no content. In the same spirit, "mark server as
read" now writes read-state only for the channels the caller can VIEW
(`mark_server_read`, [`src/server_handlers.rs`](../src/server_handlers.rs));
before, it marked a hidden channel read too, so restoring VIEW later hid
whatever had been posted meanwhile. The route answers a bare 200 either way.

**An invite dies with its creator's membership, and after seven days unless
told otherwise (0.9.5).** Every member holds Create Invites by default, and
until now the only statement that ever removed an invite was the Manage Server
delete route: a member kicked from a private server kept a working door for
any other account they controlled, and the list did not say whose door it was.
Migration 062
([`migrations/062_revoke_departed_member_invites.sql`](../migrations/062_revoke_departed_member_invites.sql))
adds a row trigger on `server_members` that deletes the departing member's
invites — kick, ban, leave and account deletion all delete that row, and the
trigger fires for the cascade too, so there is no sixth site to forget — and
removes on upgrade any existing invite whose creator is no longer a member. An
invite created without an explicit lifetime now gets 168 hours
(`resolve_expiry_hours`, [`src/invite_handlers.rs`](../src/invite_handlers.rs));
"never" has to be asked for as `expires_in_hours: 0`, which both dialogs send
when you choose it — a 0.9.4 client choosing Never omits the field and mints a
7-day code until it updates. The list shows who created each code, and
creating or deleting one is written to the audit log (`invite_create` /
`invite_delete`, with the code in the details; the log's readers hold
`ADMINISTRATOR`, a smaller audience than the Manage Server holders who can
already list every live code).

**A block is a block everywhere (0.9.5).** Blocking someone now dissolves the
friendship and any pending friend request between you, in one transaction
(`block_user`, [`src/moderation_handlers.rs`](../src/moderation_handlers.rs));
unblocking does not restore it — it deletes any request sent across the
block meanwhile (below) and any friends row still beside it, only when a
block row was actually removed, so a stray unblock cannot unfriend anyone.
Pairs blocked before 0.9.5 still held their friends row, and with it every
friendship-derived capability the block was meant to end: the blocked
account stayed on your presence audience, saw you come online and go
offline, and could read your per-device DM key list. Migration 063
([`migrations/063_block_dissolves_friendship.sql`](../migrations/063_block_dissolves_friendship.sql))
removes, once at upgrade, every friends row and every pending friend request
beside an existing block — an upgrading user's friends list loses everyone
they had blocked without any action on their part — and the friends list and
friendship status ignore any friends row beside a block as a second line.
Presence honours a block on every reader, push and pull alike: the fan-out
excludes a blocked pair in either direction outright (`presence_audience`,
[`src/ws.rs`](../src/ws.rs)), and `GET /servers/:id/members`,
`/servers/:id/members-with-roles` and `GET /users/search` report
`is_online: false` for anyone with a block against the caller in either
direction (`blocked_ids_for`, [`src/dm_handlers.rs`](../src/dm_handlers.rs))
— the official client polls the member list every ten seconds, so gating
the frames alone would have hidden nothing. All of them fail closed: when the
block lookup errors, every row in that response reads offline. Blocking an
id that was never issued, one outside the 32-bit range, or a deleted account
answers the same empty 200 as a real block and writes nothing
(`block_target`) — the foreign-key 500 it used to raise was an existence
oracle over the id space, tombstones included; only a self-block is refused
(400), and a failed existence probe is a 500 with nothing written. A friend
request across a block used to be refused with a 403, which told the sender
which of them had blocked the other (`GET /blocked` shows you your own
direction). It is now written, and is a real pending request from the
sender's side — the same bare 201, a repeat answers 409 "already pending", it
is listed outgoing, `request_sent` is true — and nonexistent from the
recipient's: absent from their incoming list, `request_received` false with
no id, and accept or reject on its id answer the route's ordinary 404
(`hidden_from_recipient`, [`src/friend_handlers.rs`](../src/friend_handlers.rs),
which also hides when the block lookup fails). Unblocking deletes it, which
to the sender is indistinguishable from a rejection. No frame or wake is
sent for a friend request today; whatever adds one must consult that rule.
The DM routes had the same tell — `POST /dms`, `POST /dms/:id/messages`
and the WebSocket `DirectMessage` frame answered a blocked pair "You cannot
message this user" — and now answer the same 403 `DMS_NOT_ACCEPTED` (the
frame: the same error text) as a recipient who simply does not take DMs
from the caller. A request to a deleted account is
a 404, and deleted accounts no longer appear in anyone's friend or request
lists.

**Your identity keys are served only to people who have a reason to hold them
(0.9.5).** `GET /users/:id/public-key` and `GET /users/:id/signing-key`
answered any signed-in account for any id, tombstones included — an
enumeration oracle for the whole id space. They now answer 404 unless the
caller is that user, a friend, a member of any server they share, or someone
that user has already written to; never for a deleted account, and never for
an id outside the 32-bit range
(`users_share_identity_context`, [`src/dm_handlers.rs`](../src/dm_handlers.rs);
`path_user_id`, [`src/handlers.rs`](../src/handlers.rs) — an id 2³² above your
own used to truncate onto you, which on `/dm-keys` handed the caller their own
material under an alias). A block is deliberately **not** a refusal here, and
the two key gates differ on purpose. The per-device DM key list (`/dm-keys`)
keeps the stricter conversation rule of the next paragraph and now also
refuses across a block: it exists only to wrap a *new* DM, which a block
forbids anyway. The identity key is a dependency of things a block does not
end. A shared server counts whether or not the target takes DMs from its
members, because every member who can see a channel already receives that
key through `GET /channels/:id/member-keys` (it is what channel keys are
wrapped to); the pairwise media key and the DTLS pin between two peers in a
server voice call derive from it, and a block evicts nobody from a call; and
the DM history you already hold decrypts under it. Withholding it across a
block would not have protected anything — it would have silently downgraded
that pair's call (with "Require encryption for calls" on, the default, their
media would simply have been dropped both ways behind a permanent "setting up
encryption"), and turned an existing DM thread, which `start_conversation`
deliberately keeps readable across a block, into rows rendered as "sender
key unverified". So a block does not affect call encryption or DM history at
all: blocked co-members in a call keep pairwise media E2EE and the DTLS pin,
and blocking a DM partner leaves the existing thread decryptable. A blocked
*stranger* is still refused, because none of the gate's other terms hold for
them.

**Leaving a call really leaves it (0.9.5).** A `LeaveRoom` for a voice room now
retracts the leaver's media to everyone still in it — the same `StreamStopped`,
`ScreenShareStopped` and `CameraStopped` the eviction path sends — whether or
not the client sent `StopStream` first, and the official client closes its
peer connection to anyone the roster drops (`retireDepartedPeer`,
[`frontend/src/components/VoicePanel.tsx`](../frontend/src/components/VoicePanel.tsx));
before, a client that skipped `StopStream` kept receiving the call's audio
after leaving. A `LeaveRoom` for a room the connection never joined now does
nothing, where it used to broadcast a spoofed "left" for the caller into a
room they could not see. A chat frame sent into a voice room goes through the
same gate as one sent into a text channel — VIEW *and* `SEND_MESSAGES`, then
the member-timeout deny list, failing closed on a database error
(`chat_admission` in the `ChatMessage` arm, [`src/ws.rs`](../src/ws.rs)); a
timed-out member, or one who can connect but not send, can no longer inject
content into a call. The one carve-out is the `__VOICE_STATUS__` ping (mute,
deafen, clip-armed): from a connection currently joined to that voice room it
is admitted on VIEW and `CONNECT` alone and skips the timeout list. It is the
room's only transport for those flags, `SEND_MESSAGES` is offered and
described everywhere as a text-channel bit, and the clip-armed badge is how
the others learn the call is being recorded on that machine — so binding it
to Send Messages froze every such member at "unmuted, not recording" for the
whole room. A ping from a connection that is not in the room, or anything
that is not a ping, keeps the full gate. Moving or disconnecting someone from
voice requires the moderator to be able to VIEW the channel the target is in
(`move_member_voice`), with the route's existing "not in a voice channel"
answer otherwise; a server mode's switch is the exception, ending the calls in
the channels it hides whether or not whoever presses it can see them, and
counting for them only the ones they can (docs/SERVER_MODES.md); reporting a message requires being able to VIEW its channel
(`create_report`, through `check_message_view`), with the same 400 as an
unknown id. A server's pinned clips channel is reported as `null` to members
who cannot VIEW it (`visible_clip_channel_id`,
[`src/server_handlers.rs`](../src/server_handlers.rs)), on the server list and
on join alike.

**Leave / Move here from another device acts on your own account only.** The
"You're in Lounge on your PC" bar ([`docs/USER_GUIDE.md`](USER_GUIDE.md),
*Your call on another device*) sends `LeaveOwnVoice` or a `JoinRoom` with
`take_over`. Neither names a user: the server takes the account from the
socket's own token and touches only that account's other connections, so no
one can end or take over anybody else's call with them, and a take-over join
passes the same VIEW and `CONNECT` checks as any join before it removes
anything. `OwnVoiceState` — which voice channel your account is in, its
server's name, the kind of device holding it, and whether you are muted or
deafened in it (the same status the call's members are already shown) — is
sent only to your own
connections that asked for it, never to anyone else and never to the phone's
background delivery socket. The device kind is whatever that device reported
about itself (`?kind=`, and `?form=tablet` for a tablet) and labels your
devices to each other; nothing privilege-bearing reads it. A connection that is not itself in a voice room
can no longer stop or start media there on the account's behalf, so a
displaced device's teardown cannot cut the call that moved. On an SFU
channel a move removes only the LiveKit sessions minted by the old device's
sign-in session (recorded per identity at `sfu-token`), and a session that
was moved or ended from another device — or whose account is in voice on
another device at all — cannot rejoin a call by a reconnect replay, only by
a deliberate join.

**Revoking a device reaches every socket it signed in (0.9.5).**
`DELETE /devices/:id` used to hang up only the connection that had attested as
that device; a second socket on the same session, or one opened with a token
the device minted, stayed up and kept sending and receiving. It now revokes the
device's sessions and kills every socket authenticated on any of them
(`revoke_device`, [`src/device_handlers.rs`](../src/device_handlers.rs) — the
pairing `logout_session` uses). The operator-gated migration password reset
(`ALLOW_MIGRATION_PASSWORD_RESET`) now does what *Sign out on all devices*
(`logout`) does: bumps `token_version`, revokes every session and every
enrolled device, and hangs up every socket — before, it installed new SRP
material and left every outstanding token and device valid — and it refuses a
deleted account. That path proves no identity at all, so it cannot leave
anything standing.

**A password change does NOT un-enrol devices — by design.** `change_password`,
the recovery-code reset and the e-mail reset bump `token_version`, so every
outstanding JWT dies and every browser and app asks for the new password. An
enrolled My Devices machine is different: it holds its own signing key and
mints a fresh token with it (`/devices/token`, which reads the current
`token_version`), so it stays signed in and remote access keeps working —
un-enrolling it would lock the owner out of every computer they reach remotely
until they could stand in front of it. The consequence is stated where the
password is changed: a lost or stolen *enrolled* machine is cut off by *Sign
out on all devices* (or by revoking it under My Devices), not by a new
password.

**A revoked device's sessions are refused on every request, whatever the
timing.** Revoking a device marks the sessions it proved, but that sweep can
only reach rows that exist when it runs. An enrolled machine gets its session
from `/devices/token` (it signs a server nonce with its device key), and a
mint that read the device as live just before the revoke, then wrote its
session row just after the sweep, came out with a live session for a device
its owner had just revoked. That token was accepted on every request and
renewed, and the owner could not revoke it again, because the Devices tab
hides a revoked device. Now the check every REST request, socket upgrade and
TURN-credential request makes refuses a session bound to a revoked device,
whatever the session's own row says (`token_session_live`,
[`src/auth.rs`](../src/auth.rs)). That check alone closes the hole. Behind
it, the mint writes its row only while the device is live, holding a lock on
the device row, and returns no token without the row
(`INSERT_DEVICE_SESSION`, [`src/device_token.rs`](../src/device_token.rs)).
The revoke also marks the device before it sweeps the device's sessions, in
one transaction (`revoke_device`), so a racing mint either lands before the
sweep, which then catches it, or waits and finds the device revoked.

The same holds for a connection that proves which device it is. A socket
attests by signing its connection's nonce with the device key, and the server
then binds the socket's session to that device. The attestation used to read
the device as live, check the signature, attest the socket and then bind the
session, with no second look at the device. A revoke landing in between found
no bound session to sweep and no attested socket to hang up. The socket then
stayed attested as the revoked device, receiving that device's traffic
(file offers waiting for it, remote-control signalling, presence) until it
disconnected. Now the bind re-reads the device under the same lock on its row,
and the socket is attested only after the bind has committed
(`bind_attested_device`, [`src/ws.rs`](../src/ws.rs)). A revoke that got
there first is seen and the attestation refused; one that comes after finds
the session bound, revokes it and hangs up the socket. A socket whose session
is not bound to this device (a legacy token with no session id, or a session
an earlier attestation already bound to a different device) can be reached by
a revoke only through the device it attested as, and a revoke landing in the
instant between the bind's commit and the socket being marked as attested
would miss it. So once the socket is marked, the device is read once more,
before anything is delivered to it (`complete_attestation`). A revoke that
committed before that read is seen, and the socket's attestation is taken back
and the socket hung up. One that commits after it finds the socket already
marked, and its own hang-up reaches it.

A device-minted token is minted for an hour
(`DEVICE_TOKEN_TTL_HOURS`), but it is an ordinary session: the first request
renews it into a 24-hour token that keeps sliding for up to 30 days from the
mint (`MAX_SESSION_DAYS`). The short first expiry limits only a token nobody
uses. A copied device token stops working when the device is revoked, or when
anything bumps the account's token version (*Sign out of every device*, a
password change or a recovery reset).

**"Show online status" holds against file offers (0.9.5).** A file offered to
someone hiding their presence used to be delivered silently when they were
online and parked with a notice to the sender when they were not — a presence
oracle. The sender now gets the same "parked" note and the same "never came
online" expiry in both cases, while the offer itself still reaches an online
recipient (`target_is_hidden` / `show_online_status`,
[`src/ws.rs`](../src/ws.rs), carried as `hidden_target` in
[`src/state.rs`](../src/state.rs)). The mask fails closed: a recipient whose
setting cannot be read — a database error, or no row — is treated as hidden,
so an outage does not hand the sender the online bit; only a row that
positively says "show online status" keeps the parked/delivered distinction.

**Idle and away are new information about a person, shared narrowly.** A
dot that turns idle after ten minutes and away after an hour tells everyone
who can see it roughly when you stop and start using your devices — over a
large public server that is a sleep and work pattern. So:
`UserStatus` reaches exactly the `UserOnline` audience (people who share a
server with you and your friends, a block in either direction removed —
`presence_audience`), never search (`/users/search` is instance-wide and
carries no status); nothing is sent at all for someone with **Show online
status** off; **Show when I'm idle or away** (`users.show_idle_status`,
migration 072, default on) off makes others see plain online while you are
connected. What a device reports is one number — how long nobody has used
it (the desktop's OS-wide last-input time, or the page's own input and
visibility) — never what was typed or clicked; the server keeps it in memory
on the socket and stores nothing ([`src/presence.rs`](../src/presence.rs)).
A report changes only the sender's own connection, so nobody can make
another user idle, and a connection that did not announce the capability
cannot report at all. The server owns both clocks and coalesces each user's
broadcasts (a drop at most once per 10 seconds, a return at once), and the
report frame has its own small rate limit, so a client flapping its reports
cannot turn each one into a fan-out to every member of every shared server
(a report over that limit still updates the sender's own state, and the
sweep publishes it; only the immediate fan-out is skipped).
Headless device sessions (the LAN waker, the sign-in-screen service) never
count as someone at a screen. Turning **Show online status** off cannot be
undone by a device connecting at the same moment: the server refuses to
cache a read of the setting that began before a change of it, so a hidden
status stays hidden for the life of the connection.

**Two people who share no server cannot open a conversation** unless they are
friends or the recipient wrote first. The Settings toggle **"Allow DMs from
server members"** now means precisely that (`recipient_accepts_dms`,
[`src/dm_handlers.rs`](../src/dm_handlers.rs)): with it on, anyone who shares
a server with you may write to you; with it off, only friends and people you
have written to yourself. A stranger who shares no server is refused whichever
way it is set — before, the flag's name promised a shared-server test that the
code never made, so any account could open a conversation with any user id,
including a deleted account's tombstone, and then read back the target's
display name and the list of their signed per-device DM keys (a device count).
Both routes now apply the same relationship rule; the deleted-account case is
a 404. Since 0.9.5 `/dm-keys` also refuses a pair in which either has blocked
the other — `POST /dms` already did, and the key list did not.

None of this changes §2: the operator still sees all of it.

---

## 13. Discord in a window of its own (Windows desktop app, off by default)

The desktop app can open Discord's own website in a window of its own
(**Settings → Advanced → Desktop App → Show Discord in the server rail**). That
window is a separate process with no Tauri and nothing of Púca in it: no script
of Púca's in the page, no message channel, no host objects, no interception of
its requests, its own WebView2 profile held exclusively, top-level pages pinned
to Discord's own domains, and no permission granted to any other site. For
Discord's own app, the microphone, the camera and reading the clipboard are
WebView2's own question, notifications are Púca's question (asked only after a
press in Discord's page), and location and every other kind are refused; autoplay
(playing sound and video by itself) is left to WebView2's own rule, which asks
nothing (`permission_decision` in `discord_window.rs`). A screen share goes through
WebView2's own picker, from Discord's app only. Púca's own window can only open
it, bring it forward, and close it to delete its profile ("Sign out of Discord and clear its data on this PC").
Your Púca server never sees any of it. [DISCORD.md](DISCORD.md) names the code
that enforces each part (`frontend/src-tauri/src/discord_host.rs`,
`frontend/src-tauri/src/discord_window.rs`), the tests that hold it, and what
remains: malware on the PC can read its saved sign-in as it could any browser's;
a malicious Púca update would be trusted like any installed app's, which signed
updates and the public source mitigate; and WebView2's own security updates come
from Microsoft, with Edge's.

## 14. Notes handed to a local model (desktop app, off by default)

Púca Notes in the desktop app can send notes you pick to a language model you run
yourself (docs/NOTES.md, *Ask your local model*). Doing that takes those notes out of
end-to-end encryption on purpose: the model program receives them as plain text. What
holds, and what does not:

- **Only when you press Ask, only what the dialog lists.** It is off by default. Nothing
  runs in the background, nothing is indexed or embedded, and the question and answer
  live in the open dialog only; closing it, signing out, or anything that reloads the
  page aborts the request (the shell stops every ask when the page starts loading) and
  forgets both. Your Púca server is not involved and sees none of it.
- **"This PC" means a loopback address, not "Ollama".** The desktop shell, not the page,
  makes the request (`frontend/src-tauri/src/local_model.rs`) and refuses any host that
  is not `127.0.0.0/8`, `::1` or `localhost` (which it resolves to those itself), any
  proxy, and any redirect. But whatever program is listening on that port receives the
  notes: if the model is not running, another program on the PC could have taken its
  port. That is the same trust you already give every program you run (malware on the
  PC can read the unlocked app anyway). What the model program does with a request —
  logs, history — is its own; check its settings.
- **Another machine needs a second yes, for that address.** The setting refuses a
  non-loopback address until you confirm *Send notes I pick to <address>, unencrypted*,
  under a warning that the notes leave the PC and arrive there unencrypted. The
  confirmation belongs to that exact address and is dropped when it is edited. Over
  `http` the notes also cross the network unencrypted; over `https` the network cannot
  read them but whoever runs that machine can.
- **Shared notes can try to steer the model.** A note shared in a channel carries words
  other people wrote, and those go to the model with yours. The dialog says so when a
  picked note is shared, the notes are fenced and the system prompt says they are data,
  but a model can still be talked into anything. So the answer is given no power: it is
  rendered as plain text (no Markdown, no HTML, no links), so an image or link in it —
  the usual way a steered answer smuggles note text to someone's server — fetches
  nothing; the request offers no tools; and nothing is written into a note or anywhere
  else unless you press *Copy* (the clipboard, and any clipboard history you keep) or
  *Add as a note* (a new note of yours, sealed like any other). What remains is that an
  answer can be wrong, or say something misleading in plain words: read it as you would
  read the shared note itself.
- **No key leaves.** Attachment references go with their keys removed; pictures, files
  and voice notes are not sent, and a part this device cannot decrypt is left out.

The tests that hold each part are listed at the end of docs/NOTES.md, *Ask your local
model*.
