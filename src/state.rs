//! Global Application State
//!
//! Thread-safe state management for WebSocket sessions and rooms.

use axum::http::HeaderMap;
use dashmap::mapref::entry::Entry;
use dashmap::DashMap;
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, Notify};

use crate::email::EmailService;
use crate::protocol::ServerMessage;

/// A pending recovery-reset challenge (proof-of-possession of the identity
/// seed). Short-lived; keyed by lowercased username in AppState.recovery_challenges.
#[derive(Clone)]
pub struct RecoveryChallenge {
    /// Server ephemeral X25519 private scalar (32 bytes).
    pub server_ephemeral_secret: [u8; 32],
    /// Random challenge nonce (32 bytes).
    pub challenge: [u8; 32],
    /// When this challenge expires (created + 2 min).
    pub expires_at: Instant,
}

/// One live peer-to-peer file transfer. Control plane only — the bytes travel
/// over a WebRTC data channel between the two clients and never reach here.
#[derive(Clone)]
pub struct FileTransfer {
    /// Who offered the file.
    pub from: UserId,
    /// Who it was offered to. Only these two may signal on this transfer.
    pub to: UserId,
    /// Offered (not yet accepted). An offer nobody answers is reaped sooner
    /// than a running transfer, which may legitimately last a long time.
    pub accepted: bool,
    /// Last activity; drives the reap so an abandoned transfer cannot pin an
    /// entry for the process lifetime.
    pub touched_at: Instant,
    /// Connection that made the offer, and the one that accepted.
    ///
    /// Only meaningful when `from == to` — sending a file to your OWN account,
    /// PC to phone. There, routing by user id is ambiguous: `peer_of(me)`
    /// answers `me`, so every signal would fan out to BOTH devices including
    /// the one that sent it, and each end would try to apply its own SDP
    /// offer. These pin each leg to a specific socket so the two devices can
    /// actually talk to each other.
    pub from_conn: u64,
    pub to_conn: Option<u64>,
    /// Set while the offer is PARKED: the target had no live socket (or, for a
    /// self-transfer, no second device) when it was made, so the FileOffered
    /// could not be delivered. The payload is held here and re-emitted by
    /// `deliver_parked_offers` when a qualifying connection appears; `None`
    /// once delivered (or for offers that went straight out). Parked offers
    /// age out on the ordinary unaccepted-offer TTL.
    ///
    /// Exists because "offline" and "phone in a pocket" are indistinguishable
    /// at offer time: Android drops the chat socket the moment the app
    /// backgrounds, and the receiver has to pick the phone up to tap Accept
    /// anyway — refusing the offer outright made the feature unusable for the
    /// exact case it was built for (field-confirmed 2026-08-10).
    pub parked_offer: Option<ParkedOffer>,
    /// The recipient hides their presence (`show_online_status = false`).
    /// Every sender-facing note this transfer could produce is then shaped so
    /// the sender cannot tell hidden-online from offline: the offer is
    /// reported as parked at offer time even when it went straight out, the
    /// "reached them" note is never sent, and expiry reports "never came
    /// online". The offer itself still reaches the recipient — only what the
    /// SENDER observes is flattened. Always false for a self-transfer.
    pub hidden_target: bool,
}

/// What a parked-offer sweep produced: offers for the qualifying connection,
/// and the notes the SENDER is owed (delivery confirmations, or a
/// cancellation when their offering socket died while the offer waited).
pub struct ParkedDelivery {
    pub offers: Vec<ServerMessage>,
    pub sender_notes: Vec<(UserId, ServerMessage)>,
}

/// The deliverable payload of an offer waiting for its target to connect.
#[derive(Debug, Clone)]
pub struct ParkedOffer {
    pub from_username: String,
    pub name: String,
    pub size: u64,
    pub mime: String,
    pub sha256: String,
    /// Self-transfers only: deliver exclusively to this device when named.
    pub target_device: Option<String>,
    /// The offer MAC, carried through so a parked offer delivered later still
    /// arrives authenticated (see FileOffered.auth).
    pub auth: Option<String>,
    /// The record version, the sender's DTLS fingerprint and the offer time —
    /// inside the MAC, so a parked offer must carry them too or it fails
    /// authentication on delivery while the live path passes.
    pub auth_v: Option<u8>,
    pub fp: Option<String>,
    pub ts: Option<u64>,
}

impl FileTransfer {
    /// Is `user` one of the two parties?
    pub fn involves(&self, user: UserId) -> bool {
        user == self.from || user == self.to
    }

    /// The other party, given one of them.
    pub fn peer_of(&self, user: UserId) -> Option<UserId> {
        if user == self.from {
            Some(self.to)
        } else if user == self.to {
            Some(self.from)
        } else {
            None
        }
    }

    /// True when both ends are the same account (PC -> phone).
    pub fn is_self_transfer(&self) -> bool {
        self.from == self.to
    }

    /// For a SELF transfer, the connection at the other end from `conn_id`.
    /// `None` for a normal two-party transfer (route by user id there), or
    /// while the receiving device has not accepted yet.
    pub fn opposite_conn(&self, conn_id: u64) -> Option<u64> {
        if !self.is_self_transfer() {
            return None;
        }
        if conn_id == self.from_conn {
            self.to_conn
        } else {
            Some(self.from_conn)
        }
    }
}

/// Lifecycle of a device-control session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeviceSessionState {
    /// The host has been asked but has not answered yet.
    Pending,
    /// The host accepted; signalling and input may flow.
    Active,
}

/// One live "control my own device" session.
///
/// Modelled on `FileTransfer`, NOT on rooms: a device session is a 1:1 pinned
/// pair of connections with its own lifetime and its own authorization, which
/// is exactly what a room cannot express.
///
/// The critical difference from `FileTransfer::opposite_conn` is that this one
/// has NO user-id fallback. Routing is always connection-to-connection, and
/// membership of the session IS the authorization — so a message can never be
/// delivered to "some other device of that user" the way a user-scoped send
/// would. That fan-out is the shape audit H6 closed (see send_signal_to_user).
#[derive(Clone)]
pub struct DeviceSession {
    /// Who is driving. Stored separately from `host_user` since v1, which is
    /// exactly what let cross-user shares land as a check rather than a
    /// protocol break: same-account sessions have them equal, a session under
    /// an accepted device share does not.
    pub controller_user: UserId,
    pub host_user: UserId,
    /// The controller's username, stamped from the authenticated connection's
    /// claims at DeviceConnect. Carried so share-session notices to the OWNER
    /// can name the person without a lookup at send time.
    pub controller_username: String,
    /// Whether DeviceInput may flow. Always true same-account; under a share
    /// it requires the 'control' capability — enforced HERE at the relay, not
    /// just hidden in the controller's UI, so a modified client cannot send
    /// input on a view-only grant. (The host client enforces it again for any
    /// input path that does not cross this relay.)
    pub allow_input: bool,
    pub controller_conn: u64,
    pub host_conn: u64,
    pub controller_device: String,
    pub host_device: String,
    pub state: DeviceSessionState,
    /// Last activity; drives the reap so an abandoned session cannot pin an
    /// entry (and a host's single active slot) for the process lifetime.
    pub touched_at: Instant,
    /// When a side's socket dropped mid-session. An ACTIVE session is held for
    /// a short grace window instead of being destroyed — a phone that
    /// backgrounds the app long enough for the OS to close its socket used to
    /// lose the session outright, because by the time it reconnected the
    /// server had already deleted the entry and told the host "the other
    /// device disconnected". The reaper collects a session whose detached side
    /// never came back (see DEVICE_SESSION_DETACH_GRACE_SECS in ws.rs).
    pub controller_detached_at: Option<Instant>,
    pub host_detached_at: Option<Instant>,
    /// When the idle reaper FIRST spared this session for being
    /// quiet-but-connected (see the reprieve in ws.rs). Cleared by real
    /// relayed traffic and by a reattach. Bounds how long the sparing can
    /// go on: a socket task that panics skips its disconnect cleanup, which
    /// leaves its conn REGISTERED and the session attached-on-paper — such a
    /// ghost passes the registry check too, so without this bound one panic
    /// would pin the host's single slot until the process restarts.
    pub reprieved_since: Option<Instant>,
}

/// What `reattach_device_session` decided.
pub enum DeviceReattachOutcome {
    /// The claiming side was rebound to its new socket; tell both ends.
    /// `other_detached` is whether the PEER is itself still detached — the
    /// claimant must be told, because when both sides dropped together the
    /// DevicePeerReconnecting notice was addressed to a conn that no longer
    /// existed, and a claimant told only "reattached" cleared its banner over
    /// a session whose other half was still gone.
    Rebound {
        other_conn: u64,
        other_user: UserId,
        other_detached: bool,
    },
    /// No session by that id (or it never went Active — a mid-handshake
    /// session cannot survive a socket change, its peer was already told).
    NoSuchSession,
    /// The session exists but the claimant is not either of its recorded
    /// (user, device) pairs. Answered with SILENCE at the call site: a
    /// stranger must not learn which session ids are live.
    NotYours,
}

impl DeviceSession {
    /// The connection at the other end from `conn_id`, or `None` if `conn_id`
    /// is not part of this session at all.
    ///
    /// Returning `None` for a stranger is the whole authorization check for
    /// every message after `DeviceConnect`: no DB lookup, no room, just "are
    /// you one of the two sockets in this session".
    pub fn opposite_conn(&self, conn_id: u64) -> Option<u64> {
        if conn_id == self.controller_conn {
            Some(self.host_conn)
        } else if conn_id == self.host_conn {
            Some(self.controller_conn)
        } else {
            None
        }
    }

    /// The user owning the connection at the other end.
    pub fn opposite_user(&self, conn_id: u64) -> Option<UserId> {
        if conn_id == self.controller_conn {
            Some(self.host_user)
        } else if conn_id == self.host_conn {
            Some(self.controller_user)
        } else {
            None
        }
    }

    pub fn involves_conn(&self, conn_id: u64) -> bool {
        conn_id == self.controller_conn || conn_id == self.host_conn
    }
}

/// Unique user identifier
pub type UserId = i64;

/// Room identifier (channel or voice room)
pub type RoomId = String;

/// Who read a conversation, as `AppState::send_read_elsewhere` leaves it out:
/// the connection a `ConversationSeen` came on, or the session (JWT `sid`) of
/// a REST read, which knows no socket.
#[derive(Debug, Clone, Copy)]
pub enum ReadBy<'a> {
    Conn(u64),
    Session(&'a str),
}

/// Two `ConversationRead`s that say the same thing (`web_push_record_read`).
fn same_read(a: &ServerMessage, b: &ServerMessage) -> bool {
    match (a, b) {
        (
            ServerMessage::ConversationRead { server_id: s1, channel_ids: c1, whole_server: w1, conversation_id: d1 },
            ServerMessage::ConversationRead { server_id: s2, channel_ids: c2, whole_server: w2, conversation_id: d2 },
        ) => s1 == s2 && c1 == c2 && w1 == w2 && d1 == d2,
        _ => false,
    }
}

/// A connected WebSocket session (one per live connection; keyed by user in
/// `AppState.sessions`, so the user id lives on the map key).
#[derive(Debug)]
pub struct Session {
    pub username: String,
    pub tx: mpsc::Sender<ServerMessage>,
    /// Unique per-connection id, so a closing connection removes exactly its
    /// own entry from the user's session list (see unregister_session).
    pub conn_id: u64,
    /// Server-side hangup for THIS connection. `token_version` is only checked
    /// at the WS upgrade, and the receive loop only re-checks the JWT's expiry
    /// per frame — so revoking a token (account deletion, password change,
    /// recovery reset) left every already-open socket fully privileged for the
    /// rest of the JWT's lifetime. The receive loop selects on this, so a
    /// notify drops the socket immediately and its ordinary disconnect cleanup
    /// runs (rooms reaped, UserLeft/UserOffline broadcast).
    pub kill: Arc<Notify>,
    /// The JWT session id this socket authenticated with ("" for a legacy
    /// token). DeviceAttest binds it to the proven device in token_sessions;
    /// `kill_sid_sessions` hangs it up when that one session is signed out.
    pub sid: String,
    /// Set once this connection has proved possession of a registered device's
    /// signing key (see the DeviceChallenge/DeviceAttest exchange in ws.rs).
    ///
    /// `None` is normal and must stay usable: the web shell has no device key,
    /// and every already-deployed client predates the exchange entirely. An
    /// unattested connection keeps working for chat and simply is not
    /// addressable by device — attestation is a ROUTING control, not the
    /// security boundary. The real boundary is the host verifying the
    /// controller's device signature inside the E2EE handshake.
    pub device_id: Option<String>,
    /// A background DELIVERY session (the phone's native notification socket,
    /// `?mode=delivery`). Not a person at a screen: excluded from presence
    /// (a phone in a pocket must not read as "online" to friends), from
    /// file-transfer deliverability (it can only drop an offer on the floor —
    /// shipping this unmarked broke PC-to-pocketed-phone transfers outright),
    /// and it is the drain target for the undelivered-notification queue.
    pub delivery: bool,
    /// Device id CLAIMED at connect (`?device=`), unproven. Read by
    /// `kill_device_sessions` ONLY, so "sign out this device" can hang up the
    /// phone's delivery socket — which never attests (the signing key lives in
    /// the WebView it exists to outlive). Deliberately a separate field from
    /// the attested `device_id` above: nothing privilege-bearing may ever read
    /// this one, because anyone can claim any id.
    pub claimed_device_id: Option<String>,
    /// The client announced `?caps=own_voice`: it understands
    /// `ServerMessage::OwnVoiceState` (and the new RoomLeft fields), so it may
    /// be sent the account's voice state. False for every client that
    /// predates the feature - those are never sent the frame.
    pub own_voice: bool,
    /// What kind of device this connection SAID it is (`?kind=`): one of
    /// "desktop", "mobile", "browser", "tablet" (`kind=mobile&form=tablet`,
    /// `crate::ws::parse_ws_caps`; sent as `mobile` plus a form by
    /// `crate::ws::kind_on_wire`), or None. Self-reported and unproven - it
    /// only ever labels the account's own devices to each other ("on your
    /// PC"), and nothing privilege-bearing reads it.
    pub client_kind: Option<&'static str>,
    /// How this connection takes part in idle/away presence
    /// (`crate::presence`): a delivery or headless session not at all, an
    /// old UI client as always-active, a reporting client by its reports.
    pub activity: crate::presence::SessionActivity,
    /// Announced the `presence` capability: the only connections that are
    /// sent `UserStatus` frames (an older client must never get one).
    pub presence_frames: bool,
    /// Announced the `games` capability (`crate::presence::CAP_GAMES`): the
    /// only connections that are sent Game* frames. Never a delivery socket.
    pub games: bool,
    /// The page on this connection said it cannot show a notification by
    /// itself right now (`ClientMessage::SetPushAway`): a phone's web app in
    /// the background, which iOS freezes within seconds while its socket
    /// stays up for another minute or more, or a page being left. For WEB
    /// PUSH ONLY its browser then counts as away (`sid_is_present`), as if
    /// this socket had closed; nothing else reads it. False at connect (an
    /// older client never sends the frame), never set on a delivery socket.
    pub push_away: bool,
    /// This connection has sent a `SetPushAway`. A `carried` one is honoured
    /// only as the FIRST (`carry_conn_push_away`): later, the connection has
    /// been heard on screen, and its browser's away moment must move.
    pub push_reported: bool,
    /// Announced `read_elsewhere` (`crate::presence::CAP_READ_ELSEWHERE`):
    /// the only connections that are sent `ServerMessage::ConversationRead`
    /// (`send_read_elsewhere`). Never a delivery socket: the Android app's
    /// native socket reads no such frame (docs/SECURITY_MODEL.md, *Read on
    /// another device*).
    pub read_elsewhere: bool,
}

/// One continuous stretch of a user's MEMBERSHIP of a voice room. `left_ms` is
/// None while they are still in it. Unix millis, not `Instant`: they are
/// compared against a clip window computed by the server from a client's
/// RELATIVE times ("ended N ms ago"), so a wall clock is the right type.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PresenceSpan {
    pub user_id: UserId,
    pub joined_ms: i64,
    pub left_ms: Option<i64>,
    /// They turned their camera / a screen share on at some point in this span
    /// — their PICTURE may be in a clip of the room, not just their voice; the
    /// approval prompt says so.
    pub had_camera: bool,
    pub had_share: bool,
}

/// Bounded, TTL'd voice-presence history for ONE room. Never persisted.
///
/// This exists for exactly one question: "who could be heard in the window
/// [a,b]?" — the required-approver set for a clip (docs/CLIPS.md, plan D1). It
/// answers only for times at or after `observed_from_ms`; before that the
/// honest answer is "I do not know", and the proposal handler REFUSES rather
/// than returning a set it cannot vouch for. A silently-short approver list is
/// indistinguishable from a correct one — that distinction is the whole point.
///
/// Keyed on room MEMBERSHIP (`Room::member_conns` 0↔1), not on `streamers`:
/// `clear_media` is user-level and, with a user on two devices, stopping on
/// one clears the other's presence too (documented limitation below) — which
/// would drop that user's veto over footage they are in. Membership is
/// connection-refcounted and immune to it, and it errs toward MORE approvers
/// (a listener who never published is still someone whose channel this was).
#[derive(Debug, Clone)]
pub struct PresenceLog {
    observed_from_ms: i64,
    spans: Vec<PresenceSpan>,
}

impl PresenceLog {
    /// Longest reach a proposal can have: it may end up to MAX_ENDED_AGO_MS ago
    /// and be up to MAX_CLIP_MS long, padded at the start. Derived, not a
    /// literal — a retention shorter than the reachable window silently shrinks
    /// the approver set to whatever the CLIENT declared.
    pub const MAX_ENDED_AGO_MS: i64 = 10 * 60 * 1000;
    pub const MAX_CLIP_MS: i64 = 600 * 1000;
    pub const PAD_MS: i64 = 2 * 1000;
    pub const RETENTION_MS: i64 = Self::MAX_ENDED_AGO_MS + Self::MAX_CLIP_MS + Self::PAD_MS + 5 * 60 * 1000;
    /// A room with 32 people cycling every 20 s fits comfortably. On overflow the
    /// OLDEST CLOSED span is dropped and `observed_from_ms` advances to its
    /// `left_ms` — forgetting without advancing the watermark would make the log
    /// vouch for a period it no longer remembers.
    pub const MAX_SPANS: usize = 512;

    pub fn new(now_ms: i64) -> Self {
        Self { observed_from_ms: now_ms, spans: Vec::new() }
    }

    pub fn observed_from_ms(&self) -> i64 {
        self.observed_from_ms
    }

    fn open_index(&self, user_id: UserId) -> Option<usize> {
        self.spans.iter().rposition(|s| s.user_id == user_id && s.left_ms.is_none())
    }

    /// Idempotent: a no-op when a span is already open for this user.
    pub fn open_at(&mut self, user_id: UserId, now_ms: i64) {
        if self.open_index(user_id).is_some() {
            return;
        }
        if self.spans.len() >= Self::MAX_SPANS {
            if let Some(i) = self.spans.iter().position(|s| s.left_ms.is_some()) {
                let dropped = self.spans.remove(i);
                self.observed_from_ms = self.observed_from_ms.max(dropped.left_ms.unwrap_or(now_ms));
            }
        }
        self.spans.push(PresenceSpan { user_id, joined_ms: now_ms, left_ms: None, had_camera: false, had_share: false });
    }

    /// Record that the user's open span carried camera / screen-share media.
    pub fn mark_media(&mut self, user_id: UserId, camera: bool, share: bool) {
        if let Some(i) = self.open_index(user_id) {
            if camera { self.spans[i].had_camera = true; }
            if share { self.spans[i].had_share = true; }
        }
    }

    /// Per overlapping user: (had_camera, had_share) OR'd across their spans in the window.
    pub fn overlapping_media(&self, start_ms: i64, end_ms: i64) -> HashMap<UserId, (bool, bool)> {
        let mut out: HashMap<UserId, (bool, bool)> = HashMap::new();
        for s in self.spans.iter().filter(|s| s.joined_ms <= end_ms && s.left_ms.map_or(true, |l| l >= start_ms)) {
            let e = out.entry(s.user_id).or_insert((false, false));
            e.0 |= s.had_camera;
            e.1 |= s.had_share;
        }
        out
    }

    /// Idempotent: a no-op when no span is open.
    pub fn close_at(&mut self, user_id: UserId, now_ms: i64) {
        if let Some(i) = self.open_index(user_id) {
            self.spans[i].left_ms = Some(now_ms.max(self.spans[i].joined_ms));
        }
    }

    /// Everyone whose presence OVERLAPS [start_ms, end_ms], inclusive at both
    /// edges. Inclusive on purpose: a user who left exactly at `start_ms` was
    /// audible in the first sample, and every rounding decision here must err
    /// toward ADDING an approver.
    pub fn overlapping(&self, start_ms: i64, end_ms: i64) -> HashSet<UserId> {
        self.spans
            .iter()
            .filter(|s| s.joined_ms <= end_ms && s.left_ms.map_or(true, |l| l >= start_ms))
            .map(|s| s.user_id)
            .collect()
    }

    /// The earliest join of `user_id` the log still remembers, if any.
    pub fn first_join_of(&self, user_id: UserId) -> Option<i64> {
        self.spans.iter().filter(|s| s.user_id == user_id).map(|s| s.joined_ms).min()
    }

    /// True iff `user_id` was present for the WHOLE of [start_ms, end_ms] with no
    /// gap (a single span covers it). Used to attest a solo clip.
    pub fn present_throughout(&self, user_id: UserId, start_ms: i64, end_ms: i64) -> bool {
        self.spans.iter().any(|s| s.user_id == user_id && s.joined_ms <= start_ms && s.left_ms.map_or(true, |l| l >= end_ms))
    }

    /// Drop closed spans older than RETENTION_MS and ALWAYS advance the
    /// watermark to the pruned horizon (so the log never vouches for a period it
    /// has forgotten).
    pub fn prune_at(&mut self, now_ms: i64) {
        let horizon = now_ms - Self::RETENTION_MS;
        self.spans.retain(|s| s.left_ms.map_or(true, |l| l >= horizon));
        if horizon > self.observed_from_ms {
            self.observed_from_ms = horizon;
        }
    }

    /// Nothing open and nothing worth remembering — a member-less room's log may
    /// finally be dropped.
    pub fn is_expired_at(&self, now_ms: i64) -> bool {
        let horizon = now_ms - Self::RETENTION_MS;
        self.spans.iter().all(|s| s.left_ms.map_or(false, |l| l < horizon))
    }

    #[cfg(test)]
    pub fn open_users(&self) -> HashSet<UserId> {
        self.spans.iter().filter(|s| s.left_ms.is_none()).map(|s| s.user_id).collect()
    }
    #[cfg(test)]
    pub fn span_count(&self) -> usize {
        self.spans.len()
    }
}

/// Wall clock in unix millis (the presence log's time base).
pub fn now_unix_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// A voice member's rights, resolved from ONE channel resolution (the join's
/// recheck, or the perms sweep): SPEAK, the NO_RECEIVE / STREAM_ONLY
/// restrictions (docs/STREAM_ONLY.md).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VoiceRights {
    pub can_speak: bool,
    pub receives: bool,
    pub reads_text: bool,
}

impl VoiceRights {
    pub fn of(perms: crate::permissions::Permissions) -> Self {
        VoiceRights {
            can_speak: perms.has(crate::permissions::Permissions::SPEAK),
            receives: perms.receives_media(),
            reads_text: !perms.is_stream_only(),
        }
    }
}

/// A room that users can join (text channel, voice channel, or stream)
#[allow(dead_code)]
#[derive(Debug, Clone)]
pub struct Room {
    pub id: RoomId,
    pub name: String,
    pub members: Vec<UserId>,
    pub streamers: Vec<UserId>,
    pub screen_sharers: Vec<UserId>,
    pub camera_users: Vec<UserId>,
    /// Which CONNECTIONS of each member are in the room. `members` stays the
    /// user-level view every consumer reads; this refcounts it so that with
    /// multi-device sessions a user only leaves the room when their LAST
    /// joined connection leaves — and a dead device's membership is reaped on
    /// its own disconnect instead of lingering as a ghost.
    member_conns: HashMap<UserId, HashSet<u64>>,
    /// Which CONNECTIONS of each user hold each media kind. Media is
    /// per-connection even though `streamers`/`screen_sharers`/`camera_users`
    /// stay the user-level view everyone reads.
    ///
    /// This exists because the membership refcount alone can't tell "another
    /// device" from "the same device after a reconnect". A client replays
    /// JoinRoom for every remembered room when its socket comes back, so while
    /// the dead connection is still being reaped the user has TWO connections
    /// in the room — and a user-level check ("are they still a member?") then
    /// discards the media the dead one held, so no *Stopped event is ever sent
    /// and viewers keep a frozen tile forever.
    streamer_conns: HashMap<UserId, HashSet<u64>>,
    share_conns: HashMap<UserId, HashSet<u64>>,
    camera_conns: HashMap<UserId, HashSet<u64>>,
    /// The MediaStream id each sharer ANNOUNCED for their screen share, kept
    /// so a late joiner's ScreenShareStarted replay can carry it — mesh peers
    /// classify the arriving video by this id (see protocol.rs). Only ever
    /// read for users currently in `screen_sharers`, written on announce and
    /// dropped on stop; a re-share overwrites, so a stale entry cannot
    /// outlive its usefulness.
    pub share_stream_ids: HashMap<UserId, String>,
    /// Voice-presence history (membership-keyed) — see PresenceLog. Maintained
    /// INSIDE the methods that mutate `members` (add_member / remove_member /
    /// remove_member_conn), never at the call sites, so a new mutator cannot
    /// forget it. Only voice_* rooms are ever asked; text rooms carry an unused
    /// empty log.
    pub presence_log: PresenceLog,
    /// Members of a VOICE room the server has found WITHOUT the SPEAK right in
    /// this channel; absent = may speak. The server is the authority for it and
    /// tells the room (`ServerMessage::VoiceSpeakState`) — mesh audio is
    /// peer-to-peer, so receivers refusing a flagged member is the only
    /// enforcement there is. Set through `set_can_speak`, which refuses a
    /// non-member, and cleared INSIDE `remove_member` (which
    /// `remove_member_conn` reaches when the last connection goes), like
    /// `presence_log`, so an entry never outlives the membership it describes
    /// and a later re-join starts from the join gate's fresh answer.
    speak_denied: HashSet<UserId>,
    /// Members of a VOICE room whose roles carry NO_RECEIVE (the room is told,
    /// `VoiceSpeakState.receives`), and members capped by STREAM_ONLY, who are
    /// not sent the room's text (`text_denied`, see `broadcast_text_to_room`).
    /// Kept exactly like `speak_denied`: written through `set_voice_rights`
    /// (members only), cleared inside `remove_member`.
    receive_denied: HashSet<UserId>,
    text_denied: HashSet<UserId>,
    /// Users who left this VOICE room since the last drain, for the games
    /// layer (docs/GAMES.md, *Where the departure hook goes*): a seated
    /// player's seat goes into its disconnect grace. Filled INSIDE
    /// `remove_member` (which `remove_member_conn` reaches when the last
    /// connection goes), like `presence_log`, so no mutator can forget it;
    /// drained by `AppState::settle_room`, which every mutator calls after
    /// dropping its guard - the games layer locks tables, and a table lock
    /// must never be taken under a `rooms` guard.
    game_departures: Vec<UserId>,
}

/// Which media kinds a departing connection released at the USER level (i.e.
/// no other connection of theirs still holds it), so the caller knows which
/// *Stopped events to broadcast.
#[derive(Debug, Clone, Copy, Default)]
pub struct ReleasedMedia {
    pub streamer: bool,
    pub screen_sharer: bool,
    pub camera_user: bool,
}

impl ReleasedMedia {
    pub fn any(&self) -> bool {
        self.streamer || self.screen_sharer || self.camera_user
    }
}

/// The three per-connection media kinds a room tracks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaKind {
    Stream,
    ScreenShare,
    Camera,
}

impl Room {
    pub fn new(id: RoomId, name: String) -> Self {
        Self {
            id,
            name,
            members: Vec::new(),
            streamers: Vec::new(),
            screen_sharers: Vec::new(),
            camera_users: Vec::new(),
            member_conns: HashMap::new(),
            streamer_conns: HashMap::new(),
            share_conns: HashMap::new(),
            camera_conns: HashMap::new(),
            share_stream_ids: HashMap::new(),
            presence_log: PresenceLog::new(now_unix_ms()),
            speak_denied: HashSet::new(),
            receive_denied: HashSet::new(),
            text_denied: HashSet::new(),
            game_departures: Vec::new(),
        }
    }

    /// Every (user, connection) joined to this room - the games fan-out's
    /// audience, read under the room guard and used after it is dropped.
    pub fn member_conn_pairs(&self) -> Vec<(UserId, u64)> {
        self.member_conns.iter().flat_map(|(&u, conns)| conns.iter().map(move |&c| (u, c))).collect()
    }

    /// The departures recorded since the last drain (see `game_departures`).
    pub fn take_game_departures(&mut self) -> Vec<UserId> {
        std::mem::take(&mut self.game_departures)
    }

    /// Tests: departures recorded and not yet drained.
    #[cfg(test)]
    pub fn pending_game_departures(&self) -> usize {
        self.game_departures.len()
    }

    /// Record whether `user_id` may speak in this (voice) room. Returns true
    /// when the stored right CHANGED, so a caller re-evaluating a member knows
    /// whether the room needs telling.
    ///
    /// A no-op returning false for a user who is not a member: the entry is
    /// cleared only when a member leaves, so one written for somebody already
    /// gone (they left between a caller's resolve and this write) would never
    /// be cleared, and would silence them on their next join before the join
    /// gate had said a word.
    pub fn set_can_speak(&mut self, user_id: UserId, can_speak: bool) -> bool {
        if !self.members.contains(&user_id) {
            return false;
        }
        if can_speak {
            self.speak_denied.remove(&user_id)
        } else {
            self.speak_denied.insert(user_id)
        }
    }

    /// Whether `user_id` may speak here, as far as the server has resolved it.
    /// Absent = may speak: only a resolved deny is stored.
    pub fn can_speak(&self, user_id: UserId) -> bool {
        !self.speak_denied.contains(&user_id)
    }

    /// Store all of a voice member's resolved rights at once. Returns true when
    /// something the ROOM is told changed: speak, receive, or the text flag,
    /// which the room hears as `VoiceSpeakState.stream_only`. A no-op for a
    /// non-member, for the reason `set_can_speak` gives.
    pub fn set_voice_rights(&mut self, user_id: UserId, rights: VoiceRights) -> bool {
        if !self.members.contains(&user_id) {
            return false;
        }
        let speak = self.set_can_speak(user_id, rights.can_speak);
        let receive = if rights.receives {
            self.receive_denied.remove(&user_id)
        } else {
            self.receive_denied.insert(user_id)
        };
        let text = if rights.reads_text {
            self.text_denied.remove(&user_id)
        } else {
            self.text_denied.insert(user_id)
        };
        speak || receive || text
    }

    /// May the room's members send `user_id` media? Absent = yes.
    pub fn receives(&self, user_id: UserId) -> bool {
        !self.receive_denied.contains(&user_id)
    }

    /// Is `user_id` sent the room's text (chat that is not a status ping)?
    pub fn reads_text(&self, user_id: UserId) -> bool {
        !self.text_denied.contains(&user_id)
    }

    pub fn add_member(&mut self, user_id: UserId, conn_id: u64) {
        self.member_conns
            .entry(user_id)
            .or_default()
            .insert(conn_id);
        if !self.members.contains(&user_id) {
            self.members.push(user_id);
            self.presence_log.open_at(user_id, now_unix_ms());
        }
    }

    /// Turn a media kind on/off for ONE connection. The user-level view stays
    /// on while any of their connections still holds it.
    pub fn set_media(&mut self, kind: MediaKind, user_id: UserId, conn_id: u64, on: bool) {
        let (conns, view) = match kind {
            MediaKind::Stream => (&mut self.streamer_conns, &mut self.streamers),
            MediaKind::ScreenShare => (&mut self.share_conns, &mut self.screen_sharers),
            MediaKind::Camera => (&mut self.camera_conns, &mut self.camera_users),
        };
        if on {
            conns.entry(user_id).or_default().insert(conn_id);
            if !view.contains(&user_id) {
                view.push(user_id);
            }
            match kind {
                MediaKind::Camera => self.presence_log.mark_media(user_id, true, false),
                MediaKind::ScreenShare => self.presence_log.mark_media(user_id, false, true),
                MediaKind::Stream => {}
            }
        } else {
            Self::release_one(conns, view, user_id, conn_id);
        }
    }

    /// Clear a media kind for the user across ALL their connections.
    ///
    /// This is deliberately what an EXPLICIT stop does, and it is exactly the
    /// pre-existing behaviour (`streamers.retain(|id| id != user)` + an
    /// unconditional broadcast). It is NOT connection-scoped, on purpose:
    ///
    /// The server cannot distinguish a live second device from a dead socket
    /// awaiting reap — a half-open connection is still a registered session, so
    /// there is no liveness signal to filter on. Given that ambiguity, matching
    /// the unconditional broadcast is the safe side: state and event always
    /// agree, and an explicit stop always takes effect immediately. Scoping it
    /// per connection instead would swallow the stop for up to the idle timeout
    /// (~90 s) after any reconnect, which is the common case.
    ///
    /// KNOWN LIMITATION (pre-existing, unchanged by the connection-scoped work):
    /// with two devices of one user in the SAME voice room, stopping on one
    /// clears the other's presence too. Fixing that needs the client to
    /// identify its device across reconnects so the server can tell a
    /// superseded connection from a second one.
    ///
    /// Per-connection release is for the DISCONNECT path (`remove_member_conn`),
    /// where the question is "what did this dead socket still hold?" — there the
    /// connection is unambiguously gone.
    pub fn clear_media(&mut self, kind: MediaKind, user_id: UserId) {
        let (conns, view) = match kind {
            MediaKind::Stream => (&mut self.streamer_conns, &mut self.streamers),
            MediaKind::ScreenShare => (&mut self.share_conns, &mut self.screen_sharers),
            MediaKind::Camera => (&mut self.camera_conns, &mut self.camera_users),
        };
        conns.remove(&user_id);
        view.retain(|&id| id != user_id);
        if kind == MediaKind::ScreenShare {
            self.share_stream_ids.remove(&user_id);
        }
    }

    /// Drop one connection's claim; returns true when the USER-level flag went
    /// from on to off (i.e. that was their last connection holding it).
    fn release_one(
        conns: &mut HashMap<UserId, HashSet<u64>>,
        view: &mut Vec<UserId>,
        user_id: UserId,
        conn_id: u64,
    ) -> bool {
        let Some(set) = conns.get_mut(&user_id) else {
            return false;
        };
        if !set.remove(&conn_id) {
            return false;
        }
        if set.is_empty() {
            conns.remove(&user_id);
            let had = view.contains(&user_id);
            view.retain(|&id| id != user_id);
            return had;
        }
        false // another connection of theirs still holds it
    }

    /// Remove one connection's membership AND release whatever media it held.
    /// The user leaves the room only when no other of their connections
    /// remains joined, but their media is released as soon as the connection
    /// that owned it goes away — that's the reconnect case.
    ///
    /// VOICE PRESENCE IS EXEMPT — see `inherit_stream_claim`.
    pub fn remove_member_conn(&mut self, user_id: UserId, conn_id: u64) -> ReleasedMedia {
        let mut released = ReleasedMedia {
            streamer: Self::release_one(
                &mut self.streamer_conns,
                &mut self.streamers,
                user_id,
                conn_id,
            ),
            screen_sharer: Self::release_one(
                &mut self.share_conns,
                &mut self.screen_sharers,
                user_id,
                conn_id,
            ),
            camera_user: Self::release_one(
                &mut self.camera_conns,
                &mut self.camera_users,
                user_id,
                conn_id,
            ),
        };
        if released.screen_sharer {
            self.share_stream_ids.remove(&user_id);
        }
        if let Some(conns) = self.member_conns.get_mut(&user_id) {
            conns.remove(&conn_id);
            if conns.is_empty() {
                self.member_conns.remove(&user_id);
                self.remove_member(user_id); // closes the presence span
            }
        }
        if released.streamer {
            released.streamer = !self.inherit_stream_claim(user_id);
        }
        released
    }

    /// When a dead connection was the last holder of the user's VOICE PRESENCE
    /// but the user still has connections joined to this room, hand the claim to
    /// those survivors instead of releasing it. Returns true when it did.
    ///
    /// Why voice presence and only voice presence:
    ///
    /// `StreamStopped` is not cosmetic — every peer deletes the user from the
    /// voice roster, closes the mesh `RTCPeerConnection` and removes their
    /// `audio-<id>` element. In an SFU room that audio loss is PERMANENT (no new
    /// track event ever fires); mesh self-heals only after a 30–60 s ICE-failure
    /// reconnect. So emitting it while the user is demonstrably still in the room
    /// is the worst outcome available.
    ///
    /// A pure per-connection release only avoids that if the client re-claims on
    /// its new socket — and that re-announce is a one-shot the server never
    /// acknowledges (`can_mutate_room` fails closed on any DB error), and clients
    /// older than 0.6.10 never send it at all. Since the client force-reconnects
    /// at 45 s without a pong while the reap waits `WS_IDLE_TIMEOUT_SECS`, a
    /// half-open socket puts the fresh connection in the room ~30 s BEFORE the
    /// zombie is reaped, so "the reap finds only the zombie holding voice" is the
    /// dominant path, not an edge case. Inheriting makes the fix independent of
    /// the client: a 0.6.10+ client already re-claimed (so `release_one` returned
    /// false and this never runs), and an older client gets exactly the
    /// user-level semantics it has always had.
    ///
    /// Screen share and camera are deliberately NOT inherited. They are the
    /// reason the per-connection work exists: a stale claim there leaves a frozen
    /// ghost tile and keeps the user in `screen_sharers` forever, which then
    /// replays a bogus `ScreenShareStarted` to everyone who joins the room later.
    /// Losing one costs a tile the sharer can restore, never audio.
    ///
    /// This also sits on the explicit `leave_room` path, where it is a no-op in
    /// practice: leaveVoice sends StopStream (→ `clear_media`, user-level)
    /// BEFORE LeaveRoom, so nothing is left to release. A client that leaves the
    /// room without stopping gets 0.6.9's semantics, which is what the
    /// LeaveRoom handler already assumes — it broadcasts no *Stopped at all.
    fn inherit_stream_claim(&mut self, user_id: UserId) -> bool {
        let Some(surviving) = self.member_conns.get(&user_id) else {
            return false;
        };
        if surviving.is_empty() {
            return false;
        }
        let claims = self.streamer_conns.entry(user_id).or_default();
        claims.extend(surviving.iter().copied());
        if !self.streamers.contains(&user_id) {
            self.streamers.push(user_id);
        }
        true
    }

    /// Connection ids of `user_id` currently joined to this room.
    pub fn conns_of(&self, user_id: UserId) -> Option<&HashSet<u64>> {
        self.member_conns.get(&user_id)
    }

    pub fn remove_member(&mut self, user_id: UserId) {
        let was_member = self.members.contains(&user_id);
        self.member_conns.remove(&user_id);
        self.streamer_conns.remove(&user_id);
        self.share_conns.remove(&user_id);
        self.camera_conns.remove(&user_id);
        self.members.retain(|&id| id != user_id);
        self.streamers.retain(|&id| id != user_id);
        self.screen_sharers.retain(|&id| id != user_id);
        self.camera_users.retain(|&id| id != user_id);
        self.presence_log.close_at(user_id, now_unix_ms());
        self.speak_denied.remove(&user_id);
        self.receive_denied.remove(&user_id);
        self.text_denied.remove(&user_id);
        if was_member && self.id.starts_with("voice_") && !self.game_departures.contains(&user_id) {
            self.game_departures.push(user_id);
        }
    }

    /// Invariant every Room test asserts: a user is in `members` iff the presence
    /// log has an open span for them.
    #[cfg(test)]
    pub fn assert_log_matches_members(&self) {
        let open = self.presence_log.open_users();
        let members: HashSet<UserId> = self.members.iter().copied().collect();
        assert_eq!(open, members, "presence log open spans must equal room members");
    }

    /// Invariant: nobody outside `members` carries a speak deny.
    #[cfg(test)]
    pub fn assert_speak_denied_within_members(&self) {
        for id in &self.speak_denied {
            assert!(self.members.contains(id), "user {id} carries a speak deny but is not a member");
        }
    }
}

/// A room a disconnecting connection's user FULLY left (no other of their
/// connections remained joined), plus the media state they held there at that
/// moment. The caller broadcasts the matching *Stopped events: an unclean
/// disconnect (crash, reload, network drop) never sent StopStream /
/// ScreenShareStop / CameraStop, so without these flags every remaining
/// participant kept a stale RTCPeerConnection and ghost roster/tile entries
/// for the departed user.
#[derive(Debug, Clone)]
pub struct VacatedRoom {
    pub room_id: RoomId,
    pub was_streamer: bool,
    pub was_screen_sharer: bool,
    pub was_camera_user: bool,
    /// True when the user left the room ENTIRELY (no other connection of
    /// theirs remained). False means only this connection's media was
    /// released — the user is still present via another connection, so the
    /// caller must NOT announce UserLeft for them.
    pub fully_left: bool,
}

/// Global application state shared across all handlers
/// How long a completed SRP login counts as "the password was just proved".
///
/// Long enough that the login-time key-custody writes (`/keys/rewrap-pw`,
/// `/keys/migrate-v3`, which run immediately after login on a slow device doing
/// Argon2id) comfortably land inside it; short enough that a token stolen later
/// is not sitting inside a live window. The change-password flow re-proves
/// explicitly rather than relying on this, so the window does not need to be
/// generous for it.
pub const PASSWORD_PROOF_TTL: std::time::Duration = std::time::Duration::from_secs(300);

/// One entry of `AppState::voice_tombstones`: the voice room a session was
/// displaced from, why (`RoomLeft::reason`), by which kind of device, and when.
#[derive(Debug, Clone)]
pub struct VoiceTombstone {
    pub room_id: RoomId,
    pub reason: &'static str,
    pub by: Option<&'static str>,
    pub at: std::time::Instant,
}

/// How long a session displaced from a voice call by another device of the
/// account keeps refusing a REPLAYED JoinRoom of that call
/// (`AppState::voice_tombstones`). Long on purpose: the case it exists for is
/// a laptop that slept through its RoomLeft and wakes days later; a deliberate
/// click clears it at once.
pub const VOICE_TOMBSTONE_TTL: std::time::Duration = std::time::Duration::from_secs(7 * 24 * 3600);

/// How long a `voice_drops` entry is kept at most. Readers pass their own,
/// shorter window (the rejoin grace plus slack); this only bounds the map.
pub const VOICE_DROP_TTL: std::time::Duration = std::time::Duration::from_secs(600);

pub struct AppState {
    /// Database connection pool
    pub pool: PgPool,

    /// Active WebSocket sessions: UserId -> all live connections for that user.
    /// A user may legitimately hold several at once (desktop + phone, or a new
    /// socket overlapping a not-yet-reaped old one). The previous one-slot-per-
    /// user model overwrote the old session's tx on reconnect, leaving the old
    /// socket half-dead (receivable but unable to get Pongs) — with two devices
    /// online that degenerated into a perpetual mutual-kick reconnect loop.
    /// Invariant: the Vec is never empty while its map entry exists.
    pub sessions: DashMap<UserId, Vec<Session>>,

    /// Idle/away presence per visibly-online user (`crate::presence`).
    pub presence: crate::presence::PresenceRegistry,

    /// Active rooms: RoomId -> Room
    pub rooms: DashMap<RoomId, Room>,

    /// Outstanding device-token challenges. In memory, not the database: they
    /// live 120 seconds, are single-use, and a restart losing them costs one
    /// retry. A table would be a write per unauthenticated request.
    pub device_challenges: std::sync::Arc<crate::device_token::DeviceChallenges>,

    /// JWT secret for token validation
    pub jwt_secret: String,

    /// Email service (optional, requires SMTP configuration)
    pub email_service: Option<EmailService>,

    /// Pending E2EE recovery-reset challenges, keyed by lowercased username.
    /// In-memory + TTL; single-node (fine for this deployment).
    pub recovery_challenges: DashMap<String, RecoveryChallenge>,

    /// Live peer-to-peer file transfers, keyed by transfer id.
    ///
    /// The server never sees a byte of the file — this exists purely so the
    /// control and WebRTC signalling for a transfer can be authorized WITHOUT a
    /// database round trip per message. ICE negotiation emits candidates in
    /// bursts, and re-checking "may these two DM each other" on every candidate
    /// would put a query on a hot path. The DM check runs once, when the offer
    /// is made; everything afterwards is authorized against the pair recorded
    /// here, which is strictly narrower (it names the two specific users).
    pub file_transfers: DashMap<String, FileTransfer>,

    /// Live device-control sessions, keyed by session id. Same reasoning as
    /// `file_transfers`: the DB check runs ONCE at DeviceConnect, and every
    /// later message (SDP, ICE bursts, input events at up to 600/s) is
    /// authorized against the pinned connection pair recorded here — strictly
    /// narrower than the original check, and no query on a hot path.
    pub device_sessions: DashMap<String, DeviceSession>,

    /// Per-username consecutive failed-login tracking (M3). Backs an exponential
    /// response DELAY on the SRP login-finish step — NOT a hard lockout, so an
    /// attacker cannot deny a victim by spamming wrong passwords. In-memory,
    /// keyed by lowercased username; entries reset on success and age out.
    pub login_failures: DashMap<String, LoginFailureState>,

    /// When each user last PROVED their password to this server, by completing
    /// SRP (`login_step_2`). Not "when they logged in" — a JWT outlives the
    /// proof deliberately.
    ///
    /// Endpoints that rewrite credentials or key custody require a recent entry
    /// here, so a stolen bearer token alone cannot set a new SRP verifier or
    /// overwrite the wrapped seed. In-memory and single-node, which is the
    /// correct direction to fail: a restart (or a request landing on the other
    /// host) simply forces the client to re-prove, never the reverse.
    /// Keyed by user, valued by (the session start `sst` the proving login
    /// minted, when). A proof is honoured only by a token carrying THAT `sst`:
    /// a stolen token from an older session cannot ride on a fresh login's
    /// proof to rewrite credentials.
    pub password_proofs: DashMap<UserId, (i64, std::time::Instant)>,

    /// Per-real-IP count of in-flight /files downloads. Bounds one IP's
    /// concurrent (possibly slow-drip) streams so it can't saturate the uplink
    /// or exhaust fds. Self-cleaning: entries are removed when the count hits 0.
    pub file_streams: DashMap<IpAddr, usize>,

    /// Per-real-IP count of live WebSocket connections. Backs a per-IP ceiling on
    /// top of the per-user cap, so one host holding many accounts can't open an
    /// unbounded number of sockets. Self-cleaning at 0.
    pub ws_conns_by_ip: DashMap<IpAddr, usize>,
    /// In-flight `/upload` requests per IP (see [`IpSlotKind::Upload`]).
    pub upload_streams: DashMap<IpAddr, usize>,
    /// Each account's call as its device last reported it in its own
    /// `__VOICE_STATUS__` ping: (room, own mute choice, deafened). Only ever
    /// read into `OwnVoiceState` for the account's OWN devices, and only
    /// while the account is still in that room (ws::own_voice_frame), so a
    /// device pressing Move here starts the call muted if it was. Dropped
    /// when the account leaves voice (ws::send_own_voice_state).
    pub own_voice_status: DashMap<UserId, (String, bool, bool)>,
    /// Live `/events/tasks` streams per IP (see [`IpSlotKind::Events`]).
    pub event_streams: DashMap<IpAddr, usize>,
    /// Content-free task-change streams (src/task_events.rs). Its own
    /// registry, deliberately NOT the WebSocket session table.
    pub task_events: Arc<crate::task_events::TaskEventHub>,

    /// Live + reserved usage of LiveKit SFU rooms, keyed by room name
    /// ("sfu_<channel id>"). Fed by the /livekit/webhook event stream, by
    /// token-mint reservations, and - with LIVEKIT_API_URL set - by a resync from
    /// LiveKit's RoomService at startup and every few minutes
    /// (sfu::spawn_livekit_reconciler), which is
    /// what makes a session that outlived a restart known here at all. Backs
    /// node-global egress admission control and every SFU ejection.
    pub sfu_rooms: DashMap<String, crate::sfu::SfuRoomUsage>,
    /// Which LiveKit identities (`u<id>#<nonce>.<device tag>`, see sfu::device_tag) each SESSION (JWT `sid`)
    /// minted, keyed by (user, sid, LiveKit room). LiveKit identities are
    /// minted per token request, not per socket, so this is the only way to
    /// tell a PC's session in a call from the phone's when "Move here" must
    /// cut exactly the PC's (sfu::evict_session_identities). Bounded per key
    /// (newest kept), dropped on a confirmed removal, swept by age.
    pub sfu_minted: DashMap<(i64, String, String), Vec<crate::sfu::SfuMint>>,
    /// A voice call another device of the account ENDED or MOVED away from a
    /// session: (user, sid) -> (voice room, when). A JoinRoom flagged
    /// `replay` from that session for that room is refused, so a PC that
    /// slept through its RoomLeft does not rejoin with an open mic when its
    /// socket comes back. Cleared by a deliberate (non-replay) voice join from
    /// that session; expires after `VOICE_TOMBSTONE_TTL`.
    pub voice_tombstones: DashMap<(UserId, String), VoiceTombstone>,
    /// A voice room a session's connection was taken out of because its
    /// SOCKET died (unregister_session), not by a Leave: (user, sid) ->
    /// (voice room, when). The account's other devices are told about such a
    /// drop only after the rejoin grace, so for that long the phone's banner
    /// still offers Leave / Move here for a call the dead socket no longer
    /// holds - which then finds nothing to displace and writes no tombstone,
    /// and the PC's replay on waking would undo it. Read by
    /// `tombstone_recent_voice_drops` (ws.rs). Bounded by `VOICE_DROP_TTL`.
    pub voice_drops: DashMap<(UserId, String), (RoomId, std::time::Instant)>,
    /// conn -> sid of a session the per-user cap EVICTED (register_session),
    /// handed to that conn's own `unregister_session`: the eviction removed
    /// its Session, so without this its teardown has no sid and records no
    /// `voice_drops` entry for a call the eviction ended. Consumed by that
    /// teardown; one entry per eviction, and evictions are bounded by the cap.
    /// The flag says whether that conn still counted its browser as present
    /// for Web Push (visible, not `push_away`): the same teardown needs it to
    /// tell whether this conn going is the moment its browser went away.
    pub evicted_sids: DashMap<u64, (String, bool)>,
    /// Events seen while a resync's snapshot is in flight (None otherwise);
    /// the merge must not undo them. Lock order: this, then `sfu_rooms`.
    pub sfu_resync_journal: std::sync::Mutex<Option<crate::sfu::SfuResyncJournal>>,
    /// True while the LiveKit reconciler loop (sfu::run_reconciler) is running,
    /// and so will pick up a session marked for another look. False when it was
    /// never started (no LIVEKIT_API_URL) and after it stopped (SFU_RESYNC_SECS=0
    /// after its first clean pass): a mark made then is never acted on, and a
    /// log line must not promise that it will be (sfu::grant_retry_note). A
    /// mutex, not an atomic: a check outside the resync marks a session AND
    /// reads this under it (sfu::owe), and the reconciler counts the marks AND
    /// decides to stop under it, so the two can never interleave - "will retry"
    /// and "not running" are each exactly what then happens.
    pub sfu_resync_running: std::sync::Mutex<bool>,
    /// One async lock per server id: see [`AppState::lock_server_perms`].
    pub server_perms_locks: DashMap<String, Arc<tokio::sync::Mutex<()>>>,
    /// The perms-change sweep's queue per server id: at most one sweep
    /// running and one pending (ws.rs `request_perms_sweep`). An entry exists
    /// exactly while that server's sweep runner is alive.
    pub perms_sweeps: DashMap<String, crate::ws::SweepQueue>,
    /// How many perms sweeps of each server have STARTED (bumped under the
    /// server's lock, before the sweep's snapshot). A voice JoinRoom reads it
    /// before its own recheck: a sweep that started meanwhile may have written
    /// the joiner's speak flag before the join's older answer did (ws.rs
    /// `store_join_speak`). One number per server that ever changed a
    /// permission, never removed.
    pub perms_sweep_epochs: DashMap<String, u64>,

    /// Wake-signal transport (FCM doorbell; see src/wake). `NullWake` when
    /// unconfigured. The signal carries a constant — never data.
    pub wake: std::sync::Arc<dyn crate::wake::WakeTransport>,
    /// Per-user wake rate limit: one doorbell per burst, not one per message.
    pub wake_recent: DashMap<UserId, Instant>,
    /// Web Push transport (the web app's doorbell; src/wake/webpush.rs).
    /// `NullWebPush` when no VAPID key is configured. Same contract as `wake`:
    /// the push carries a constant, never data.
    pub web_push: std::sync::Arc<dyn crate::wake::webpush::WebPushTransport>,
    /// Per user: the Web Push events waiting for that user's one ring task
    /// (wake/sender.rs `ring_web`). Present only while a task runs.
    pub web_push_queue: DashMap<UserId, crate::wake::sender::WebPushQueue>,
    /// Up to how many milliseconds a ring task waits before it rings, at
    /// random, so a channel's members are not all woken in one instant
    /// (docs/PRIVACY.md). Tests set it to 0.
    pub web_push_jitter_ms: AtomicU64,
    /// Users with at least one Web Push subscription: loaded at boot, kept by
    /// push_web_handlers. Everyone else costs the sender one lookup, and has
    /// nothing logged below.
    pub web_push_users: DashMap<UserId, ()>,
    /// Per watched user, the recent notification frames a woken browser may be
    /// told about (bounded, TTL'd). Separate from `undelivered`, which holds
    /// frames only while NOBODY is home: a browser is judged on its own, so it
    /// can be away while the desktop app is open.
    pub web_push_log: DashMap<UserId, std::collections::VecDeque<(u64, Instant, ServerMessage)>>,
    /// Orders `web_push_log`. Starts at the boot time in microseconds, so it
    /// keeps rising across restarts.
    pub web_push_seq: AtomicU64,
    /// Per subscription: the newest logged frame its worker has been told of.
    pub web_push_cursor: DashMap<i64, (u64, Instant)>,
    /// Per session id: `web_push_seq` when its browser last went away (its
    /// last present connection closed, or its page said it cannot notify;
    /// see `sid_is_present`). What came before it, that browser saw while
    /// it was open.
    pub web_push_away: DashMap<String, (u64, Instant)>,
    /// Per (user, channel): until when that user may finish a save of the channel's overwrites
    /// that hid the channel from them partway (channel_handlers::require_manage_overwrites).
    /// In memory, pruned.
    pub overwrite_saves: DashMap<(UserId, i64), Instant>,
    /// Notification frames that found no live session, awaiting the delivery
    /// socket the wake signal summons. Bounded + TTL'd; see enqueue/drain.
    pub undelivered: DashMap<UserId, std::collections::VecDeque<(Instant, ServerMessage)>>,

    /// Last sampled REAL SFU node egress in kbps, from LiveKit's Prometheus
    /// endpoint (see sfu::spawn_egress_sampler). 0 until the first sample.
    pub sfu_measured_egress_kbps: AtomicU64,
    /// Unix seconds of the last successful egress sample. Admission treats a
    /// sample older than sfu::MEASURED_STALE_SECS as "no measurement" and falls
    /// back to the worst-case projection alone.
    pub sfu_measured_at: AtomicU64,

    /// Presence logs of voice rooms that emptied and were dropped, kept until
    /// they expire so a clipper alone in a channel whose socket blipped does not
    /// lose the record of who was there before. Restored by `join_room` when the
    /// room is re-created; pruned by the clip sweeper.
    pub orphan_presence_logs: DashMap<RoomId, PresenceLog>,

    /// Live clip-approval proposals (docs/CLIPS.md), keyed by clip id.
    /// DELIBERATELY NOT PERSISTED: a pending-clip table would be a durable
    /// record of who was in which voice call at what time — the exact metadata
    /// this product does not keep. A restart drops every live proposal, which is
    /// the correct direction to fail: the clipper is told, and nothing was ever
    /// uploaded.
    pub clip_proposals: DashMap<String, ClipProposal>,
    /// Per-proposer proposal rate window (server-side twin of remoteControl.ts's
    /// denial ladder — enforced here because a modified client will not).
    pub clip_rate: DashMap<UserId, ClipRateState>,
    /// (proposer, voice_channel_id) → growing cooldown after a decline.
    pub clip_denials: DashMap<(UserId, i64), ClipDenial>,

    /// Card tables in voice calls (src/games.rs, docs/GAMES.md). In memory
    /// only: a restart ends every table.
    pub games: crate::games::Games,

    /// Monotonic source of unique per-connection ids (see Session::conn_id).
    next_conn_id: AtomicU64,
}

/// One approver's answer on a proposal.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClipVote {
    Pending,
    Approved,
    Declined,
}

/// One live clip-approval proposal. See clip_handlers.rs for the protocol.
#[derive(Debug, Clone)]
pub struct ClipProposal {
    pub clip_id: String,
    pub proposer: UserId,
    pub proposer_username: String,
    pub server_id: String,
    pub voice_channel_id: i64,
    pub voice_channel_name: String,
    pub target_channel_id: i64,
    pub target_channel_name: String,
    /// Server-clock window the clip covers (padded by PresenceLog::PAD_MS at
    /// the start — that is what the presence log was queried with). The start
    /// is kept for diagnostics only: the approver set was computed from it at
    /// proposal time and is never recomputed.
    #[allow(dead_code)]
    pub window_start_ms: i64,
    pub window_end_ms: i64,
    /// The clip's REAL length as the clipper stated it — what the approver
    /// prompt shows ("The clip is 1 min 4 s"), never the padded window.
    pub duration_ms: i64,
    /// Everyone whose approval is required, computed SERVER-SIDE (union of the
    /// presence log and the client's declared list, minus the proposer), with
    /// per-user flags for the prompt copy.
    pub votes: Vec<ClipVoter>,
    /// The clipper was provably alone for the whole window (log attested).
    pub solo: bool,
    /// Diagnostics only (the sweeper keys on `expires`).
    #[allow(dead_code)]
    pub created: Instant,
    pub expires: Instant,
    /// Set the moment the last Pending becomes Approved. The message-send path
    /// requires this AND consumes the whole entry, so one approval posts exactly
    /// one message.
    pub approved_at: Option<Instant>,
}

#[derive(Debug, Clone)]
pub struct ClipVoter {
    pub user_id: UserId,
    pub username: String,
    pub vote: ClipVote,
    /// They had their camera / a screen share on at some point in the window
    /// (their picture may be in the footage, not just their voice).
    pub had_camera: bool,
    pub had_share: bool,
    /// The server's own presence log placed them in the window. False means
    /// the clipper's client declared them and the union added them — shown to
    /// the proposer (and to the approver themselves) as provenance, never
    /// used to drop anyone: the disconnect path never evicts a publisher from
    /// the SFU, so a closed span is not proof that their voice is absent.
    pub in_window: bool,
}

impl ClipProposal {
    pub fn approved_count(&self) -> usize {
        self.votes.iter().filter(|v| v.vote == ClipVote::Approved).count()
    }
    pub fn is_voter(&self, user_id: UserId) -> bool {
        self.votes.iter().any(|v| v.user_id == user_id)
    }
    pub fn all_approved(&self) -> bool {
        self.votes.iter().all(|v| v.vote == ClipVote::Approved)
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ClipRateState {
    pub window_start: Instant,
    pub count: u32,
}

#[derive(Debug, Clone, Copy)]
pub struct ClipDenial {
    pub count: u32,
    pub until: Instant,
    pub last: Instant,
}

/// Which per-IP counter an [`IpSlotGuard`] decrements on drop.
#[derive(Clone, Copy)]
pub enum IpSlotKind {
    /// `/files` download streams.
    File,
    /// Live WebSocket connections.
    Ws,
    /// In-flight `/upload` requests. Each one buffers its whole file field in
    /// RAM (up to the route's 28 MiB body limit) before anything is written, so
    /// without a ceiling a single authenticated client can hold an unbounded
    /// multiple of that resident simply by opening concurrent uploads.
    Upload,
    /// Live `/events/tasks` streams (long-lived, one fd each).
    Events,
}

/// RAII slot in a per-IP counter. Held for the lifetime of the resource it
/// bounds (a download stream / a WS connection); its Drop decrements the count
/// and prunes the map entry at zero, so no background GC is needed.
pub struct IpSlotGuard {
    state: Arc<AppState>,
    ip: IpAddr,
    kind: IpSlotKind,
}

impl Drop for IpSlotGuard {
    fn drop(&mut self) {
        let map = match self.kind {
            IpSlotKind::File => &self.state.file_streams,
            IpSlotKind::Ws => &self.state.ws_conns_by_ip,
            IpSlotKind::Upload => &self.state.upload_streams,
            IpSlotKind::Events => &self.state.event_streams,
        };
        // Decrement under the shard lock, then prune at zero in a separate call
        // (holding the get_mut ref across remove_if would deadlock the shard).
        {
            if let Some(mut n) = map.get_mut(&self.ip) {
                *n = n.saturating_sub(1);
            }
        }
        map.remove_if(&self.ip, |_, &n| n == 0);
    }
}

/// The real client IP behind the reverse proxy.
///
/// Whether the operator has vouched for `CF-Connecting-IP`.
///
/// This header is only trustworthy on a deployment genuinely fronted by
/// Cloudflare WITH the origin firewalled to Cloudflare's ranges
/// (deploy/cloudflare/origin-firewall.sh). Anywhere else the client simply sends
/// it, and NEITHER shipped reverse-proxy config strips it — they sanitise
/// `X-Forwarded-For` and leave this one alone. Believing it unconditionally let
/// any caller mint a fresh rate-limit bucket per request by varying one header,
/// which nullified the auth and API limiters on the deployments deploy/README.md
/// actually documents. So it is OPT-IN, and off by default.
fn trust_cf_connecting_ip() -> bool {
    static TRUST: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *TRUST.get_or_init(|| {
        std::env::var("TRUST_CF_CONNECTING_IP")
            .map(|v| v.trim().eq_ignore_ascii_case("true"))
            .unwrap_or(false)
    })
}

/// Whether the TCP peer is a reverse proxy whose forwarding headers we may
/// believe.
///
/// Loopback and private/link-local peers are the documented topology: Caddy or
/// nginx on the same host (or LAN) proxying to 127.0.0.1:3000, and BOTH shipped
/// configs OVERWRITE `X-Forwarded-For` with the real TCP peer, so the value is
/// the proxy's assertion rather than the client's. A PUBLIC peer means the
/// socket is directly exposed (BIND_ADDR=0.0.0.0 with no proxy) — there the peer
/// IS the client, and anything it forwards is its own unverifiable claim.
fn peer_is_trusted_proxy(ip: IpAddr) -> bool {
    fn v4_trusted(v4: std::net::Ipv4Addr) -> bool {
        v4.is_loopback() || v4.is_private() || v4.is_link_local()
    }
    match ip {
        IpAddr::V4(v4) => v4_trusted(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return v4_trusted(v4);
            }
            let o = v6.octets();
            // ::1, unique-local fc00::/7, link-local fe80::/10
            v6.is_loopback() || (o[0] & 0xfe) == 0xfc || (o[0] == 0xfe && (o[1] & 0xc0) == 0x80)
        }
    }
}

fn header_ip(headers: &HeaderMap, name: &str) -> Option<IpAddr> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<IpAddr>().ok())
}

/// The caller's real IP, for rate limiting and per-IP ceilings.
///
/// A forwarded header is believed only when something actually vouches for it:
/// `CF-Connecting-IP` when the operator opted in, `X-Forwarded-For`/`X-Real-IP`
/// when the TCP peer is a local/LAN reverse proxy. Otherwise the peer address —
/// the one value a client cannot choose — wins.
///
/// This is the SINGLE policy: the rate limiter's key extractor
/// (middleware/rate_limit.rs) calls straight into it, rather than keeping a
/// parallel copy of the precedence that could drift.
pub fn real_client_ip(headers: &HeaderMap, peer: SocketAddr) -> IpAddr {
    client_ip_with_policy(headers, peer, trust_cf_connecting_ip())
}

/// The policy itself, with the one environment-derived input passed in so it can
/// be tested both ways in the same process (the env read is cached in a
/// `OnceLock`, so a test that set the variable could not un-set it).
fn client_ip_with_policy(headers: &HeaderMap, peer: SocketAddr, trust_cf: bool) -> IpAddr {
    if trust_cf {
        if let Some(ip) = header_ip(headers, "cf-connecting-ip") {
            return ip;
        }
    }
    if peer_is_trusted_proxy(peer.ip()) {
        // X-Real-IP is a FALLBACK for proxies that never set X-Forwarded-For
        // (nginx sets both; the Caddy configs set XFF and strip X-Real-IP).
        // It must only be consulted when XFF is ABSENT: when the proxy DID
        // set XFF but the value has no parseable entry, falling through to a
        // second header would hand the decision to whichever value the proxy
        // did NOT sanitise — X-Real-IP passes through Caddy verbatim unless
        // stripped. Degrading to the peer (one shared bucket behind this
        // proxy) is the fail-safe direction; a per-request client-chosen
        // bucket is the fail-open one.
        if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
            return xff
                .split(',')
                .filter_map(|s| s.trim().parse::<IpAddr>().ok())
                .next()
                .unwrap_or_else(|| peer.ip());
        }
        if let Some(rip) = header_ip(headers, "x-real-ip") {
            return rip;
        }
    }
    peer.ip()
}

/// Ceiling on how many distinct usernames the login-backoff map will track.
///
/// Entries are keyed by a string an unauthenticated caller chooses, so the map
/// needs a bound or it is an unbounded allocation primitive. 8192 is far above
/// any real deployment's active-failure set and far below anything that matters
/// for memory.
pub const MAX_TRACKED_LOGIN_FAILURES: usize = 8192;

/// Consecutive failed-login accounting for one username (M3).
#[derive(Clone, Copy)]
pub struct LoginFailureState {
    /// Consecutive failures since the last success.
    pub count: u32,
    /// When the most recent failure was recorded (for aging out).
    pub last: Instant,
}

/// A held per-server permissions lock ([`AppState::lock_server_perms`]).
/// Released when dropped - also when the future holding it is cancelled.
pub struct ServerPermsGuard<'a> {
    locks: &'a DashMap<String, Arc<tokio::sync::Mutex<()>>>,
    server_id: String,
    guard: Option<tokio::sync::OwnedMutexGuard<()>>,
}

impl Drop for ServerPermsGuard<'_> {
    fn drop(&mut self) {
        // Release first: the owned guard holds a clone of the entry's Arc.
        drop(self.guard.take());
        // Then forget the entry if nobody else holds or waits on it: a count of
        // 1 is the map's own. Every clone is taken under this shard's lock
        // (`lock_server_perms` goes through `entry`), which remove_if holds
        // while it asks, so a waiter cannot appear between the count and the
        // removal - and one that arrives after it simply creates a fresh lock
        // nobody else holds.
        self.locks.remove_if(&self.server_id, |_, m| Arc::strong_count(m) == 1);
    }
}

impl AppState {
    /// The wake transport is explicit rather than defaulted so a caller cannot
    /// forget it and silently get a deployment where the doorbell never rings —
    /// the documented failure class. Tests pass `NullWake`.
    pub fn new(
        pool: PgPool,
        jwt_secret: String,
        email_service: Option<EmailService>,
        wake: std::sync::Arc<dyn crate::wake::WakeTransport>,
    ) -> Arc<Self> {
        Self::new_with_web_push(
            pool,
            jwt_secret,
            email_service,
            wake,
            std::sync::Arc::new(crate::wake::webpush::NullWebPush),
        )
    }

    /// `new` plus the Web Push transport. main.rs builds the state through
    /// this one, so a configured VAPID key cannot be dropped on the floor;
    /// the test suites, which mostly have no use for Web Push, keep `new`.
    pub fn new_with_web_push(
        pool: PgPool,
        jwt_secret: String,
        email_service: Option<EmailService>,
        wake: std::sync::Arc<dyn crate::wake::WakeTransport>,
        web_push: std::sync::Arc<dyn crate::wake::webpush::WebPushTransport>,
    ) -> Arc<Self> {
        // Cyclic: the games layer's timers reach the state through a weak
        // reference to it (they must not keep it alive, and a table's timers
        // hold only a weak reference to the table).
        Arc::new_cyclic(|this| Self {
            games: crate::games::Games::new(this.clone()),
            pool,
            wake,
            wake_recent: DashMap::new(),
            web_push,
            web_push_queue: DashMap::new(),
            web_push_jitter_ms: AtomicU64::new(3000),
            web_push_users: DashMap::new(),
            web_push_log: DashMap::new(),
            web_push_seq: AtomicU64::new(
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_micros() as u64)
                    .unwrap_or(0),
            ),
            web_push_cursor: DashMap::new(),
            web_push_away: DashMap::new(),
            overwrite_saves: DashMap::new(),
            undelivered: DashMap::new(),
            orphan_presence_logs: DashMap::new(),
            clip_proposals: DashMap::new(),
            clip_rate: DashMap::new(),
            clip_denials: DashMap::new(),
            sessions: DashMap::new(),
            presence: crate::presence::PresenceRegistry::new(crate::presence::Thresholds::from_env()),
            rooms: DashMap::new(),
            jwt_secret,
            device_challenges: std::sync::Arc::new(
                crate::device_token::DeviceChallenges::new(),
            ),
            email_service,
            recovery_challenges: DashMap::new(),
            file_transfers: DashMap::new(),
            device_sessions: DashMap::new(),
            login_failures: DashMap::new(),
            password_proofs: DashMap::new(),
            file_streams: DashMap::new(),
            ws_conns_by_ip: DashMap::new(),
            upload_streams: DashMap::new(),
            own_voice_status: DashMap::new(),
            event_streams: DashMap::new(),
            task_events: crate::task_events::TaskEventHub::new(),
            sfu_rooms: DashMap::new(),
            sfu_minted: DashMap::new(),
            voice_tombstones: DashMap::new(),
            voice_drops: DashMap::new(),
            evicted_sids: DashMap::new(),
            sfu_resync_journal: std::sync::Mutex::new(None),
            sfu_resync_running: std::sync::Mutex::new(false),
            server_perms_locks: DashMap::new(),
            perms_sweeps: DashMap::new(),
            perms_sweep_epochs: DashMap::new(),
            sfu_measured_egress_kbps: AtomicU64::new(0),
            sfu_measured_at: AtomicU64::new(0),
            next_conn_id: AtomicU64::new(1),
        })
    }

    /// Serialize everything that RESOLVES members' channel permissions in
    /// `server_id` and then ACTS on the answer - at LiveKit (a publish grant)
    /// or in a voice room (the speak flag): the perms-change sweep (ws.rs
    /// `evict_sweep`, held for its whole run), the `participant_joined` check
    /// and the resync's join check (sfu.rs, held from resolve to grant).
    ///
    /// Why: each of those reads the permissions, awaits, and then writes what
    /// it read. Two of them interleaving - an earlier sweep still working
    /// through members while a later change's sweep resolves and applies the
    /// newer answer - let the EARLIER, now stale answer land last: the database
    /// denies SPEAK, LiveKit lets the microphone through, and nothing ever looks
    /// again. Held across the whole resolve-then-act, a later resolver starts
    /// only after an earlier one finished, so the last word is always the
    /// newest answer. tokio's Mutex is FIFO, so sweeps run in the order their
    /// changes asked for them.
    ///
    /// Never take it while already holding it for the same server (it is not
    /// re-entrant). The sweep's delayed retry is a task of its own and takes
    /// the lock when it runs, never while the sweep that spawned it holds it.
    /// The entry is dropped once nobody holds or waits on it (see
    /// [`ServerPermsGuard`]'s Drop), so the map holds only servers in use.
    pub async fn lock_server_perms(&self, server_id: &str) -> ServerPermsGuard<'_> {
        // The clone is taken under the shard lock (entry), and the map guard is
        // gone at the end of this statement - never held across the await.
        let lock = Arc::clone(&*self.server_perms_locks.entry(server_id.to_string()).or_default());
        let guard = lock.lock_owned().await;
        ServerPermsGuard {
            locks: &self.server_perms_locks,
            server_id: server_id.to_string(),
            guard: Some(guard),
        }
    }

    /// Response delay owed for `username` from prior consecutive failures (M3).
    /// Zero for the first few failures (so a legit typo isn't punished), then
    /// exponential and capped. A streak older than the window counts as reset.
    /// This is a THROTTLE, not a lockout — the account never becomes unusable, so
    /// an attacker cannot deny a victim by spamming wrong passwords.
    pub fn login_backoff_delay(&self, username: &str) -> std::time::Duration {
        const FREE_ATTEMPTS: u32 = 3;
        const BASE_MS: u64 = 200;
        const MAX_MS: u64 = 4000;
        const WINDOW: std::time::Duration = std::time::Duration::from_secs(900);
        let key = username.to_lowercase();
        let count = match self.login_failures.get(&key) {
            Some(e) if e.last.elapsed() <= WINDOW => e.count,
            _ => 0,
        };
        if count <= FREE_ATTEMPTS {
            return std::time::Duration::ZERO;
        }
        let steps = (count - FREE_ATTEMPTS - 1).min(20); // clamp the shift
        let ms = BASE_MS.saturating_mul(1u64 << steps).min(MAX_MS);
        std::time::Duration::from_millis(ms)
    }

    /// Record a failed login for `username` (M3). A stale streak is aged out
    /// before incrementing.
    pub fn record_login_failure(&self, username: &str) {
        const WINDOW: std::time::Duration = std::time::Duration::from_secs(900);
        let key = username.to_lowercase();
        let now = Instant::now();
        // The key is caller-supplied on an UNAUTHENTICATED route, so without a
        // ceiling this map grows forever — one permanent entry per guessed name.
        //
        // When full, EVICT THE OLDEST rather than refusing the new key. Refusing
        // was fail-open on a counter an attacker controls the keys of: flood the
        // map with 8192 throwaway names and every subsequent name — including the
        // one being attacked — records no failure and accrues no backoff. Eviction
        // keeps the same memory bound while leaving every username throttleable,
        // and costs nothing extra: the stale sweep below already walks the map.
        if self.login_failures.len() >= MAX_TRACKED_LOGIN_FAILURES
            && !self.login_failures.contains_key(&key)
        {
            self.login_failures.retain(|_, v| v.last.elapsed() <= WINDOW);
            if self.login_failures.len() >= MAX_TRACKED_LOGIN_FAILURES {
                // Still full of live streaks: drop the least recently touched, so
                // the newcomer is tracked. `last` is monotonic per entry, so the
                // minimum is the oldest activity.
                let oldest = self
                    .login_failures
                    .iter()
                    .min_by_key(|e| e.value().last)
                    .map(|e| e.key().clone());
                if let Some(k) = oldest {
                    self.login_failures.remove(&k);
                }
            }
        }
        let mut e = self.login_failures.entry(key).or_insert(LoginFailureState {
            count: 0,
            last: now,
        });
        if e.last.elapsed() > WINDOW {
            e.count = 0;
        }
        e.count = e.count.saturating_add(1);
        e.last = now;
    }

    /// Record that `user_id` just proved their password via SRP.
    ///
    /// Called from `login_step_2` ONLY — the one place the server actually
    /// verifies knowledge of the password. Anything else recording a proof
    /// would defeat the point.
    pub fn record_password_proof(&self, user_id: UserId, session_start: i64) {
        self.password_proofs
            .insert(user_id, (session_start, std::time::Instant::now()));
    }

    /// Has `user_id` proved their password within [`PASSWORD_PROOF_TTL`]?
    ///
    /// Fails CLOSED: no entry (server restarted, proof expired, request landed
    /// on another host) means "not proven", and the client re-proves.
    pub fn password_recently_proven(&self, user_id: UserId, session_start: i64) -> bool {
        self.password_proofs
            .get(&user_id)
            .is_some_and(|e| e.0 == session_start && e.1.elapsed() < PASSWORD_PROOF_TTL)
    }

    /// Drop a user's password proof — used after a credential rewrite so one
    /// proof cannot authorise a second, unrelated rewrite later in the window.
    pub fn clear_password_proof(&self, user_id: UserId) {
        self.password_proofs.remove(&user_id);
    }

    /// Clear the failure streak for `username` after a successful login (M3).
    pub fn clear_login_failures(&self, username: &str) {
        self.login_failures.remove(&username.to_lowercase());
    }

    /// Try to take a per-IP slot in the given counter. Returns a guard (which
    /// releases the slot on drop) if the IP is under `cap`, else None. The
    /// check-and-increment is atomic under the DashMap shard lock, so it cannot
    /// overshoot the cap within a shard.
    pub fn try_acquire_ip_slot(
        self: &Arc<Self>,
        ip: IpAddr,
        kind: IpSlotKind,
        cap: usize,
    ) -> Option<IpSlotGuard> {
        {
            let map = match kind {
                IpSlotKind::File => &self.file_streams,
                IpSlotKind::Ws => &self.ws_conns_by_ip,
                IpSlotKind::Upload => &self.upload_streams,
                IpSlotKind::Events => &self.event_streams,
            };
            let mut entry = map.entry(ip).or_insert(0);
            if *entry >= cap {
                return None;
            }
            *entry += 1;
        }
        Some(IpSlotGuard {
            state: Arc::clone(self),
            ip,
            kind,
        })
    }

    /// Register a new WebSocket session. Returns the unique connection id the
    /// caller must pass back to `unregister_session` on disconnect, whether
    /// this is the user's FIRST live connection (the caller broadcasts the
    /// user-online presence only in that case — a second device coming online
    /// must not re-announce an already-online user), and the hangup handle the
    /// receive loop must select on so `disconnect_user` can drop this socket.
    ///
    /// Tests only: the real connect path (ws.rs) registers through
    /// [`Self::register_session_classified`], which pushes the session
    /// already classified for idle/away presence.
    #[cfg(test)]
    pub fn register_session(
        &self,
        user_id: UserId,
        username: String,
        tx: mpsc::Sender<ServerMessage>,
        delivery: bool,
        claimed_device_id: Option<String>,
        sid: String,
    ) -> (u64, bool, Arc<Notify>) {
        // A delivery socket never counts toward idle/away; anything else
        // registered this way is an old UI client, i.e. active.
        let activity = if delivery {
            crate::presence::SessionActivity::Uncounted
        } else {
            crate::presence::SessionActivity::Legacy
        };
        self.register_session_classified(user_id, username, tx, delivery, claimed_device_id, sid, (activity, false))
    }

    /// [`Self::register_session`], with how the connection takes part in
    /// idle/away presence (`crate::presence::classify`) decided by the
    /// caller BEFORE it is visible: the Session is pushed already classified,
    /// under the same shard lock, so a sweep on another worker thread can
    /// never see it in between as something it is not (a waker read as an
    /// old, always-active client flashed its away owner online).
    #[allow(clippy::too_many_arguments)]
    pub fn register_session_classified(
        &self,
        user_id: UserId,
        username: String,
        tx: mpsc::Sender<ServerMessage>,
        delivery: bool,
        claimed_device_id: Option<String>,
        sid: String,
        presence: (crate::presence::SessionActivity, bool),
    ) -> (u64, bool, Arc<Notify>) {
        let conn_id = self.next_conn_id.fetch_add(1, Ordering::Relaxed);
        let kill = Arc::new(Notify::new());

        // Bound concurrent connections per user: each is a task + channel + fd,
        // and every presence/broadcast fans out to all of them. Without a cap a
        // single reused token could open thousands of sockets and exhaust the
        // process.
        const MAX_SESSIONS_PER_USER: usize = 10;
        // Delivery sockets get their own, tighter bound INSIDE the total. A
        // full exemption would remove the DoS property the total cap exists
        // for; without any sub-bound, delivery churn alone can crowd out every
        // visible client (this is what happened: a phone's wake-driven
        // reconnects evicted the desktop that was hosting a remote-control
        // session). One install needs exactly one, so 4 is already generous.
        const MAX_DELIVERY_SESSIONS_PER_USER: usize = 4;

        // LOCK ORDER: device_sessions BEFORE sessions. That is the order the
        // reaper takes them (ws.rs calls conn_is_live, which reads `sessions`,
        // from inside a `device_sessions.retain`), and victim selection below
        // needs to know which of this user's conns are party to a live device
        // session. Scanning device_sessions while holding the `sessions` shard
        // would invert the order against the reaper and can deadlock — so the
        // set is collected FIRST, and only when this registration could
        // actually evict something (the scan is pointless otherwise).
        //
        // The probe is racy by construction: another registration can land
        // between it and the entry below. That is benign — the loser gets an
        // empty protected set for one eviction, i.e. the old behaviour — and
        // it is the only way to keep the lock order without scanning
        // device_sessions on every single connect.
        let near_cap = self
            .sessions
            .get(&user_id)
            .is_some_and(|v| v.len() + 1 >= MAX_SESSIONS_PER_USER);
        let protected: Vec<u64> = if near_cap {
            self.device_sessions
                .iter()
                .flat_map(|s| {
                    // A session can be cross-user (a device share), so take
                    // only the end that actually belongs to THIS user.
                    let mut conns = Vec::new();
                    if s.controller_user == user_id {
                        conns.push(s.controller_conn);
                    }
                    if s.host_user == user_id {
                        conns.push(s.host_conn);
                    }
                    conns
                })
                .collect()
        } else {
            Vec::new()
        };

        let mut entry = self.sessions.entry(user_id).or_default();
        // "First" for PRESENCE purposes means first VISIBLE connection: a
        // delivery socket is a phone in a pocket, and it must neither announce
        // the user online nor count as already-online when a real client
        // connects later (which would suppress that client's own announce).
        let is_first = !delivery && entry.iter().all(|s| s.delivery);

        // Every eviction below hangs its socket up with `kill.notify_one()`,
        // not just by dropping the Session: dropping only drops its tx, and
        // the receive loop keeps running (the split sink and stream are
        // independent halves), so the socket would linger registered.

        // One install, one delivery socket. `reconnectNow` drops and redials
        // UNCONDITIONALLY on every wake (deliberately — a wake means the
        // server saw no session, and a Doze-frozen socket never learns it is
        // dead because postDelayed runs on uptime, which stands still in deep
        // sleep). The corpse it leaves behind is only collected by the 75s
        // idle reaper, so without this the same phone stacks several sessions
        // between wakes. Collect the predecessor the moment its replacement
        // arrives: strictly better than any timeout, and it cannot reap a
        // healthy socket on a bad network.
        //
        // No new trust is granted by keying on the CLAIMED device id: the WS
        // upgrade has already fail-closed-verified that the claim names a
        // live, unrevoked device row owned by this user (ws.rs), and the only
        // power taken here is hanging up your own device's other socket —
        // which "sign out this device" already permits.
        if delivery {
            if let Some(dev) = claimed_device_id.as_deref() {
                let mut i = 0;
                while i < entry.len() {
                    if entry[i].delivery
                        && entry[i].claimed_device_id.as_deref() == Some(dev)
                    {
                        let stale = entry.remove(i);
                        tracing::info!(
                            "delivery socket superseded for user {}: device {} \
                             reconnected (dropping conn {})",
                            user_id,
                            dev,
                            stale.conn_id
                        );
                        stale.kill.notify_one();
                    } else {
                        i += 1;
                    }
                }
            }
            // An UNCLAIMED delivery socket (fresh install, not yet enrolled;
            // or an older client) is deliberately never deduped — it has
            // asserted no identity to dedupe on, and keying on "any delivery
            // session" would hang up a legitimate second device. The sub-cap
            // is what bounds those.
            if entry.iter().filter(|s| s.delivery).count() >= MAX_DELIVERY_SESSIONS_PER_USER
            {
                if let Some(idx) = entry.iter().position(|s| s.delivery) {
                    let evicted = entry.remove(idx);
                    tracing::warn!(
                        "delivery session cap reached for user {}: evicting conn {} \
                         (delivery, oldest of {})",
                        user_id,
                        evicted.conn_id,
                        MAX_DELIVERY_SESSIONS_PER_USER
                    );
                    evicted.kill.notify_one();
                }
            }
        }

        if entry.len() >= MAX_SESSIONS_PER_USER {
            // Choose the victim rather than always taking the oldest. The
            // oldest connection is typically the desktop that has been signed
            // in all day — which is exactly the socket HOSTING a remote-control
            // session, and hanging it up mid-session cost a real user real
            // sessions. Preference order:
            //   1. the oldest delivery socket — a pocketed phone losing its
            //      socket costs one reconnect, and the doorbell exists to
            //      bring it straight back;
            //   2. else the oldest socket NOT party to a live device session;
            //   3. else the oldest, unchanged.
            // Never refuse the NEW connection: locking a user out of the
            // client they are actively using is worse than any eviction.
            let victim = entry
                .iter()
                .position(|s| s.delivery && !protected.contains(&s.conn_id))
                .or_else(|| {
                    entry
                        .iter()
                        .position(|s| !protected.contains(&s.conn_id))
                })
                .unwrap_or(0);
            let evicted = entry.remove(victim);
            // The evicted socket's own disconnect will find nothing left to
            // unregister, so keep its activity here, as unregister_session
            // would (lock order: sessions, then presence). A visible session
            // is always survived by another: the cap is 10, delivery at most 4.
            if !evicted.delivery {
                if let Some(since) = evicted.activity.departure(Instant::now()) {
                    self.presence.note_departure(user_id, since, Instant::now());
                }
            }
            // Likewise its sid, for the voice drop its teardown records
            // (rooms are reaped there, outside this shard lock).
            if !evicted.sid.is_empty() {
                let present = !evicted.delivery && !evicted.push_away;
                self.evicted_sids.insert(evicted.conn_id, (evicted.sid.clone(), present));
            }
            let was_in_device_session = protected.contains(&evicted.conn_id);
            // This eviction used to be completely silent, which is why it took
            // three audits to find. It hangs a socket up that nobody asked to
            // close, so it says so.
            tracing::warn!(
                "session cap reached for user {}: evicting conn {} \
                 (delivery={}, in_device_session={}, {} sessions held)",
                user_id,
                evicted.conn_id,
                evicted.delivery,
                was_in_device_session,
                MAX_SESSIONS_PER_USER
            );
            evicted.kill.notify_one();
        }
        // A new REPORTING socket is not evidence that a person came back: a
        // network blip reconnects the desktop while its old socket lingers,
        // and a waker or an open phone keeps the record (and the PC's tail)
        // alive. Until its own first report — about one round trip — it
        // carries what the user's other sessions say (presence::arrival).
        let (activity, presence_frames) = if delivery {
            (crate::presence::SessionActivity::Uncounted, false)
        } else {
            let (activity, frames) = presence;
            let activity = match activity {
                crate::presence::SessionActivity::Reporting(None) => crate::presence::arrival(
                    entry.iter().filter(|s| !s.delivery).map(|s| s.activity),
                    self.presence.tail(user_id),
                    Instant::now(),
                ),
                other => other,
            };
            (activity, frames)
        };
        entry.push(Session {
            username,
            tx,
            conn_id,
            kill: Arc::clone(&kill),
            sid,
            device_id: None,
            delivery,
            claimed_device_id,
            own_voice: false,
            client_kind: None,
            activity,
            presence_frames,
            games: false,
            push_away: false,
            push_reported: false,
            read_elsewhere: false,
        });
        if !delivery {
            // Under this shard lock: see PresenceRegistry::ensure.
            self.presence.ensure(user_id);
        }
        (conn_id, is_first, kill)
    }

    /// Record what this connection announced on its WebSocket URL (see
    /// `Session::own_voice` / `client_kind`). A separate call, like
    /// `attest_device`, so the 80-odd `register_session` call sites keep
    /// their signature; the connect path calls it before anything is sent.
    /// A delivery socket is never marked capable: it is not a screen.
    pub fn set_conn_caps(&self, user_id: UserId, conn_id: u64, own_voice: bool, kind: Option<&'static str>) {
        if let Some(mut sessions) = self.sessions.get_mut(&user_id) {
            if let Some(s) = sessions.iter_mut().find(|s| s.conn_id == conn_id) {
                s.own_voice = own_voice && !s.delivery;
                s.client_kind = kind;
            }
        }
    }

    /// Record whether this connection announced `games` (`?caps=`). Called
    /// on connect beside `set_conn_caps`, before anything is sent to it. A
    /// delivery socket is never marked: game frames must not wake a phone.
    pub fn set_conn_games(&self, user_id: UserId, conn_id: u64, games: bool) {
        if let Some(mut sessions) = self.sessions.get_mut(&user_id) {
            if let Some(s) = sessions.iter_mut().find(|s| s.conn_id == conn_id) {
                s.games = games && !s.delivery;
            }
        }
    }

    /// Record whether this connection announced `read_elsewhere` (`?caps=`).
    /// Called on connect beside `set_conn_games`, before anything is sent to
    /// it. A delivery socket is never marked.
    pub fn set_conn_read_elsewhere(&self, user_id: UserId, conn_id: u64, on: bool) {
        if let Some(mut sessions) = self.sessions.get_mut(&user_id) {
            if let Some(s) = sessions.iter_mut().find(|s| s.conn_id == conn_id) {
                s.read_elsewhere = on && !s.delivery;
            }
        }
    }

    /// Tell the account's OTHER connections that a conversation was read on
    /// one of its devices (`ServerMessage::ConversationRead`). Only to
    /// connections that announced `read_elsewhere` (an older client is never
    /// handed a frame it does not know), never a delivery socket, never the
    /// one that read: `ReadBy::Conn` when the read came over a socket,
    /// `ReadBy::Session` when it came over REST, which knows the session and
    /// not the socket (every connection of that session is left out, so
    /// another tab of the same browser is not told either). Never anybody
    /// else's connections: `user_id` is the reader. Returns how many it
    /// reached.
    pub fn send_read_elsewhere(&self, user_id: UserId, by: ReadBy<'_>, msg: ServerMessage) -> usize {
        let Some(sessions) = self.sessions.get(&user_id) else {
            return 0;
        };
        let mut reached = 0;
        for s in sessions.iter().filter(|s| s.read_elsewhere && !s.delivery) {
            let reader = match by {
                ReadBy::Conn(c) => s.conn_id == c,
                ReadBy::Session(sid) => s.sid == sid,
            };
            if reader {
                continue;
            }
            if s.tx.try_send(msg.clone()).is_ok() {
                reached += 1;
            }
        }
        reached
    }

    /// Whether `conn_id` may be sent Game* frames: live, visible, and it
    /// announced `games`. The games fan-out filters `Room.member_conns`
    /// through this; a connection that did not announce it never receives a
    /// frame it does not know.
    pub fn conn_plays_games(&self, user_id: UserId, conn_id: u64) -> bool {
        self.sessions
            .get(&user_id)
            .is_some_and(|sessions| sessions.iter().any(|s| s.conn_id == conn_id && s.games && !s.delivery))
    }

    /// Every live connection of `user_id` that may be sent games frames (see
    /// [`Self::conn_plays_games`]): the audience of the owner's games switch
    /// (`ServerMessage::GamesEnabled`), which is per member, not per call.
    pub fn games_conns_of(&self, user_id: UserId) -> Vec<u64> {
        self.sessions
            .get(&user_id)
            .map(|sessions| sessions.iter().filter(|s| s.games && !s.delivery).map(|s| s.conn_id).collect())
            .unwrap_or_default()
    }

    /// The device kind `conn_id` reported, if it is live and said one.
    pub fn conn_kind(&self, user_id: UserId, conn_id: u64) -> Option<&'static str> {
        self.sessions
            .get(&user_id)
            .and_then(|sessions| sessions.iter().find(|s| s.conn_id == conn_id).and_then(|s| s.client_kind))
    }

    /// The account's connections that may be sent `OwnVoiceState`: visible,
    /// and announced `own_voice`.
    pub fn own_voice_conns(&self, user_id: UserId) -> Vec<u64> {
        self.sessions
            .get(&user_id)
            .map(|sessions| sessions.iter().filter(|s| s.own_voice && !s.delivery).map(|s| s.conn_id).collect())
            .unwrap_or_default()
    }

    /// Every live connection of the account (delivery sockets included) -
    /// the per-connection form of `send_to_user`'s fan-out.
    pub fn conn_ids_of(&self, user_id: UserId) -> Vec<u64> {
        self.sessions
            .get(&user_id)
            .map(|sessions| sessions.iter().map(|s| s.conn_id).collect())
            .unwrap_or_default()
    }

    /// Another device of `user_id` ended or moved the call in `room_id` away
    /// from session `sid`: refuse that session's REPLAYED join of it (see
    /// `voice_tombstones`). Expired entries are swept here, so the map stays
    /// bounded by the sessions displaced within the TTL.
    pub fn tombstone_voice(&self, user_id: UserId, sid: &str, room_id: &str, reason: &'static str, by: Option<&'static str>) {
        if sid.is_empty() {
            return;
        }
        let now = std::time::Instant::now();
        self.voice_tombstones.retain(|_, t| now.duration_since(t.at) < VOICE_TOMBSTONE_TTL);
        self.voice_tombstones.insert(
            (user_id, sid.to_string()),
            VoiceTombstone { room_id: room_id.to_string(), reason, by, at: now },
        );
    }

    /// The tombstone a REPLAYED join of `room_id` by session `sid` runs into,
    /// if it must be refused.
    pub fn voice_replay_tombstone(&self, user_id: UserId, sid: &str, room_id: &str) -> Option<VoiceTombstone> {
        if sid.is_empty() {
            return None;
        }
        self.voice_tombstones
            .get(&(user_id, sid.to_string()))
            .filter(|t| t.room_id == room_id && t.at.elapsed() < VOICE_TOMBSTONE_TTL)
            .map(|t| t.clone())
    }

    /// Session `sid`'s socket died while it was in voice room `room_id`
    /// (see `voice_drops`). Expired entries are swept here.
    pub fn note_voice_drop(&self, user_id: UserId, sid: &str, room_id: &str) {
        if sid.is_empty() {
            return;
        }
        let now = std::time::Instant::now();
        self.voice_drops.retain(|_, (_, at)| now.duration_since(*at) < VOICE_DROP_TTL);
        self.voice_drops.insert((user_id, sid.to_string()), (room_id.to_string(), now));
    }

    /// The account's sessions whose socket died in a voice room within
    /// `within`, with that room: (sid, room).
    pub fn recent_voice_drops(&self, user_id: UserId, within: std::time::Duration) -> Vec<(String, RoomId)> {
        self.voice_drops
            .iter()
            .filter(|e| e.key().0 == user_id && e.value().1.elapsed() < within.min(VOICE_DROP_TTL))
            .map(|e| (e.key().1.clone(), e.value().0.clone()))
            .collect()
    }

    /// A deliberate voice join from session `sid`: whatever it was displaced
    /// from before, the person is choosing voice on this device now.
    pub fn clear_voice_tombstone(&self, user_id: UserId, sid: &str) {
        if !sid.is_empty() {
            self.voice_tombstones.remove(&(user_id, sid.to_string()));
        }
    }

    /// The non-empty session id `conn_id` authenticated with, if any.
    pub fn session_sid(&self, user_id: UserId, conn_id: u64) -> Option<String> {
        self.sessions.get(&user_id).and_then(|sessions| {
            sessions.iter().find(|s| s.conn_id == conn_id).map(|s| s.sid.clone()).filter(|s| !s.is_empty())
        })
    }

    /// Hang up every live socket of `user_id` that authenticated with `sid` —
    /// the socket half of signing out ONE session. Returns how many.
    pub fn kill_sid_sessions(&self, user_id: UserId, sid: &str) -> usize {
        let Some(sessions) = self.sessions.get(&user_id) else { return 0 };
        let mut killed = 0;
        for s in sessions.iter().filter(|s| !sid.is_empty() && s.sid == sid) {
            s.kill.notify_one();
            killed += 1;
        }
        killed
    }

    /// Record that `conn_id` proved possession of `device_id`'s signing key.
    ///
    /// Deliberately a separate call rather than an extra `register_session`
    /// parameter: attestation genuinely happens AFTER registration (the
    /// challenge round-trips over the open socket), and threading an
    /// always-None argument through the existing signature would be a bigger
    /// diff that reads as though the id were known at connect time.
    pub fn attest_device(&self, user_id: UserId, conn_id: u64, device_id: String) {
        if let Some(mut sessions) = self.sessions.get_mut(&user_id) {
            if let Some(s) = sessions.iter_mut().find(|s| s.conn_id == conn_id) {
                s.device_id = Some(device_id);
            }
        }
    }

    /// Take back `attest_device` for ONE connection, if it is still attested
    /// as `device_id`. Returns whether it was.
    ///
    /// For an attestation `ws::complete_attestation` cannot stand behind: its
    /// device was revoked in the moment between the bind and `attest_device`,
    /// or the re-check that would show it was not could not be made. Hanging
    /// the socket up does not stop routing on its own: the socket leaves the
    /// map only when its loop next wakes, and until then `conn_of_device`
    /// would keep handing it that device's traffic. Taken back, it also sends
    /// no "offline" presence when it closes, which matches: no "online" was
    /// ever sent for it.
    pub fn withdraw_attestation(&self, user_id: UserId, conn_id: u64, device_id: &str) -> bool {
        let Some(mut sessions) = self.sessions.get_mut(&user_id) else { return false };
        match sessions.iter_mut().find(|s| s.conn_id == conn_id && s.device_id.as_deref() == Some(device_id)) {
            Some(s) => {
                s.device_id = None;
                true
            }
            None => false,
        }
    }

    /// The live connection attested as `device_id`, if any.
    ///
    /// A linear scan is correct here: a user holds at most MAX_SESSIONS_PER_USER
    /// (10) sessions, so an index would cost more to maintain than it saves.
    pub fn conn_of_device(&self, user_id: UserId, device_id: &str) -> Option<u64> {
        // The NEWEST: conn ids only grow, and when one device holds two
        // sockets the older is the one being replaced. A PC that dropped
        // without a close leaves its dead socket registered until the idle
        // timeout, and ringing that one left the caller to wait out its
        // connect deadline for "no answer".
        self.sessions.get(&user_id).and_then(|sessions| {
            sessions
                .iter()
                .filter(|s| s.device_id.as_deref() == Some(device_id))
                .map(|s| s.conn_id)
                .max()
        })
    }

    /// Which device, if any, this connection attested as.
    pub fn device_of_conn(&self, user_id: UserId, conn_id: u64) -> Option<String> {
        self.sessions.get(&user_id).and_then(|sessions| {
            sessions
                .iter()
                .find(|s| s.conn_id == conn_id)
                .and_then(|s| s.device_id.clone())
        })
    }

    /// `(sessions this user has, sessions targeting this host device)`.
    /// Counted in one pass so the two caps cannot disagree under concurrency.
    pub fn count_device_sessions(&self, user_id: UserId, host_device: &str) -> (usize, usize) {
        let mut mine = 0;
        let mut on_host = 0;
        for s in self.device_sessions.iter() {
            if s.controller_user == user_id || s.host_user == user_id {
                mine += 1;
            }
            if s.host_device == host_device {
                on_host += 1;
            }
        }
        (mine, on_host)
    }

    /// Mark a session alive and return the OTHER end's `(conn, user)`.
    ///
    /// `None` when the session does not exist or `conn_id` is not one of its
    /// two sockets — which is the entire authorization check for every message
    /// after DeviceConnect. There is deliberately no user-id fallback: a
    /// message can never be delivered to "some other device of that user".
    ///
    /// The user id rides along because sends are looked up BY user: under a
    /// cross-user share the opposite socket belongs to the other account, and
    /// a send keyed on the sender's own user id would silently vanish.
    pub fn touch_device_session(&self, session_id: &str, conn_id: u64) -> Option<(u64, UserId)> {
        let mut s = self.device_sessions.get_mut(session_id)?;
        let other = s.opposite_conn(conn_id)?;
        let other_user = s.opposite_user(conn_id)?;
        s.touched_at = Instant::now();
        s.reprieved_since = None;
        Some((other, other_user))
    }

    /// Is this exact socket still in the registry?
    ///
    /// This vouches for LESS than it looks like: a conn is here from
    /// register_session until unregister_session, and the disconnect cleanup
    /// that calls the latter is ordinary code after the receive loop — a
    /// PANICKED socket task skips it and its conn stays registered for the
    /// process lifetime. So this check catches sessions whose conns were
    /// properly closed or evicted (the common case: the phone's socket died
    /// and cleanup ran), and it is the reprieve's REPRIEVE_MAX bound, not
    /// this check, that stops a panic-ghost from being spared forever.
    pub fn conn_is_live(&self, user_id: UserId, conn_id: u64) -> bool {
        self.sessions
            .get(&user_id)
            .is_some_and(|v| v.iter().any(|s| s.conn_id == conn_id))
    }

    /// Every parked file offer this connection qualifies to receive, plus the
    /// notes the SENDER is owed about what happened — and the side effects of
    /// qualifying: a delivered offer stops being parked (delivered-once), its
    /// clock is touched, and a parked offer whose OFFERING socket has since
    /// died is removed WITH a cancellation to the sender (the file bytes live
    /// in that tab's JS; with the socket gone nothing can honour an accept,
    /// and silently dropping the record stranded the sender's card on
    /// "waiting" with no TTL notice ever coming — the record was gone).
    ///
    /// Called when a connection registers, and again when it attests a device
    /// id — a device-pinned offer cannot match before the id is known.
    /// Returns the messages rather than sending, so no map guard is ever held
    /// across a channel send.
    ///
    /// `sender_ok` is the delivery-time re-run of the gate that admitted the
    /// offer (`users_can_dm`, resolved by the caller — this function holds a
    /// map guard and cannot await). The offer-time check ran once, possibly
    /// minutes ago; a block placed since must stop the card, exactly as the
    /// undelivered-notification drain re-checks VIEW. A refused offer is left
    /// PARKED and untouched: no card, no "reached them" note, and the reaper
    /// later tells the sender it "never came online" — indistinguishable from
    /// a recipient who never connected, which is the point. Self-transfers
    /// skip the predicate (one account cannot block itself).
    pub fn deliver_parked_offers(
        &self,
        user_id: UserId,
        conn_id: u64,
        sender_ok: impl Fn(UserId) -> bool,
    ) -> ParkedDelivery {
        // The connecting session's attested device id, for device-pinned offers.
        let my_device: Option<String> = self.device_of_conn(user_id, conn_id);
        let mut delivery = ParkedDelivery { offers: Vec::new(), sender_notes: Vec::new() };
        let mut dead: Vec<(String, UserId, bool)> = Vec::new();
        for mut entry in self.file_transfers.iter_mut() {
            let id = entry.key().clone();
            let t = entry.value_mut();
            if t.to != user_id || t.parked_offer.is_none() {
                continue;
            }
            if !t.is_self_transfer() && !sender_ok(t.from) {
                continue;
            }
            // A self-transfer must never be offered back to the DEVICE that
            // sent it — the connect-a-channel-to-itself hazard. Conn identity
            // alone is not enough: on a reconnect the same physical device
            // returns with a NEW conn while its old socket can linger
            // registered for a while, so compare attested device ids too when
            // both sides have them.
            if t.is_self_transfer() {
                if t.from_conn == conn_id {
                    continue;
                }
                let from_device = self.device_of_conn(t.from, t.from_conn);
                if from_device.is_some() && from_device == my_device {
                    continue;
                }
            }
            if let Some(want) = t.parked_offer.as_ref().and_then(|p| p.target_device.as_deref()) {
                if my_device.as_deref() != Some(want) {
                    continue;
                }
            }
            if !self.conn_is_live(t.from, t.from_conn) {
                dead.push((id, t.from, t.hidden_target));
                continue;
            }
            let p = t.parked_offer.take().expect("checked is_some above");
            t.touched_at = Instant::now();
            // Tell the sender the wait is over — their card was explaining a
            // parked offer, and "delivered, waiting for them to accept" is a
            // different (true) message. Rides the same FileParked type; old
            // clients ignore it exactly as they ignored the first one.
            // NOT for a recipient who hides their presence: this note fires
            // the instant their client comes up, which made one parked offer
            // a login alarm against the very toggle that hides them.
            if !t.hidden_target {
                delivery.sender_notes.push((
                    t.from,
                    ServerMessage::FileParked {
                        from_user: t.to,
                        transfer_id: id.clone(),
                        reason: "the offer reached them — waiting for them to accept".to_string(),
                    },
                ));
            }
            delivery.offers.push(ServerMessage::FileOffered {
                from_user: t.from,
                from_username: p.from_username,
                transfer_id: id,
                name: p.name,
                size: p.size,
                mime: p.mime,
                sha256: p.sha256,
                auth: p.auth,
                auth_v: p.auth_v,
                fp: p.fp,
                ts: p.ts,
            });
        }
        for (id, from, hidden_target) in dead {
            self.file_transfers.remove(&id);
            // Same rule as the "reached them" note: the cancellation is sent
            // BECAUSE the recipient connected, so for a hidden recipient it
            // would say exactly what the toggle hides. Their card lived in the
            // dead tab; the sender's other devices have nothing to update.
            if hidden_target {
                continue;
            }
            delivery.sender_notes.push((
                from,
                ServerMessage::FileCancelled {
                    from_user: user_id,
                    transfer_id: id,
                    reason: "your end reconnected before the offer could be delivered — send it again"
                        .to_string(),
                },
            ));
        }
        delivery
    }

    /// The OTHER party of every two-party offer currently parked for
    /// `user_id`, deduplicated. The caller resolves `users_can_dm` for each
    /// (which awaits, so it cannot happen inside `deliver_parked_offers`) and
    /// hands the verdicts back as that function's `sender_ok`. A sender who
    /// parks an offer between the two calls is simply not in the verdict map,
    /// and the caller's predicate refuses what it has no verdict for.
    pub fn parked_offer_senders(&self, user_id: UserId) -> std::collections::HashSet<UserId> {
        self.file_transfers
            .iter()
            .filter(|t| t.to == user_id && t.parked_offer.is_some() && !t.is_self_transfer())
            .map(|t| t.from)
            .collect()
    }

    /// Remove a session, returning the other end's `(conn, user)` so it can be
    /// told. `None` if `conn_id` is not part of it — a stranger cannot end a
    /// session merely by naming its id.
    pub fn end_device_session(&self, session_id: &str, conn_id: u64) -> Option<(u64, UserId)> {
        let other = {
            let s = self.device_sessions.get(session_id)?;
            (s.opposite_conn(conn_id)?, s.opposite_user(conn_id)?)
        };
        self.device_sessions.remove(session_id);
        Some(other)
    }

    /// End every live session running under one specific share — the grant
    /// revocation counterpart of `kill_device_sessions`, but NARROWER on
    /// purpose: it removes only sessions where `grantee_user` is driving
    /// `host_device`, and it does NOT kill sockets. The grantee's socket is
    /// their whole app connection (chat included) and revoking one device
    /// share must not log them out of everything; ending the relay entry and
    /// telling both sides is what tears the session down (the host client
    /// stops capture and closes the peer connection on DeviceEnded, and the
    /// host is the enforcement point for what leaves its machine).
    ///
    /// Returns `(session_id, controller_user, controller_conn, host_user,
    /// host_conn)` per ended session so the caller can notify both ends —
    /// collected first, so no map guard is held across channel sends.
    pub fn end_share_sessions(
        &self,
        host_device: &str,
        grantee_user: UserId,
    ) -> Vec<(String, UserId, u64, UserId, u64)> {
        let mut ended = Vec::new();
        self.device_sessions.retain(|id, s| {
            if s.host_device == host_device && s.controller_user == grantee_user {
                ended.push((
                    id.clone(),
                    s.controller_user,
                    s.controller_conn,
                    s.host_user,
                    s.host_conn,
                ));
                return false;
            }
            true
        });
        ended
    }

    /// Handle every device session a departing connection was part of.
    ///
    /// A PENDING session dies with the socket — the handshake cannot survive a
    /// conn change — and lands in `ended`. An ACTIVE one is NOT destroyed: the
    /// departing side is marked detached and the session held for the grace
    /// window (the ws.rs reaper enforces it), so a briefly-backgrounded phone
    /// can reattach instead of losing the session; it lands in `detached` so
    /// the survivor can be told "reconnecting", not "gone". Both vecs carry
    /// `(session_id, other_conn, other_user)`.
    ///
    /// The active session still cannot leak: if nobody reattaches, the reaper
    /// ends it (freeing the host's single slot), and the survivor is told.
    pub fn drop_device_sessions_for_conn(
        &self,
        conn_id: u64,
    ) -> (Vec<(String, u64, UserId)>, Vec<(String, u64, UserId)>) {
        let mut ended = Vec::new();
        let mut detached = Vec::new();
        let now = Instant::now();
        self.device_sessions.retain(|id, s| {
            if !s.involves_conn(conn_id) {
                return true;
            }
            let notify = match (s.opposite_conn(conn_id), s.opposite_user(conn_id)) {
                (Some(other), Some(user)) => Some((id.clone(), other, user)),
                _ => None,
            };
            if s.state == DeviceSessionState::Active {
                if conn_id == s.controller_conn {
                    s.controller_detached_at = Some(now);
                } else {
                    s.host_detached_at = Some(now);
                }
                // The detach IS activity for the idle clock. A minimized
                // controller sends nothing, so idle ages near the TTL are the
                // normal steady state now — without this refresh, a session
                // 150s quiet when its phone backgrounded hit the 180s idle
                // reap 30s into a grace window documented as 60s.
                s.touched_at = now;
                if let Some(n) = notify {
                    detached.push(n);
                }
                return true;
            }
            if let Some(n) = notify {
                ended.push(n);
            }
            false
        });
        (ended, detached)
    }

    /// A fresh DeviceConnect from the same (user, controller device) to the
    /// same host, arriving on `conn_id`, supersedes that pair's own session
    /// when it is STALE: either
    ///
    /// * DETACHED: the OS killed the app rather than suspending it, the E2EE
    ///   session key died with the webview and no reattach can ever come; or
    /// * bound to a DIFFERENT connection of that same device. The device has
    ///   moved to a new socket, and a session it still holds is reattached to
    ///   that socket on attestation, before any connect can be sent on it
    ///   (one socket, in order). What is left on the old socket is one the
    ///   device let go of, and a phone that changed network leaves exactly
    ///   that: its old socket is still "live" here until the idle timeout, so
    ///   the session was never detached, and a DeviceEnd from the new socket
    ///   is a stranger's (end_device_session). Until the old socket timed out
    ///   (75 s) every retry was refused with "already handling a session",
    ///   which looked like the app had to be closed.
    ///
    /// A session on THIS connection is never taken: that is the same app
    /// asking for a second session of another kind (Files while Control is
    /// up), and the refusal it gets is the explained, long-standing one.
    ///
    /// Returns `(session_id, host_conn, host_user, controller_conn)` so the
    /// host, and the old controller socket should it be alive after all
    /// (another tab of the same browser), can be told.
    pub fn supersede_stale_session(
        &self,
        user_id: UserId,
        controller_device: &str,
        host_device: &str,
        conn_id: u64,
    ) -> Option<(String, u64, UserId, u64)> {
        let mut found = None;
        self.device_sessions.retain(|id, s| {
            if found.is_none()
                && s.controller_user == user_id
                && s.controller_device == controller_device
                && s.host_device == host_device
                && (s.controller_detached_at.is_some() || s.controller_conn != conn_id)
            {
                found = Some((id.clone(), s.host_conn, s.host_user, s.controller_conn));
                return false;
            }
            true
        });
        found
    }

    /// Rebind one side of a still-live ACTIVE session to a fresh socket.
    ///
    /// The claim is checked against the (user, device) pair RECORDED ON THE
    /// SESSION — not just the user, because both sides of a v1 session belong
    /// to the same account, so a user check alone could rebind the wrong side.
    /// The device id comes from the connection's attestation (device_of_conn),
    /// never from the client's message. Rebinding is allowed even when the
    /// side is not marked detached: a fast reconnect can reattach before the
    /// server has processed the old socket's close, and when that close does
    /// arrive its stale conn_id no longer matches, so it detaches nothing.
    ///
    /// This grants relay routing only. Everything that matters inside the
    /// session is sealed under the E2EE session key, which never touched the
    /// server — a socket that reattaches without that key can decrypt nothing
    /// and sign nothing.
    pub fn reattach_device_session(
        &self,
        session_id: &str,
        user_id: UserId,
        device_id: &str,
        conn_id: u64,
    ) -> DeviceReattachOutcome {
        let Some(mut s) = self.device_sessions.get_mut(session_id) else {
            return DeviceReattachOutcome::NoSuchSession;
        };
        if s.state != DeviceSessionState::Active {
            return DeviceReattachOutcome::NoSuchSession;
        }
        if s.controller_user == user_id && s.controller_device == device_id {
            s.controller_conn = conn_id;
            s.controller_detached_at = None;
            s.touched_at = Instant::now();
            s.reprieved_since = None;
            DeviceReattachOutcome::Rebound {
                other_conn: s.host_conn,
                other_user: s.host_user,
                other_detached: s.host_detached_at.is_some(),
            }
        } else if s.host_user == user_id && s.host_device == device_id {
            s.host_conn = conn_id;
            s.host_detached_at = None;
            s.touched_at = Instant::now();
            s.reprieved_since = None;
            DeviceReattachOutcome::Rebound {
                other_conn: s.controller_conn,
                other_user: s.controller_user,
                other_detached: s.controller_detached_at.is_some(),
            }
        } else {
            DeviceReattachOutcome::NotYours
        }
    }

    /// Hang up every live socket attested as `device_id`.
    ///
    /// Revocation that only writes a DB row is theatre: the socket was
    /// authorised at upgrade time and would otherwise stay fully privileged for
    /// the rest of the JWT's lifetime. Reuses the same `Session.kill` path as
    /// account deletion and password change. Returns how many were dropped.
    pub fn kill_device_sessions(&self, user_id: UserId, device_id: &str) -> usize {
        let Some(sessions) = self.sessions.get(&user_id) else {
            return 0;
        };
        let mut killed = 0;
        for s in sessions.iter().filter(|s| {
            // Attested id, or the id the delivery socket CLAIMED at connect.
            // The claim is unproven, but for a KILL that is fine — the worst a
            // false claim earns its holder is being hung up. Without the
            // claimed match, "sign out this device" could not reach the
            // phone's delivery socket at all (it never attests), and a lost
            // phone kept receiving lock-screen titles until token expiry.
            s.device_id.as_deref() == Some(device_id)
                || s.claimed_device_id.as_deref() == Some(device_id)
        }) {
            s.kill.notify_one();
            killed += 1;
        }
        killed
    }

    /// Hang up every live socket belonging to `user_id`. Returns how many were
    /// signalled.
    ///
    /// This is the enforcement half of a `token_version` bump: the bump alone
    /// only refuses the NEXT upgrade, and the receive loop re-checks the JWT's
    /// expiry per frame but not its version (that would be a DB round trip per
    /// frame). Each socket's own cleanup path runs after it breaks out, so
    /// rooms, media flags and presence are torn down exactly as they are for an
    /// ordinary disconnect — nothing is removed from `sessions` here.
    pub fn disconnect_user(&self, user_id: UserId) -> usize {
        match self.sessions.get(&user_id) {
            Some(sessions) => {
                for session in sessions.iter() {
                    session.kill.notify_one();
                }
                sessions.len()
            }
            None => 0,
        }
    }

    /// Unregister one connection on disconnect. Removes exactly the `conn_id`
    /// entry and reaps THAT connection's room memberships; other live
    /// connections for the same user (another device) are untouched. Returns
    /// (last_visible_gone, vacated_rooms): the first is true iff this was the
    /// user's last VISIBLE connection (caller broadcasts UserOffline — a
    /// surviving delivery socket is not presence and must not hold the dot);
    /// `vacated_rooms` are rooms the user FULLY left because of this
    /// disconnect (caller broadcasts UserLeft to them when the user is still
    /// online elsewhere — otherwise UserOffline already covers it), each
    /// carrying the media state held there at departure so the caller can
    /// broadcast the *Stopped events an unclean disconnect never sent.
    /// Returns `(last_visible_gone, vacated_rooms)`.
    ///
    /// The first is true when the connection removed was the user's last
    /// VISIBLE one — the presence question, not the emptiness question. Gating
    /// the UserOffline broadcast on full emptiness only fixed half the
    /// green-dot bug: the announce side ignored delivery sockets, but the
    /// retract side still waited for a socket that is deliberately permanent,
    /// so the dot went up honestly and never came down.
    pub fn unregister_session(&self, user_id: UserId, conn_id: u64) -> (bool, Vec<VacatedRoom>) {
        // Remove + emptiness check atomically under the shard lock (Entry API):
        // a concurrent register_session for the same user serializes against
        // this block, so a fast reconnect can never observe a stale "empty"
        // and tear down state a brand-new connection depends on.
        let mut dropped_sid: Option<String> = None;
        // Web Push: did this conn count its browser as present? Only then can
        // its going be the moment that browser went away. Where the log
        // stood is read BEFORE it goes, so a frame logged during the teardown
        // is after the mark (named when the worker asks), never lost under it.
        let mut dropped_present = false;
        let log_mark = self.web_push_seq.load(Ordering::Relaxed);
        let last_visible_gone = match self.sessions.entry(user_id) {
            Entry::Occupied(mut occupied) => {
                let was_visible = occupied
                    .get()
                    .iter()
                    .any(|s| s.conn_id == conn_id && !s.delivery);
                dropped_sid = occupied.get().iter().find(|s| s.conn_id == conn_id).map(|s| s.sid.clone());
                dropped_present = occupied
                    .get()
                    .iter()
                    .any(|s| s.conn_id == conn_id && !s.delivery && !s.push_away);
                let departing = occupied
                    .get()
                    .iter()
                    .find(|s| s.conn_id == conn_id && !s.delivery)
                    .map(|s| s.activity);
                occupied.get_mut().retain(|s| s.conn_id != conn_id);
                let visible_left = occupied.get().iter().any(|s| !s.delivery);
                // Idle/away bookkeeping, under this shard lock so a sweep can
                // never see the session gone AND its activity not yet kept
                // (lock order: sessions, then presence). A counting session
                // leaves its last activity behind for a user still online
                // through a headless one; the last visible one takes the
                // whole record with it.
                if was_visible {
                    if !visible_left {
                        self.presence.forget(user_id);
                    } else if let Some(since) = departing.and_then(|a| a.departure(Instant::now())) {
                        self.presence.note_departure(user_id, since, Instant::now());
                    }
                }
                if occupied.get().is_empty() {
                    occupied.remove();
                }
                was_visible && !visible_left
            }
            Entry::Vacant(_) => false,
        };
        // A conn the cap evicted has no Session left to name its sid; the
        // eviction handed it over (`evicted_sids`). Always consumed here.
        let handed_over = self.evicted_sids.remove(&conn_id).map(|(_, v)| v);
        let (dropped_sid, dropped_present) = match (dropped_sid, handed_over) {
            (Some(sid), _) => (Some(sid), dropped_present),
            (None, Some((sid, present))) => (Some(sid), present),
            (None, None) => (None, false),
        };
        // Web Push: a browser that was present through this connection and is
        // not through any other is "away" from now. One already away (its page
        // said so, `SetPushAway`) keeps the mark it got then: moving it here
        // would bury what arrived while that page sat frozen in the background.
        if let (Some(sid), true) = (&dropped_sid, dropped_present) {
            self.note_sid_away(user_id, sid, log_mark);
        }
        let fully_offline = last_visible_gone;

        // A user who vanishes mid-transfer must not stay counted against the
        // per-user cap. Only drop transfers when their last VISIBLE connection
        // goes: a second device can still carry them, but a delivery socket
        // cannot (it drops transfer frames unread) — and since that socket is
        // deliberately permanent, gating this purge on full emptiness meant it
        // never ran for an Android user at all.
        if fully_offline || !self.is_user_visibly_online(user_id) {
            self.file_transfers
                .retain(|_, t| t.from != user_id && t.to != user_id);
        }

        // Reap THIS connection's room memberships regardless of other live
        // sessions — a dead device must not stay a ghost in its voice rooms.
        // The user only leaves a room when no other of their connections is
        // joined to it (refcounted in Room::member_conns).
        let mut emptied: Vec<RoomId> = Vec::new();
        let mut vacated: Vec<VacatedRoom> = Vec::new();
        for mut room in self.rooms.iter_mut() {
            let was_member = room.members.contains(&user_id);
            // Media is released per CONNECTION, so a reconnecting client (which
            // is briefly in the room twice) still gets its dead connection's
            // share/camera/stream torn down — the user-level "are they still a
            // member?" check used to swallow exactly that case, leaving a
            // permanent ghost tile AND a bogus screen_sharers entry that got
            // replayed to everyone who joined the room afterwards.
            let released = room.remove_member_conn(user_id, conn_id);
            let fully_left = was_member && !room.members.contains(&user_id);
            if fully_left || released.any() {
                vacated.push(VacatedRoom {
                    room_id: room.key().clone(),
                    was_streamer: released.streamer,
                    was_screen_sharer: released.screen_sharer,
                    was_camera_user: released.camera_user,
                    fully_left,
                });
            }
            if room.members.is_empty() {
                emptied.push(room.key().clone());
            }
        }
        // Guards dropped (the loop above ended). Settle every room this
        // connection's death changed: the games layer hears who left (a seat's
        // disconnect grace), and the now-empty rooms are dropped so
        // abandoned-by-disconnect rooms don't accumulate for the process
        // lifetime (leave_room already does this). remove_if re-checks
        // emptiness under the shard lock, so a concurrent join that
        // repopulated the room is not clobbered.
        let mut settle: Vec<RoomId> = vacated.iter().filter(|v| v.fully_left).map(|v| v.room_id.clone()).collect();
        for room_id in emptied {
            if !settle.contains(&room_id) {
                settle.push(room_id);
            }
        }
        for room_id in settle {
            self.settle_room(&room_id);
        }
        // The voice room this socket's death took the session out of (one at
        // most: voice is exclusive per user) - see `voice_drops`.
        if let Some(sid) = dropped_sid.filter(|s| !s.is_empty()) {
            for v in vacated.iter().filter(|v| v.fully_left && v.room_id.starts_with("voice_")) {
                self.note_voice_drop(user_id, &sid, &v.room_id);
            }
        }
        (fully_offline, vacated)
    }

    /// Send a message to a specific user
    ///
    /// Uses a BOUNDED per-connection channel with try_send: if a consumer stops
    /// reading and its queue fills, further messages are DROPPED (returns false)
    /// rather than buffered without limit. This applies backpressure so one slow
    /// or malicious socket can't drive the process to OOM; the client resyncs
    /// missed state over REST on its next poll/reconnect.
    pub fn send_to_user(&self, user_id: UserId, msg: ServerMessage) -> bool {
        if let Some(sessions) = self.sessions.get(&user_id) {
            // Fan out to every live connection (desktop + phone). Delivered if
            // at least one accepted; a dead tx is reaped by its own disconnect.
            // Single-session (the overwhelmingly common case) moves the msg —
            // no clone on the hot path.
            match sessions.as_slice() {
                [only] => only.tx.try_send(msg).is_ok(),
                many => {
                    let mut delivered = false;
                    for session in many {
                        if session.tx.try_send(msg.clone()).is_ok() {
                            delivered = true;
                        }
                    }
                    delivered
                }
            }
        } else {
            false
        }
    }

    /// Send to exactly one of a user's connections. Used for direct replies to
    /// a request that arrived on that connection (Pong, Error, RoomJoined…) —
    /// fanning these to every device would, e.g., let the desktop's Pongs keep
    /// a half-dead phone socket looking alive.
    pub fn send_to_conn(&self, user_id: UserId, conn_id: u64, msg: ServerMessage) -> bool {
        if let Some(sessions) = self.sessions.get(&user_id) {
            sessions
                .iter()
                .find(|s| s.conn_id == conn_id)
                .map(|s| s.tx.try_send(msg).is_ok())
                .unwrap_or(false)
        } else {
            false
        }
    }

    /// Send to all of a user's connections EXCEPT one.
    ///
    /// Exists for messaging yourself: a file offer addressed to your own
    /// account must reach your OTHER devices, never echo back to the device
    /// that sent it. `send_to_user` fans out to every session, so the sending
    /// phone would answer its own offer.
    ///
    /// Returns how many connections it actually reached, so the caller can
    /// tell "your other device isn't open" from "delivered".
    pub fn send_to_user_except_conn(
        &self,
        user_id: UserId,
        exclude_conn_id: u64,
        msg: ServerMessage,
    ) -> usize {
        let Some(sessions) = self.sessions.get(&user_id) else {
            return 0;
        };
        let mut delivered = 0;
        for session in sessions.iter().filter(|s| s.conn_id != exclude_conn_id) {
            if session.tx.try_send(msg.clone()).is_ok() {
                delivered += 1;
            }
        }
        delivered
    }

    /// Relay a connection-scoped message (WebRTC signaling, remote control) to
    /// the target user's connections that share a live VOICE room
    /// (`voice_<channelId>`) with the sending connection. Only voice rooms are
    /// signaling-eligible: a call / screen-share / remote-control session only
    /// exists inside one, and gating here (rather than merely excluding
    /// `channel_` rooms) stops a shared text/DM/bare room from routing media
    /// signaling. If no shared voice room places the target beside this sender
    /// connection, NOTHING is delivered — the former fallback to send_to_user
    /// fanned an Offer/ControlRequest out to ALL of the target's devices
    /// (including idle phones), which was an unsolicited-call / negotiation-
    /// clobber / IP-harvest vector (H6).
    pub fn send_signal_to_user(
        &self,
        sender_id: UserId,
        sender_conn: u64,
        target_user: UserId,
        msg: ServerMessage,
    ) -> bool {
        let mut target_conns: HashSet<u64> = HashSet::new();
        for room in self.rooms.iter() {
            if !room.id.starts_with("voice_") {
                continue;
            }
            let sender_in_room = room
                .conns_of(sender_id)
                .is_some_and(|conns| conns.contains(&sender_conn));
            if !sender_in_room {
                continue;
            }
            if let Some(conns) = room.conns_of(target_user) {
                target_conns.extend(conns);
            }
        }

        if target_conns.is_empty() {
            return false;
        }
        if let Some(sessions) = self.sessions.get(&target_user) {
            let mut delivered = false;
            for session in sessions
                .iter()
                .filter(|s| target_conns.contains(&s.conn_id))
            {
                if session.tx.try_send(msg.clone()).is_ok() {
                    delivered = true;
                }
            }
            delivered
        } else {
            false
        }
    }

    /// Broadcast a message to all users in a room
    pub fn broadcast_to_room(&self, room_id: &str, msg: ServerMessage, exclude: Option<UserId>) {
        if let Some(room) = self.rooms.get(room_id) {
            for &member_id in &room.members {
                if Some(member_id) != exclude {
                    self.send_to_user(member_id, msg.clone());
                }
            }
        }
    }

    /// [`broadcast_to_room`] for TEXT (a chat message that is not a voice
    /// status ping): skips the members the room holds as `text_denied` - the
    /// stream-only accounts in a call, which may see and join the voice
    /// channel and hold its key, but are not sent what is written in it
    /// (docs/STREAM_ONLY.md).
    pub fn broadcast_text_to_room(&self, room_id: &str, msg: ServerMessage) {
        if let Some(room) = self.rooms.get(room_id) {
            for &member_id in &room.members {
                if room.reads_text(member_id) {
                    self.send_to_user(member_id, msg.clone());
                }
            }
        }
    }

    /// Tell voice room `room_id` what the server holds for `user_id`'s speak
    /// right there — see `ServerMessage::VoiceSpeakState`: every OTHER member,
    /// and each of `user_id`'s own connections in the room except `skip_conn`
    /// (a joining connection, which the snapshot already told). Per connection
    /// for the member themself, not per user: their other device already in
    /// the call must hear a change their new device's join found - their own
    /// frame is the one that closes (or reopens) that device's microphone.
    /// Nothing is sent when `user_id` is no longer a member: its absence would
    /// read as "may speak", and the room is getting a `UserLeft` for them
    /// anyway.
    ///
    /// The flag is read AT SEND TIME, under the same room guard the fan-out
    /// holds (exactly as `broadcast_to_room` holds it; `send_to_user` is a
    /// non-blocking `try_send`), never carried in from an earlier read. Every
    /// writer (`Room::set_can_speak`, under the write guard) calls this AFTER
    /// its write, so two racing writers cannot leave a receiver's last word on
    /// a member stale: whichever fan-out runs last reads the last write, and a
    /// fan-out that started earlier has fully enqueued before the next write
    /// could take the guard.
    pub fn broadcast_speak_state(&self, room_id: &str, user_id: UserId, skip_conn: Option<u64>) {
        let Some(room) = self.rooms.get(room_id) else {
            return;
        };
        if !room.members.contains(&user_id) {
            return;
        }
        let msg = ServerMessage::VoiceSpeakState {
            room_id: room_id.to_string(),
            user_id,
            can_speak: room.can_speak(user_id),
            receives: room.receives(user_id),
            // Text-denied in a voice room IS stream-only (VoiceRights::of).
            stream_only: !room.reads_text(user_id),
        };
        for &member_id in &room.members {
            if member_id != user_id {
                self.send_to_user(member_id, msg.clone());
            }
        }
        for &conn in room.member_conns.get(&user_id).into_iter().flatten() {
            if Some(conn) != skip_conn {
                self.send_to_conn(user_id, conn, msg.clone());
            }
        }
    }

    /// Send ONE connection (a voice-room joiner) the speak right of EVERY
    /// member of `room_id`, itself included, each an explicit true/false. Read
    /// under the room guard for the same ordering reason as
    /// `broadcast_speak_state`. Returns how many frames were queued.
    pub fn send_speak_snapshot(&self, room_id: &str, user_id: UserId, conn_id: u64) -> usize {
        let Some(room) = self.rooms.get(room_id) else {
            return 0;
        };
        let mut sent = 0;
        for &member_id in &room.members {
            let msg = ServerMessage::VoiceSpeakState {
                room_id: room_id.to_string(),
                user_id: member_id,
                can_speak: room.can_speak(member_id),
                receives: room.receives(member_id),
                stream_only: !room.reads_text(member_id),
            };
            if self.send_to_conn(user_id, conn_id, msg) {
                sent += 1;
            }
        }
        sent
    }

    /// Join a room (connection-scoped: the same user may be joined from
    /// several devices; see Room::member_conns).
    pub fn join_room(&self, room_id: &str, user_id: UserId, conn_id: u64) {
        self.rooms
            .entry(room_id.to_string())
            .or_insert_with(|| {
                let mut room = Room::new(room_id.to_string(), room_id.to_string());
                // A voice room that emptied and was dropped keeps its presence
                // history in the orphan map until it expires; re-attach it so a
                // clip window reaching back before the re-creation is still
                // answerable (docs/CLIPS.md).
                if let Some((_, log)) = self.orphan_presence_logs.remove(room_id) {
                    room.presence_log = log;
                }
                room
            })
            .add_member(user_id, conn_id);
    }

    /// After ANY change to `room_id`'s membership, once the caller has
    /// dropped every `rooms` guard: hand the departures the room recorded
    /// (`Room::remove_member`) to the games layer, then drop the room if it
    /// emptied. Every room mutator calls this - leave, disconnect, every
    /// eviction (kick, move, the permission sweep, voice exclusivity, AFK) -
    /// which is what lets the games layer hear about every departure without
    /// a hook inside `Room` (which has no `AppState`, and runs under a shard
    /// write lock where a table lock must never be taken). docs/GAMES.md,
    /// *Where the departure hook goes*.
    pub fn settle_room(&self, room_id: &str) {
        let departed = self.rooms.get_mut(room_id).map(|mut r| r.take_game_departures()).unwrap_or_default();
        // The guard is gone (end of the statement above).
        if !departed.is_empty() {
            self.games.on_departures(self, room_id, &departed);
        }
        self.drop_room_if_empty(room_id);
    }

    /// Drop `room_id` if it has no members — the ONE place a room is removed,
    /// reached only through `settle_room`. For a voice room whose presence log
    /// has not expired, the log moves to `orphan_presence_logs` (see
    /// join_room). Re-checks emptiness under the shard lock so a concurrent
    /// join is not clobbered. A voice room's table is told the call emptied
    /// (it ends one rejoin grace later unless somebody is back).
    fn drop_room_if_empty(&self, room_id: &str) {
        if let Some((id, mut room)) = self.rooms.remove_if(room_id, |_, r| r.members.is_empty()) {
            // A departure recorded after settle_room's drain (a concurrent
            // mutator) leaves with the room: hand it over too.
            let departed = room.take_game_departures();
            if !departed.is_empty() {
                self.games.on_departures(self, &id, &departed);
            }
            if id.starts_with("voice_") {
                self.games.on_room_emptied(&id);
            }
            let now_ms = now_unix_ms();
            if id.starts_with("voice_") && !room.presence_log.is_expired_at(now_ms) {
                self.orphan_presence_logs.insert(id, room.presence_log);
            }
        }
    }

    /// Leave a room (connection-scoped: the user stays a member while any
    /// other of their connections remains joined).
    ///
    /// Returns the media this connection released at the USER level, so the
    /// caller can broadcast the matching *Stopped retractions. This used to be
    /// discarded, and a clean LeaveRoom then produced no media retraction at
    /// all: peers kept the mesh RTCPeerConnection to the leaver open, with
    /// their microphone still on it. Nothing released (or an unknown room)
    /// reads as all-false.
    pub fn leave_room(&self, room_id: &str, user_id: UserId, conn_id: u64) -> ReleasedMedia {
        let released = if let Some(mut room) = self.rooms.get_mut(room_id) {
            room.remove_member_conn(user_id, conn_id)
        } else {
            ReleasedMedia::default()
        };

        // Guard dropped above. settle_room hands any departure to the games
        // layer, and removes the room only if STILL empty: remove_if
        // re-checks the predicate while holding the shard lock, so a
        // concurrent join_room that repopulated the room between the drop and
        // here is not clobbered (the old drop-then-unconditional-remove had a
        // TOCTOU that could delete a room a new member had just joined,
        // silently stranding them).
        self.settle_room(room_id);
        released
    }

    /// Get username by user ID
    pub fn get_username(&self, user_id: UserId) -> Option<String> {
        self.sessions
            .get(&user_id)
            .and_then(|sessions| sessions.first().map(|s| s.username.clone()))
    }

    /// Check if a user is online (has an active WebSocket session)
    // NOTE: there is deliberately no `is_user_online` ("any session at all")
    // helper any more. Every caller that existed wanted PRESENCE and was wrong
    // the moment permanent delivery sockets appeared; routing paths test
    // delivery directly via send_to_user's return value. If you need the raw
    // form, you are probably about to re-create the permanently-green-dot bug.

    /// Online AS A PERSON: at least one non-delivery session. This is the
    /// answer every presence surface must use — the green dot, UserOnline/
    /// UserOffline, member lists, file-transfer deliverability. The plain
    /// `is_user_online` above answers "can a frame reach them at all", which
    /// is the right question only for routing. Conflating the two is how a
    /// phone in a pocket became permanently "online" to every friend.
    pub fn is_user_visibly_online(&self, user_id: UserId) -> bool {
        self.sessions
            .get(&user_id)
            .map(|v| v.iter().any(|s| !s.delivery))
            .unwrap_or(false)
    }

    /// How many VISIBLE (non-delivery) connections the user holds. The
    /// self-transfer "a second device must exist" check counts these — a
    /// WebView plus its own phone's delivery socket is one device, not two.
    pub fn visible_session_count(&self, user_id: UserId) -> usize {
        self.sessions
            .get(&user_id)
            .map(|v| v.iter().filter(|s| !s.delivery).count())
            .unwrap_or(0)
    }

    // --- undelivered-notification queue ------------------------------------
    //
    // A bounded, short-lived queue of notification frames that found NO live
    // session (`send_to_user` returned false). Drained into the next DELIVERY
    // session that connects — the wake signal's other half: the doorbell gets
    // the house to answer, this hands over what knocked. Never drained into a
    // visible session: those repaint from REST state on connect, and replaying
    // a DirectMessage into the WebView would double-render an open chat.

    /// How long a parked frame is worth delivering. Beyond this the user has
    /// almost certainly read it elsewhere, and a notification for it would be
    /// noise about old news.
    ///
    /// Enforced in BOTH directions, which is the point: at drain (what the
    /// client is handed) and at the opportunistic prune (what the process
    /// keeps holding).
    const UNDELIVERED_TTL: Duration = Duration::from_secs(60 * 60);

    /// Park an undelivered notification frame for `user_id`.
    pub fn enqueue_undelivered(&self, user_id: UserId, msg: ServerMessage) {
        const CAP: usize = 32;
        // The TTL below is applied at DRAIN time, so a user who never opens a
        // delivery socket again (uninstalled the app, only ever uses the
        // desktop) leaves their parked frames resident for the process
        // lifetime. Prune opportunistically once the map is large enough for
        // that to matter — same shape as the wake sender's own prune. Keyed on
        // the NEWEST frame, so an actively-queueing user is never pruned.
        const PRUNE_ABOVE: usize = 1024;
        if self.undelivered.len() > PRUNE_ABOVE {
            self.prune_undelivered_at(Instant::now());
        }
        let mut q = self.undelivered.entry(user_id).or_default();
        if q.len() >= CAP {
            // Drop-oldest: a bounded queue of stale doorbells beats an
            // unbounded one, and the client's own catch-up covers history.
            q.pop_front();
        }
        q.push_back((Instant::now(), msg));
    }

    /// Drop every user whose NEWEST parked frame is older than the TTL.
    ///
    /// Takes `now` as a test seam, the same one the reapers in ws.rs carry: a
    /// test that rewinds a real `Instant` by an hour PANICS on a machine booted
    /// more recently, because `Instant` cannot represent a time before its own
    /// epoch. That fired for real here on a nine-minute-old boot. Shifting
    /// `now` FORWARD keeps the same relative gaps with arithmetic that cannot
    /// underflow.
    ///
    /// Keyed on the newest frame, so an actively-queueing user is never pruned.
    pub fn prune_undelivered_at(&self, now: Instant) {
        self.undelivered.retain(|_, q| {
            q.back()
                .is_some_and(|(at, _)| now.duration_since(*at) < Self::UNDELIVERED_TTL)
        });
    }

    // --- Web Push bookkeeping (src/wake/sender.rs, push_web_handlers.rs) ----
    //
    // What a woken browser's worker is told about: the notification frames
    // logged for its user since that browser was last open, and since its
    // worker last asked. In memory and bounded, like the parked frames; a
    // restart forgets it, and the worker then shows the generic text.

    /// How many frames are logged per watched user.
    const WEB_PUSH_LOG_CAP: usize = 32;
    /// Above this many entries, the cursor and away maps drop what is stale.
    const WEB_PUSH_PRUNE_ABOVE: usize = 4096;

    pub fn web_push_watch(&self, user_id: UserId) {
        self.web_push_users.insert(user_id, ());
    }

    /// The user's last subscription went: stop logging for them.
    pub fn web_push_unwatch(&self, user_id: UserId) {
        self.web_push_users.remove(&user_id);
        self.web_push_log.remove(&user_id);
    }

    pub fn web_push_watched(&self, user_id: UserId) -> bool {
        self.web_push_users.contains_key(&user_id)
    }

    /// Log a notification frame for a watched user, and say where in the log
    /// it went (its sequence number). A no-op, `None`, for anyone else.
    pub fn web_push_record(&self, user_id: UserId, msg: ServerMessage) -> Option<u64> {
        if !self.web_push_watched(user_id) {
            return None;
        }
        let seq = self.web_push_seq.fetch_add(1, Ordering::Relaxed) + 1;
        let mut q = self.web_push_log.entry(user_id).or_default();
        while q.front().is_some_and(|(_, at, _)| at.elapsed() >= Self::UNDELIVERED_TTL) {
            q.pop_front();
        }
        if q.len() >= Self::WEB_PUSH_LOG_CAP {
            q.pop_front();
        }
        q.push_back((seq, Instant::now(), msg));
        Some(seq)
    }

    /// Log a `ConversationRead` for a watched user, so a browser woken later
    /// closes what its worker showed for that conversation
    /// (push_web_handlers.rs, `pending_answer`). Logged only when it can
    /// close something: the newest frame in the log it covers is a message
    /// (`ServerMessage::read_covers`), not the same read again. So reads take
    /// at most one place per message in the bounded log and never push out
    /// what they could not close. `None` when not logged.
    pub fn web_push_record_read(&self, user_id: UserId, read: ServerMessage) -> Option<u64> {
        if !self.web_push_watched(user_id) || !matches!(read, ServerMessage::ConversationRead { .. }) {
            return None;
        }
        let worth = {
            let q = self.web_push_log.get(&user_id)?;
            let mut worth = false;
            for (_, at, m) in q.iter().rev() {
                if at.elapsed() >= Self::UNDELIVERED_TTL {
                    break; // older still: expired too
                }
                if read.read_covers(m) {
                    worth = true;
                    break;
                }
                if same_read(m, &read) {
                    break; // logged since its last message already
                }
            }
            worth
        }; // the shard guard is released before web_push_record takes it again
        if worth { self.web_push_record(user_id, read) } else { None }
    }

    /// Is the browser that holds session `sid` PRESENT for Web Push: does it
    /// have a connection whose page can show a notification by itself? A
    /// delivery socket is the Android app, never a browser; and a connection
    /// whose page said it cannot (`push_away`: a phone's web app in the
    /// background, frozen by the OS while its socket lingers until the idle
    /// reaper, 75 s) leaves its browser away, as if it had closed.
    pub fn sid_is_present(&self, user_id: UserId, sid: &str) -> bool {
        !sid.is_empty()
            && self
                .sessions
                .get(&user_id)
                .is_some_and(|v| v.iter().any(|s| s.sid == sid && !s.delivery && !s.push_away))
    }

    /// Where the log stood when session `sid`'s browser last went away (0 if
    /// it is not known to have been present): what came before it, that
    /// browser had while it could show it.
    pub fn web_push_away_mark(&self, sid: &str) -> u64 {
        self.web_push_away.get(sid).map(|a| a.0).unwrap_or(0)
    }

    /// How long ago session `sid`'s browser last went away from present, if
    /// that is known (`wake::sender::back_since_push`).
    pub fn web_push_away_age(&self, sid: &str) -> Option<std::time::Duration> {
        self.web_push_away.get(sid).map(|a| a.1.elapsed())
    }

    /// Session `sid`'s browser was present and a connection of it just
    /// stopped being (it closed, or its page said it cannot notify): if no
    /// other one is, note `mark`, where the log stood just before. Everything
    /// up to it, that browser showed.
    fn note_sid_away(&self, user_id: UserId, sid: &str, mark: u64) {
        if sid.is_empty() || !self.web_push_watched(user_id) || self.sid_is_present(user_id, sid) {
            return;
        }
        if self.web_push_away.len() > Self::WEB_PUSH_PRUNE_ABOVE {
            self.web_push_away.retain(|_, (_, at)| at.elapsed() < Self::UNDELIVERED_TTL);
        }
        self.web_push_away.insert(sid.to_string(), (mark, Instant::now()));
    }

    /// `ClientMessage::SetPushAway` from `conn_id`: whether the page on it can
    /// show a notification by itself. Returns whether anything changed. A
    /// delivery socket is never a page and is left alone. When this takes the
    /// browser's last present connection away, where the log stood is noted
    /// as a closing socket would note it, read BEFORE the change: a frame
    /// logged as it lands is after the mark, so the push it rings names it.
    pub fn set_conn_push_away(&self, user_id: UserId, conn_id: u64, away: bool) -> bool {
        let mark = self.web_push_seq.load(Ordering::Relaxed);
        let sid = {
            let Some(mut sessions) = self.sessions.get_mut(&user_id) else { return false };
            let Some(s) = sessions.iter_mut().find(|s| s.conn_id == conn_id) else { return false };
            if s.delivery {
                return false;
            }
            s.push_reported = true;
            if s.push_away == away {
                return false;
            }
            s.push_away = away;
            s.sid.clone()
        }; // the shard lock is released here: note_sid_away reads `sessions`
        if away {
            self.note_sid_away(user_id, &sid, mark);
        }
        true
    }

    /// `SetPushAway { away: true, carried: true }`: the first report on a new
    /// connection of a page that was ALREADY away before it existed (a phone
    /// in the background whose network changed, so its socket reconnected).
    /// The connection goes away exactly as `set_conn_push_away` would take it,
    /// but its browser's away mark is left alone: the page was never on
    /// screen in between, so this is no departure. Moving the mark would bury
    /// what arrived during the earlier stretch and was not yet named, and a
    /// fresh mark would read as a return (`wake::sender::back_since_push`)
    /// and undo the coalescing. Only as the connection's FIRST report: after
    /// any other, it has been heard on screen, so a `carried` then is taken as
    /// the plain departure it is (`set_conn_push_away`). Returns whether
    /// anything changed.
    pub fn carry_conn_push_away(&self, user_id: UserId, conn_id: u64) -> bool {
        let first = {
            let Some(mut sessions) = self.sessions.get_mut(&user_id) else { return false };
            let Some(s) = sessions.iter_mut().find(|s| s.conn_id == conn_id) else { return false };
            if s.delivery {
                return false;
            }
            let first = !s.push_reported;
            if first {
                s.push_reported = true;
                if s.push_away {
                    return false;
                }
                s.push_away = true;
            }
            first
        }; // the shard lock is released before set_conn_push_away takes it again
        first || self.set_conn_push_away(user_id, conn_id, true)
    }

    /// What subscription `sub_id` (the browser holding session `sid`) has not
    /// been told about yet, oldest first, and mark it told. No message while
    /// that browser is present (`sid_is_present`), nor one from before it last
    /// went away (`web_push_away_mark`): the app on screen had it already.
    ///
    /// A `ConversationRead` is answered against the cursor alone, present or
    /// not (src/read_elsewhere.rs): it closes what this worker showed at an
    /// EARLIER wake, and that stays up through a stretch on screen, whose page
    /// hears only the reads made while it is open. Floored by the away mark,
    /// a read made before the page was last opened was never answered, and
    /// what it should have closed stayed up for good. Every read answered is
    /// newer than any message the worker showed before (each of those is at
    /// or under the cursor), so it can close nothing it should not.
    pub fn web_push_unseen(&self, user_id: UserId, sub_id: i64, sid: &str) -> Vec<ServerMessage> {
        let (newest, frames) = match self.web_push_log.get(&user_id) {
            Some(q) => (
                q.back().map(|(s, _, _)| *s).unwrap_or(0),
                q.iter()
                    .filter(|(_, at, _)| at.elapsed() < Self::UNDELIVERED_TTL)
                    .map(|(s, _, m)| (*s, m.clone()))
                    .collect::<Vec<_>>(),
            ),
            None => (0, Vec::new()),
        };
        let told = self.web_push_cursor.get(&sub_id).map(|c| c.0).unwrap_or(0);
        let away = self.web_push_away_mark(sid);
        let floor = told.max(away);
        let present = self.sid_is_present(user_id, sid);
        let out = frames
            .into_iter()
            .filter(|(s, m)| match m {
                ServerMessage::ConversationRead { .. } => *s > told,
                _ => !present && *s > floor,
            })
            .map(|(_, m)| m)
            .collect();
        if self.web_push_cursor.len() > Self::WEB_PUSH_PRUNE_ABOVE {
            self.web_push_cursor.retain(|_, (_, at)| at.elapsed() < Self::UNDELIVERED_TTL);
        }
        self.web_push_cursor.insert(sub_id, (newest.max(told), Instant::now()));
        out
    }

    /// Take every still-fresh parked frame for `user_id`.
    pub fn drain_undelivered(&self, user_id: UserId) -> Vec<ServerMessage> {
        let Some((_, q)) = self.undelivered.remove(&user_id) else {
            return Vec::new();
        };
        q.into_iter()
            .filter(|(at, _)| at.elapsed() < Self::UNDELIVERED_TTL)
            .map(|(_, m)| m)
            .collect()
    }
}

#[cfg(test)]
mod client_ip_tests {
    use super::{client_ip_with_policy, peer_is_trusted_proxy};
    use axum::http::HeaderMap;
    use std::net::SocketAddr;

    /// A directly-exposed socket: the peer IS the client (BIND_ADDR=0.0.0.0).
    fn direct() -> SocketAddr {
        "203.0.113.9:4000".parse().unwrap()
    }
    /// The documented topology: Caddy/nginx proxying to the loopback listener.
    fn behind_proxy() -> SocketAddr {
        "127.0.0.1:54321".parse().unwrap()
    }

    #[test]
    fn direct_peer_ignores_every_forwarded_header() {
        // THE ATTACK this gate exists to stop: one header per request minted a
        // fresh rate-limit bucket, nullifying the 5/s auth and 50/s API limits.
        let mut h = HeaderMap::new();
        h.insert("cf-connecting-ip", "198.51.100.7".parse().unwrap());
        h.insert("x-forwarded-for", "1.2.3.4".parse().unwrap());
        h.insert("x-real-ip", "192.0.2.55".parse().unwrap());
        assert_eq!(
            client_ip_with_policy(&h, direct(), false),
            direct().ip(),
            "a directly-exposed peer must be keyed on its socket address"
        );
    }

    #[test]
    fn proxied_peer_honours_leftmost_xff() {
        // POSITIVE CONTROL for the test above: the same headers ARE honoured
        // when something vouches for them, so `direct_peer_ignores_*` is proving
        // the gate works rather than that the rig never reads a header at all.
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-for", "5.6.7.8, 9.9.9.9".parse().unwrap());
        assert_eq!(
            client_ip_with_policy(&h, behind_proxy(), false).to_string(),
            "5.6.7.8"
        );

        let mut r = HeaderMap::new();
        r.insert("x-real-ip", "192.0.2.55".parse().unwrap());
        assert_eq!(
            client_ip_with_policy(&r, behind_proxy(), false).to_string(),
            "192.0.2.55"
        );
    }

    #[test]
    fn cf_header_needs_the_operator_opt_in() {
        let mut h = HeaderMap::new();
        h.insert("cf-connecting-ip", "198.51.100.7".parse().unwrap());
        // Off by default, even from a proxy: neither shipped config strips it,
        // so the value reaching us is still the client's own.
        assert_eq!(
            client_ip_with_policy(&h, behind_proxy(), false),
            behind_proxy().ip()
        );
        // On when the operator asserts a Cloudflare front door. The peer there is
        // a PUBLIC Cloudflare address, so this must not depend on a private peer.
        assert_eq!(
            client_ip_with_policy(&h, direct(), true).to_string(),
            "198.51.100.7"
        );
    }

    #[test]
    fn garbage_headers_do_not_panic_and_fall_through() {
        // An UNPARSEABLE XFF must degrade to the peer, NOT slide over to
        // X-Real-IP. The proxy set XFF; if its value is garbage, trusting a
        // second header it did not sanitise hands the bucket key back to the
        // client (X-Real-IP passes through Caddy verbatim unless stripped).
        // Fail-shared (everyone behind the proxy in one bucket) over
        // fail-open (a fresh client-chosen bucket per request).
        let mut h = HeaderMap::new();
        h.insert("cf-connecting-ip", "not-an-ip".parse().unwrap());
        h.insert("x-forwarded-for", "also-not-an-ip".parse().unwrap());
        h.insert("x-real-ip", "192.0.2.55".parse().unwrap());
        assert_eq!(
            client_ip_with_policy(&h, behind_proxy(), true),
            behind_proxy().ip()
        );
        let empty = HeaderMap::new();
        assert_eq!(
            client_ip_with_policy(&empty, behind_proxy(), true),
            behind_proxy().ip()
        );
    }

    #[test]
    fn x_real_ip_only_when_xff_is_absent() {
        // The positive control for the test above: X-Real-IP IS honoured from
        // a trusted proxy when X-Forwarded-For is genuinely absent (a proxy
        // that only sets X-Real-IP). Without this, the garbage-XFF assertion
        // could pass because X-Real-IP was never consulted at all.
        let mut h = HeaderMap::new();
        h.insert("x-real-ip", "192.0.2.55".parse().unwrap());
        assert_eq!(
            client_ip_with_policy(&h, behind_proxy(), false).to_string(),
            "192.0.2.55"
        );
        // And the pair: once XFF appears with a usable entry, it wins.
        h.insert("x-forwarded-for", "198.51.100.7".parse().unwrap());
        assert_eq!(
            client_ip_with_policy(&h, behind_proxy(), false).to_string(),
            "198.51.100.7"
        );
    }

    #[test]
    fn trusted_proxy_classification() {
        for ip in [
            "127.0.0.1",
            "10.1.2.3",
            "192.168.0.5",
            "172.16.0.1",
            "169.254.1.1",
            "::1",
            "fd00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
        ] {
            assert!(
                peer_is_trusted_proxy(ip.parse().unwrap()),
                "{ip} should be treated as a local reverse proxy"
            );
        }
        for ip in [
            "203.0.113.9",
            "8.8.8.8",
            "172.32.0.1", // just outside 172.16/12
            "2606:4700::1",
            "::ffff:203.0.113.9",
        ] {
            assert!(
                !peer_is_trusted_proxy(ip.parse().unwrap()),
                "{ip} is a public peer and must not be trusted to forward"
            );
        }
    }
}

#[cfg(test)]
mod crash_resistance_tests {
    use super::*;
    use crate::protocol::ServerMessage;

    /// Build an AppState WITHOUT touching a database. connect_lazy never opens a
    /// connection, so the session/room bookkeeping (which is all in-memory) is
    /// testable in isolation.
    fn test_state() -> Arc<AppState> {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/does_not_connect")
            .expect("lazy pool");
        AppState::new(pool, "test-secret".into(), None, std::sync::Arc::new(crate::wake::NullWake))
    }

    /// The login-backoff map is bounded, and being full must not switch the
    /// throttle OFF for a name the attacker has not already inserted.
    ///
    /// Refusing new keys when full was fail-open on a counter whose keys an
    /// unauthenticated caller chooses: flood it with throwaway names and the
    /// account actually under attack records no failures and accrues no delay.
    /// The bound is kept by EVICTING the oldest entry instead.
    #[tokio::test]
    async fn full_login_failure_map_evicts_rather_than_stopping_the_throttle() {
        let state = test_state();
        for i in 0..MAX_TRACKED_LOGIN_FAILURES {
            state.record_login_failure(&format!("filler-{i}"));
        }
        assert_eq!(
            state.login_failures.len(),
            MAX_TRACKED_LOGIN_FAILURES,
            "precondition: the map should be exactly at its ceiling"
        );

        // The attacked account, seen for the first time while the map is full.
        for _ in 0..10 {
            state.record_login_failure("victim");
        }

        assert!(
            state.login_failures.contains_key("victim"),
            "a fresh username must still be tracked when the map is full"
        );
        assert!(
            !state.login_backoff_delay("victim").is_zero(),
            "and must therefore accrue backoff after repeated failures"
        );
        assert!(
            state.login_failures.len() <= MAX_TRACKED_LOGIN_FAILURES,
            "eviction must keep the memory bound the ceiling exists for"
        );
    }

    /// The presence split. Every assertion here maps to a shipped bug: a
    /// phone's permanent delivery socket made its user permanently "online"
    /// to friends, suppressed the real client's own online announce, and
    /// counted as a "device" for file-transfer deliverability.
    #[tokio::test]
    async fn delivery_sessions_are_invisible_to_presence() {
        let state = test_state();
        let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
        let (_, first, _) = state.register_session(1, "u".into(), tx, true, None, String::new());
        assert!(!first, "a delivery socket must never announce the user online");
        assert!(
            !state.is_user_visibly_online(1),
            "a user whose only session is their phone's delivery socket is not online"
        );
        assert_eq!(state.visible_session_count(1), 0);

        // POSITIVE CONTROL, and the suppression half: the first REAL client
        // arriving alongside the delivery socket must still announce.
        let (tx2, _rx2) = mpsc::channel::<ServerMessage>(8);
        let (_, first2, _) = state.register_session(1, "u".into(), tx2, false, None, String::new());
        assert!(first2, "the delivery socket must not eat the real client's announce");
        assert!(state.is_user_visibly_online(1));
        assert_eq!(state.visible_session_count(1), 1);

        // A second real client is NOT first — unchanged semantics.
        let (tx3, _rx3) = mpsc::channel::<ServerMessage>(8);
        let (_, first3, _) = state.register_session(1, "u".into(), tx3, false, None, String::new());
        assert!(!first3);
    }

    #[tokio::test]
    async fn a_claimed_device_id_is_killable_but_never_attested() {
        let state = test_state();
        let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
        state.register_session(2, "u".into(), tx, true, Some("dev-abc".into()), String::new());
        // "Sign out this device" reaches the delivery socket via the CLAIM —
        // it never attests (the signing key lives in the WebView).
        assert_eq!(state.kill_device_sessions(2, "dev-abc"), 1);
        // And the claim must not have leaked into the attested field.
        let attested = state
            .sessions
            .get(&2)
            .map(|v| v.iter().any(|s| s.device_id.is_some()))
            .unwrap_or(false);
        assert!(!attested, "a claim is not an attestation");
    }

    #[tokio::test]
    async fn undelivered_queue_caps_and_drains_once() {
        let state = test_state();
        for i in 0..40 {
            state.enqueue_undelivered(3, ServerMessage::MessageDeleted {
                channel_id: 1,
                message_id: format!("m{i}"),
            });
        }
        let drained = state.drain_undelivered(3);
        assert_eq!(drained.len(), 32, "cap must drop-oldest, not grow unbounded");
        // Oldest were dropped: the first surviving frame is m8.
        match &drained[0] {
            ServerMessage::MessageDeleted { message_id, .. } => assert_eq!(message_id, "m8"),
            other => panic!("unexpected frame {other:?}"),
        }
        // A drain is a TAKE: the doorbell's frames must not replay on the
        // next reconnect.
        assert!(state.drain_undelivered(3).is_empty());
    }

    #[tokio::test]
    async fn sessions_per_user_are_capped() {
        let state = test_state();
        // Open far more connections than the cap for one user.
        for _ in 0..50 {
            let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
            state.register_session(7, "mallory".into(), tx, false, None, String::new());
        }
        let live = state.sessions.get(&7).map(|v| v.len()).unwrap_or(0);
        assert!(live <= 10, "sessions per user must be capped, got {live}");
    }

    /// Unclean disconnect of a streaming user's last in-room connection must
    /// report the media state they held, so ws.rs can broadcast the *Stopped
    /// events the dead client never sent (stale-peer / ghost-roster producer).
    #[tokio::test]
    async fn unclean_disconnect_reports_held_media_state() {
        let state = test_state();
        let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
        let (conn_id, _first, _) = state.register_session(1, "streamer".into(), tx, false, None, String::new());

        let mut room = Room::new("voice:v1".into(), "voice:v1".into());
        room.add_member(1, conn_id);
        room.set_media(MediaKind::Stream, 1, conn_id, true);
        room.set_media(MediaKind::ScreenShare, 1, conn_id, true);
        state.rooms.insert("voice:v1".into(), room);

        let (fully_offline, vacated) = state.unregister_session(1, conn_id);
        assert!(fully_offline);
        assert_eq!(vacated.len(), 1);
        assert_eq!(vacated[0].room_id, "voice:v1");
        assert!(vacated[0].was_streamer);
        assert!(vacated[0].was_screen_sharer);
        assert!(!vacated[0].was_camera_user);
        assert!(vacated[0].fully_left);
    }

    /// Multi-device refcounting: while ANOTHER of the user's connections is
    /// still joined to the room, a device death must not vacate it (and so
    /// must not trigger any Stopped broadcast) — the user is still there.
    #[tokio::test]
    async fn other_device_in_room_prevents_vacate() {
        let state = test_state();
        let (tx1, _rx1) = mpsc::channel::<ServerMessage>(8);
        let (tx2, _rx2) = mpsc::channel::<ServerMessage>(8);
        let (conn1, _, _) = state.register_session(2, "dual".into(), tx1, false, None, String::new());
        let (conn2, _, _) = state.register_session(2, "dual".into(), tx2, false, None, String::new());

        let mut room = Room::new("voice:v2".into(), "voice:v2".into());
        room.add_member(2, conn1);
        room.add_member(2, conn2);
        // BOTH connections hold the stream, as a genuine second device would.
        room.set_media(MediaKind::Stream, 2, conn1, true);
        room.set_media(MediaKind::Stream, 2, conn2, true);
        state.rooms.insert("voice:v2".into(), room);

        let (fully_offline, vacated) = state.unregister_session(2, conn1);
        assert!(!fully_offline);
        assert!(
            vacated.is_empty(),
            "room with a surviving connection must not be vacated"
        );
        let room = state.rooms.get("voice:v2").expect("room kept");
        assert!(room.members.contains(&2));
        assert!(room.streamers.contains(&2));
    }

    /// A second device that is NOT in the room doesn't stop the vacate: the
    /// dying device was the user's only presence there, so the streamer flag
    /// must be reported even though the user stays online elsewhere.
    #[tokio::test]
    async fn online_elsewhere_still_vacates_room() {
        let state = test_state();
        let (tx1, _rx1) = mpsc::channel::<ServerMessage>(8);
        let (tx2, _rx2) = mpsc::channel::<ServerMessage>(8);
        let (conn1, _, _) = state.register_session(3, "roamer".into(), tx1, false, None, String::new());
        let (_conn2, _, _) = state.register_session(3, "roamer".into(), tx2, false, None, String::new());

        let mut room = Room::new("voice:v3".into(), "voice:v3".into());
        room.add_member(3, conn1);
        room.set_media(MediaKind::Stream, 3, conn1, true);
        state.rooms.insert("voice:v3".into(), room);

        let (fully_offline, vacated) = state.unregister_session(3, conn1);
        assert!(!fully_offline, "user still online on the other device");
        assert_eq!(vacated.len(), 1);
        assert!(vacated[0].was_streamer);
    }

    /// THE RECONNECT CASE. A client replays JoinRoom for every remembered room
    /// when its socket comes back, so while the dead connection is still being
    /// reaped the user is in the room TWICE. Media must still be released —
    /// the user-level "are they still a member?" check swallowed it, so no
    /// ScreenShareStopped was ever sent and viewers kept a frozen tile while
    /// `screen_sharers` kept replaying a bogus share to later joiners.
    #[tokio::test]
    async fn reconnect_releases_the_dead_connections_media() {
        let state = test_state();
        let (tx1, _rx1) = mpsc::channel::<ServerMessage>(8);
        let (tx2, _rx2) = mpsc::channel::<ServerMessage>(8);
        let (old_conn, _, _) = state.register_session(4, "resharer".into(), tx1, false, None, String::new());
        let (new_conn, _, _) = state.register_session(4, "resharer".into(), tx2, false, None, String::new());

        let mut room = Room::new("voice:v4".into(), "voice:v4".into());
        room.add_member(4, old_conn);
        room.set_media(MediaKind::ScreenShare, 4, old_conn, true);
        room.add_member(4, new_conn); // the reconnect re-joins before the reap
        state.rooms.insert("voice:v4".into(), room);

        let (fully_offline, vacated) = state.unregister_session(4, old_conn);

        assert!(!fully_offline, "the new connection keeps the user online");
        assert_eq!(
            vacated.len(),
            1,
            "the dead connection's media must be reported"
        );
        assert!(vacated[0].was_screen_sharer);
        assert!(
            !vacated[0].fully_left,
            "the user is still in the room via the new connection — no UserLeft"
        );
        let room = state.rooms.get("voice:v4").expect("room kept");
        assert!(
            room.members.contains(&4),
            "still a member via the new connection"
        );
        assert!(
            !room.screen_sharers.contains(&4),
            "the stale share must be gone, or it replays to everyone who joins later"
        );
    }

    /// THE RECONNECT CASE FOR VOICE, for a client that does NOT re-announce
    /// (anything older than 0.6.10, and any 0.6.10+ client whose one-shot
    /// re-claim was lost or rejected). The dead connection is the only holder of
    /// the user's voice presence while the fresh connection is already in the
    /// room. Releasing it would broadcast StreamStopped at a user who is plainly
    /// still in voice — every peer drops them from the roster and tears down
    /// their audio, permanently in an SFU room. The claim must be inherited by
    /// the surviving connection instead, and must still fire when that one goes.
    #[tokio::test]
    async fn reconnect_without_reannounce_keeps_voice_presence() {
        let state = test_state();
        let (tx1, _rx1) = mpsc::channel::<ServerMessage>(8);
        let (tx2, _rx2) = mpsc::channel::<ServerMessage>(8);
        let (old_conn, _, _) = state.register_session(6, "blipper".into(), tx1, false, None, String::new());
        let (new_conn, _, _) = state.register_session(6, "blipper".into(), tx2, false, None, String::new());

        let mut room = Room::new("voice:v6".into(), "voice:v6".into());
        room.add_member(6, old_conn);
        room.set_media(MediaKind::Stream, 6, old_conn, true);
        // The reconnect replays JoinRoom only — no StartStream. This is exactly
        // what a 0.6.9 client does, and the half-open-socket timing (client
        // reconnects at 45 s, reap at 75 s) makes it the dominant ordering.
        room.add_member(6, new_conn);
        state.rooms.insert("voice:v6".into(), room);

        let (fully_offline, vacated) = state.unregister_session(6, old_conn);

        assert!(!fully_offline, "the new connection keeps the user online");
        assert!(
            !vacated.iter().any(|v| v.was_streamer),
            "must NOT announce StreamStopped for a user still in the room"
        );
        {
            let room = state.rooms.get("voice:v6").expect("room kept");
            assert!(
                room.streamers.contains(&6),
                "voice presence must survive the reap of the connection that held it"
            );
            assert_eq!(
                room.streamer_conns
                    .get(&6)
                    .map(|c| c.iter().copied().collect::<Vec<_>>()),
                Some(vec![new_conn]),
                "the claim must move to the surviving connection, not linger on the dead one"
            );
        }

        // And the inherited claim must still resolve: when the surviving
        // connection goes, this IS a real departure and peers must be told.
        let (fully_offline, vacated) = state.unregister_session(6, new_conn);
        assert!(fully_offline);
        assert_eq!(vacated.len(), 1);
        assert!(
            vacated[0].was_streamer,
            "the inherited claim must still fire on a real leave"
        );
        assert!(vacated[0].fully_left);
    }

    /// The exemption is voice-presence ONLY. Screen share is the bug the
    /// per-connection work exists for: an inherited share claim is a frozen
    /// ghost tile plus a `screen_sharers` entry replayed to later joiners.
    #[tokio::test]
    async fn share_and_camera_are_not_inherited_on_reconnect() {
        let mut room = Room::new("voice:v7".into(), "voice:v7".into());
        room.add_member(7, 200);
        room.set_media(MediaKind::Stream, 7, 200, true);
        room.set_media(MediaKind::ScreenShare, 7, 200, true);
        room.set_media(MediaKind::Camera, 7, 200, true);
        room.add_member(7, 201); // reconnect, no re-announce

        let released = room.remove_member_conn(7, 200);
        assert!(!released.streamer, "voice presence is inherited");
        assert!(released.screen_sharer, "a dead share must be torn down");
        assert!(released.camera_user, "a dead camera must be torn down");
        assert!(!room.screen_sharers.contains(&7));
        assert!(!room.camera_users.contains(&7));
        assert!(room.streamers.contains(&7));
    }

    /// An explicit stop clears every connection of that user, so the derived
    /// view always agrees with the unconditional *Stopped broadcast — and a
    /// later reap of a stale connection must not re-report it as a second stop.
    ///
    /// This is the PRE-EXISTING behaviour, kept deliberately: the server has no
    /// way to tell a live second device from a half-open socket (both are
    /// registered sessions), and scoping the stop per connection would swallow
    /// it for up to the idle timeout after any reconnect. See Room::clear_media
    /// for the known two-devices-in-one-room limitation this leaves in place.
    #[tokio::test]
    async fn explicit_stop_clears_the_user_and_reap_reports_nothing_further() {
        let mut room = Room::new("voice:v5".into(), "voice:v5".into());
        room.add_member(5, 100);
        room.add_member(5, 101);
        room.set_media(MediaKind::Stream, 5, 100, true);
        room.set_media(MediaKind::Stream, 5, 101, true);
        assert!(room.streamers.contains(&5));

        room.clear_media(MediaKind::Stream, 5);
        assert!(
            !room.streamers.contains(&5),
            "state must match the broadcast"
        );

        // A stale connection reaped afterwards must not fire a duplicate.
        let released = room.remove_member_conn(5, 100);
        assert!(
            !released.streamer,
            "already stopped — no duplicate StreamStopped"
        );
        let released = room.remove_member_conn(5, 101);
        assert!(!released.streamer);
    }

    #[tokio::test]
    async fn slow_consumer_drops_instead_of_buffering_unbounded() {
        let state = test_state();
        // Register a session but NEVER drain its receiver (a client that stopped
        // reading its socket). Keep _rx alive so the channel isn't closed.
        let (tx, _rx) = mpsc::channel::<ServerMessage>(4);
        state.register_session(9, "slow".into(), tx, false, None, String::new());
        // Push far more than the channel capacity.
        let mut delivered = 0;
        for _ in 0..1000 {
            if state.send_to_user(9, ServerMessage::Pong) {
                delivered += 1;
            }
        }
        // A bounded channel accepts at most its capacity before try_send fails,
        // so the vast majority are dropped rather than buffered without limit.
        assert!(
            delivered <= 4,
            "bounded channel must drop past capacity, delivered {delivered}"
        );
    }

    // --- Peer-to-peer file transfer registry --------------------------------
    // The registry is what authorizes transfer signalling after the one-off DM
    // check, so its membership rules are a security boundary, not bookkeeping.

    fn transfer(from: UserId, to: UserId, accepted: bool) -> FileTransfer {
        FileTransfer {
            from,
            to,
            accepted,
            touched_at: Instant::now(),
            from_conn: 1,
            to_conn: None,
            parked_offer: None,
            hidden_target: false,
        }
    }

    /// Sending a file to your OWN account: both legs are the same user id, so
    /// routing must fall back to CONNECTION ids or each device receives its own
    /// SDP offer back and both ends fail to connect.
    #[tokio::test]
    async fn self_transfer_routes_by_connection_not_user() {
        let mut t = transfer(7, 7, false);
        t.from_conn = 100;
        assert!(t.is_self_transfer());
        // Before the other device accepts there is nowhere to route a reply.
        assert_eq!(t.opposite_conn(100), None);
        // Once accepted, each leg resolves to the OTHER socket.
        t.to_conn = Some(200);
        assert_eq!(
            t.opposite_conn(100),
            Some(200),
            "offering device -> accepting device"
        );
        assert_eq!(
            t.opposite_conn(200),
            Some(100),
            "accepting device -> offering device"
        );
        // peer_of still answers the same user, which is exactly why the
        // connection pin is needed.
        assert_eq!(t.peer_of(7), Some(7));
    }

    #[tokio::test]
    async fn two_party_transfers_never_use_connection_pinning() {
        let mut t = transfer(1, 2, true);
        t.from_conn = 100;
        t.to_conn = Some(200);
        assert!(!t.is_self_transfer());
        // None means "route by user id", the normal path.
        assert_eq!(t.opposite_conn(100), None);
        assert_eq!(t.opposite_conn(200), None);
    }

    #[tokio::test]
    async fn transfer_routes_only_between_its_two_parties() {
        let t = transfer(1, 2, true);
        assert_eq!(
            t.peer_of(1),
            Some(2),
            "sender's messages go to the recipient"
        );
        assert_eq!(
            t.peer_of(2),
            Some(1),
            "recipient's messages go to the sender"
        );
        // A third party naming someone else's transfer id gets nothing: no
        // peer to route to, so the handler refuses rather than relaying.
        assert_eq!(t.peer_of(3), None, "an outsider must not be able to signal");
        assert!(t.involves(1) && t.involves(2) && !t.involves(3));
    }

    /// A transfer between two OTHER people must not become a channel a third
    /// user can inject into by guessing or reusing the id.
    #[tokio::test]
    async fn outsider_cannot_join_someone_elses_transfer() {
        let state = test_state();
        state
            .file_transfers
            .insert("abcd1234".into(), transfer(1, 2, true));
        let entry = state.file_transfers.get("abcd1234").expect("registered");
        assert!(!entry.involves(99));
        assert_eq!(entry.peer_of(99), None);
    }

    /// A sender who crashes mid-transfer must not stay counted against the
    /// per-user cap: the count is over registry entries, so eight abandoned
    /// transfers would refuse every later offer until the 6-hour idle TTL.
    #[tokio::test]
    async fn transfers_are_released_when_the_user_goes_fully_offline() {
        let state = test_state();
        let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
        let (conn, _, _) = state.register_session(21, "sender".into(), tx, false, None, String::new());
        state
            .file_transfers
            .insert("xfer-a1b2c3d4".into(), transfer(21, 22, true));
        state
            .file_transfers
            .insert("other-party99".into(), transfer(30, 31, true));

        let (fully_offline, _) = state.unregister_session(21, conn);
        assert!(fully_offline);
        assert!(
            !state.file_transfers.contains_key("xfer-a1b2c3d4"),
            "a fully-offline user's transfers must not keep occupying their cap"
        );
        assert!(
            state.file_transfers.contains_key("other-party99"),
            "other people's transfers must be untouched"
        );
    }

    /// A second device keeps the user online, so their transfers must survive.
    #[tokio::test]
    async fn transfers_survive_while_another_device_is_still_connected() {
        let state = test_state();
        let (tx1, _rx1) = mpsc::channel::<ServerMessage>(8);
        let (tx2, _rx2) = mpsc::channel::<ServerMessage>(8);
        let (conn1, _, _) = state.register_session(23, "dual".into(), tx1, false, None, String::new());
        let (_conn2, _, _) = state.register_session(23, "dual".into(), tx2, false, None, String::new());
        state
            .file_transfers
            .insert("stillrunning1".into(), transfer(23, 24, true));

        let (fully_offline, _) = state.unregister_session(23, conn1);
        assert!(!fully_offline);
        assert!(
            state.file_transfers.contains_key("stillrunning1"),
            "one device disconnecting must not kill a transfer the other carries"
        );
    }

    /// A reject reason is arbitrary text from another user. Capping it with a
    /// BYTE index panics unless that index is a char boundary — and a panic in
    /// handle_message unwinds the socket task, skipping the disconnect cleanup
    /// that lives after the receive loop. The session and its room memberships
    /// would be left behind permanently: a ghost that still shows online and
    /// can still hold a screen-share claim.
    #[tokio::test]
    async fn reject_reasons_are_capped_without_splitting_a_character() {
        // 3-byte characters: the 120-byte cap lands mid-character.
        let euro = "\u{20ac}".repeat(60);
        let out = crate::ws::truncate_reason_for_test(&format!("a{euro}"));
        assert!(
            out.len() <= 120,
            "must respect the byte cap, got {}",
            out.len()
        );

        // 4-byte characters, cap inside a surrogate-pair-sized sequence.
        let emoji = "\u{1f4a5}".repeat(40);
        assert!(crate::ws::truncate_reason_for_test(&emoji).len() <= 120);

        // Short strings pass through untouched.
        assert_eq!(crate::ws::truncate_reason_for_test("nope"), "nope");

        // And the result is still valid UTF-8 by construction (it is a String).
        let mixed = format!("{}{}", "ok ", "\u{4f60}".repeat(80));
        let capped = crate::ws::truncate_reason_for_test(&mixed);
        assert!(capped.len() <= 120);
        assert!(mixed.starts_with(&capped), "must be a prefix, not mangled");
    }

    /// Unanswered offers are reaped fast; a running transfer may legitimately
    /// take hours over a domestic uplink and must NOT be swept out from under
    /// itself. Both are bounded, so an abandoned transfer can never pin the
    /// per-user cap for the process lifetime.
    #[tokio::test]
    async fn stale_offers_are_reaped_but_live_transfers_survive() {
        let state = test_state();
        // NOW, not a rewound past. `Instant::now() - 10min` panics outright on a
        // machine booted more recently than that, which is exactly what happened
        // the morning after the Wake-on-LAN work left this box with nine minutes
        // of uptime. The gap is created by shifting `now` FORWARD below, which
        // cannot underflow.
        let old = Instant::now();
        // Offered 10 minutes ago and never answered -> past the 2 min offer TTL.
        state.file_transfers.insert(
            "staleoffer1".into(),
            FileTransfer {
                from: 1,
                to: 2,
                accepted: false,
                touched_at: old,
                from_conn: 1,
                to_conn: None,
                parked_offer: None,
                hidden_target: false,
            },
        );
        // Accepted and active 10 minutes ago -> well inside the idle TTL.
        state.file_transfers.insert(
            "liverunning".into(),
            FileTransfer {
                from: 1,
                to: 3,
                accepted: true,
                touched_at: old,
                from_conn: 1,
                to_conn: Some(2),
                parked_offer: None,
                hidden_target: false,
            },
        );
        // Ten minutes after both were touched: past the 2-minute offer TTL,
        // well inside the idle TTL an accepted transfer gets.
        crate::ws::reap_stale_transfers_at(&state, old + std::time::Duration::from_secs(10 * 60));
        assert!(
            !state.file_transfers.contains_key("staleoffer1"),
            "an offer nobody answered must not linger"
        );
        assert!(
            state.file_transfers.contains_key("liverunning"),
            "a long-running accepted transfer must never be reaped as stale"
        );
    }

    // --- Parked offers ------------------------------------------------------
    // An offer whose target had no qualifying socket is HELD and delivered by
    // deliver_parked_offers when one appears. These pin the qualifying rules:
    // never back to the offering socket, only to the named device when pinned,
    // exactly once, and never for a sender whose own socket has since died
    // (the file bytes live in that tab).

    fn parked_payload(dev: Option<&str>) -> ParkedOffer {
        ParkedOffer {
            from_username: "me".into(),
            name: "f.bin".into(),
            size: 8,
            mime: "application/octet-stream".into(),
            sha256: "ab".repeat(32),
            target_device: dev.map(String::from),
            auth: None,
            auth_v: None,
            fp: None,
            ts: None,
        }
    }

    fn park(state: &AppState, id: &str, from: UserId, to: UserId, from_conn: u64, dev: Option<&str>) {
        state.file_transfers.insert(
            id.into(),
            FileTransfer {
                from,
                to,
                accepted: false,
                touched_at: Instant::now(),
                from_conn,
                to_conn: None,
                parked_offer: Some(parked_payload(dev)),
                hidden_target: false,
            },
        );
    }

    #[tokio::test]
    async fn parked_self_offer_reaches_the_second_device_exactly_once() {
        let state = test_state();
        let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
        let (sender_conn, _, _) = state.register_session(1, "me".into(), tx, false, None, String::new());
        park(&state, "parked1", 1, 1, sender_conn, None);

        // The offering socket itself must never collect the offer — that is
        // the dial-a-channel-to-yourself hazard.
        assert!(
            state.deliver_parked_offers(1, sender_conn, |_| true).offers.is_empty(),
            "the offering socket must not be offered its own file"
        );

        let (tx2, _rx2) = mpsc::channel::<ServerMessage>(8);
        let (second_conn, _, _) = state.register_session(1, "me".into(), tx2, false, None, String::new());
        let delivered = state.deliver_parked_offers(1, second_conn, |_| true);
        assert_eq!(delivered.offers.len(), 1, "the second device collects the parked offer");
        assert!(
            matches!(&delivered.offers[0], ServerMessage::FileOffered { transfer_id, .. } if transfer_id == "parked1"),
            "the delivered message is the held offer"
        );
        // The sender is told the wait ended — their card was explaining a
        // parked offer, and silence would leave it lying.
        assert!(
            delivered.sender_notes.iter().any(|(u, m)| *u == 1
                && matches!(m, ServerMessage::FileParked { transfer_id, .. } if transfer_id == "parked1")),
            "delivery must notify the sender"
        );
        // Delivered-once: the payload is consumed, the record stays for accept.
        assert!(
            state.deliver_parked_offers(1, second_conn, |_| true).offers.is_empty(),
            "a delivered offer must not be re-delivered"
        );
        assert!(
            state.file_transfers.contains_key("parked1"),
            "delivery must not remove the transfer record itself"
        );
    }

    #[tokio::test]
    async fn parked_offer_from_a_dead_sender_socket_is_dropped() {
        let state = test_state();
        // from_conn 999 was never registered — the offering tab is gone, and
        // with it the file bytes; nothing can honour an accept.
        park(&state, "orphan1", 1, 2, 999, None);
        let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
        let (conn, _, _) = state.register_session(2, "them".into(), tx, false, None, String::new());
        let delivery = state.deliver_parked_offers(2, conn, |_| true);
        assert!(
            delivery.offers.is_empty(),
            "nothing to deliver for a transfer whose sender tab died"
        );
        assert!(
            !state.file_transfers.contains_key("orphan1"),
            "the unfulfillable record is dropped, not left to the reaper"
        );
        // The SENDER is told — a silent drop stranded their card on
        // "waiting" forever, with the record gone no TTL notice ever came.
        assert!(
            delivery.sender_notes.iter().any(|(u, m)| *u == 1
                && matches!(m, ServerMessage::FileCancelled { transfer_id, .. } if transfer_id == "orphan1")),
            "the sender must be told their offer died with their old socket"
        );
    }

    #[tokio::test]
    async fn device_pinned_offer_waits_for_the_named_device_to_attest() {
        let state = test_state();
        let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
        let (sender_conn, _, _) = state.register_session(1, "me".into(), tx, false, None, String::new());
        park(&state, "pinned1", 1, 1, sender_conn, Some("dev-laptop"));

        let (tx2, _rx2) = mpsc::channel::<ServerMessage>(8);
        let (second_conn, _, _) = state.register_session(1, "me".into(), tx2, false, None, String::new());
        // Connected but not yet attested: the pin cannot match.
        assert!(
            state.deliver_parked_offers(1, second_conn, |_| true).offers.is_empty(),
            "a device-pinned offer must wait for the device id"
        );
        // The WRONG device attesting must not collect it either.
        state.attest_device(1, second_conn, "dev-phone".into());
        assert!(
            state.deliver_parked_offers(1, second_conn, |_| true).offers.is_empty(),
            "a different device must not collect a pinned offer"
        );
        state.attest_device(1, second_conn, "dev-laptop".into());
        assert_eq!(
            state.deliver_parked_offers(1, second_conn, |_| true).offers.len(),
            1,
            "the named device collects the offer once attested"
        );
    }

    #[tokio::test]
    async fn a_reconnected_offering_device_is_not_offered_its_own_file() {
        // Self-transfer hazard beyond conn identity: the offering DEVICE
        // reconnects with a NEW conn while its old socket lingers registered.
        // Conn ids differ, the old conn is still "live" — only the attested
        // device id can say this is the same physical machine.
        let state = test_state();
        let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
        let (old_conn, _, _) = state.register_session(1, "me".into(), tx, false, None, String::new());
        state.attest_device(1, old_conn, "dev-pc".into());
        park(&state, "selfdup1", 1, 1, old_conn, None);

        let (tx2, _rx2) = mpsc::channel::<ServerMessage>(8);
        let (new_conn, _, _) = state.register_session(1, "me".into(), tx2, false, None, String::new());
        state.attest_device(1, new_conn, "dev-pc".into()); // SAME device, new socket
        assert!(
            state.deliver_parked_offers(1, new_conn, |_| true).offers.is_empty(),
            "the same physical device must not collect its own offer via a new socket"
        );
        // A genuinely different device still qualifies.
        let (tx3, _rx3) = mpsc::channel::<ServerMessage>(8);
        let (phone_conn, _, _) = state.register_session(1, "me".into(), tx3, false, None, String::new());
        state.attest_device(1, phone_conn, "dev-phone".into());
        assert_eq!(
            state.deliver_parked_offers(1, phone_conn, |_| true).offers.len(),
            1,
            "a different device collects it"
        );
    }

    #[tokio::test]
    async fn parked_two_party_offer_reaches_the_target_on_connect() {
        let state = test_state();
        let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
        let (sender_conn, _, _) = state.register_session(1, "me".into(), tx, false, None, String::new());
        park(&state, "friend1", 1, 2, sender_conn, None);
        let (tx2, _rx2) = mpsc::channel::<ServerMessage>(8);
        let (their_conn, _, _) = state.register_session(2, "them".into(), tx2, false, None, String::new());
        assert_eq!(
            state.deliver_parked_offers(2, their_conn, |_| true).offers.len(),
            1,
            "the target's fresh connection collects the held offer"
        );
    }

    #[tokio::test]
    async fn a_reaped_parked_offer_tells_the_sender_it_never_arrived() {
        // The reason must distinguish "they saw it and ignored it" from "it
        // never reached them" — different facts, different next actions.
        let state = test_state();
        let (tx, mut rx) = mpsc::channel::<ServerMessage>(8);
        let (sender_conn, _, _) = state.register_session(1, "me".into(), tx, false, None, String::new());
        park(&state, "expired1", 1, 2, sender_conn, None);
        // Age it past the offer TTL.
        state
            .file_transfers
            .get_mut("expired1")
            .unwrap()
            .touched_at = Instant::now();

        crate::ws::reap_stale_transfers_at(&state, Instant::now() + std::time::Duration::from_secs(3 * 60));
        assert!(!state.file_transfers.contains_key("expired1"));
        let mut reason = None;
        while let Ok(msg) = rx.try_recv() {
            if let ServerMessage::FileCancelled { transfer_id, reason: r, .. } = msg {
                if transfer_id == "expired1" {
                    reason = Some(r);
                }
            }
        }
        let reason = reason.expect("the sender must be told the offer expired");
        assert!(
            reason.contains("never came online"),
            "the parked expiry must name the real cause, got: {reason}"
        );
    }
}

#[cfg(test)]
mod device_session_tests {
    use super::*;

    fn test_state() -> Arc<AppState> {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/does_not_connect")
            .expect("lazy pool");
        AppState::new(pool, "test-secret".into(), None, std::sync::Arc::new(crate::wake::NullWake))
    }

    fn session(controller_conn: u64, host_conn: u64) -> DeviceSession {
        DeviceSession {
            controller_user: 1,
            host_user: 1,
            controller_username: "tester".into(),
            allow_input: true,
            controller_conn,
            host_conn,
            controller_device: "ctl".into(),
            host_device: "host".into(),
            state: DeviceSessionState::Active,
            touched_at: Instant::now(),
            controller_detached_at: None,
            host_detached_at: None,
            reprieved_since: None,
        }
    }

    #[test]
    fn opposite_conn_routes_both_ways() {
        let s = session(10, 20);
        assert_eq!(s.opposite_conn(10), Some(20));
        assert_eq!(s.opposite_conn(20), Some(10));
    }

    /// The load-bearing property. Unlike FileTransfer::opposite_conn — whose
    /// None means "fall back to routing by user id" — None here means REFUSE.
    /// A third connection of the same account must not be able to signal or
    /// inject into a session it is not part of.
    #[test]
    fn a_stranger_conn_gets_no_route() {
        let s = session(10, 20);
        assert_eq!(
            s.opposite_conn(30),
            None,
            "a third socket must not be routable"
        );
        assert_eq!(s.opposite_user(30), None);
        assert!(!s.involves_conn(30));
    }

    #[tokio::test]
    async fn touch_refuses_a_conn_outside_the_session() {
        let state = test_state();
        state.device_sessions.insert("s1".into(), session(10, 20));
        assert_eq!(state.touch_device_session("s1", 10), Some((20, 1)));
        assert_eq!(state.touch_device_session("s1", 20), Some((10, 1)));
        assert_eq!(
            state.touch_device_session("s1", 30),
            None,
            "stranger must not route"
        );
        assert_eq!(
            state.touch_device_session("nope", 10),
            None,
            "unknown session"
        );
    }

    /// A stranger must not be able to end a session merely by naming its id —
    /// that would be a trivial denial of service against your own remote desktop.
    #[tokio::test]
    async fn a_stranger_cannot_end_a_session() {
        let state = test_state();
        state.device_sessions.insert("s1".into(), session(10, 20));
        assert_eq!(state.end_device_session("s1", 30), None);
        assert!(
            state.device_sessions.contains_key("s1"),
            "session must survive"
        );

        assert_eq!(state.end_device_session("s1", 10), Some((20, 1)));
        assert!(!state.device_sessions.contains_key("s1"), "owner ends it");
    }

    /// An ACTIVE session survives its socket dropping — held detached for the
    /// grace window so a backgrounded phone can reattach — and only ITS
    /// sessions are touched. Destroying it here is what made every brief app
    /// switch on mobile fatal.
    #[tokio::test]
    async fn a_departing_conn_detaches_only_its_own_active_sessions() {
        let state = test_state();
        state.device_sessions.insert("mine".into(), session(10, 20));
        state
            .device_sessions
            .insert("other".into(), session(40, 50));

        let (ended, detached) = state.drop_device_sessions_for_conn(10);
        assert!(ended.is_empty(), "an active session is not ended by a socket drop");
        assert_eq!(detached.len(), 1);
        assert_eq!(detached[0].0, "mine");
        assert_eq!(detached[0].1, 20, "the survivor is told the peer is reconnecting");
        let s = state.device_sessions.get("mine").expect("session held for the grace window");
        assert!(s.controller_detached_at.is_some(), "the DEPARTING side is marked");
        assert!(s.host_detached_at.is_none());
        drop(s);
        assert!(
            state
                .device_sessions
                .get("other")
                .is_some_and(|s| s.controller_detached_at.is_none() && s.host_detached_at.is_none()),
            "unrelated session untouched"
        );
    }

    /// A PENDING session cannot survive a socket change — the handshake dies
    /// with the socket, exactly as before the grace window existed.
    #[tokio::test]
    async fn a_pending_session_still_dies_with_its_socket() {
        let state = test_state();
        let mut pending = session(10, 20);
        pending.state = DeviceSessionState::Pending;
        state.device_sessions.insert("p".into(), pending);

        let (ended, detached) = state.drop_device_sessions_for_conn(20);
        assert_eq!(ended.len(), 1);
        assert_eq!(ended[0].1, 10, "the controller is told");
        assert!(detached.is_empty());
        assert!(!state.device_sessions.contains_key("p"));
    }

    /// Reattach rebinds exactly the side whose (user, attested device) pair is
    /// recorded on the session — a user check alone would be wrong here,
    /// because BOTH sides of a v1 session belong to the same account.
    #[tokio::test]
    async fn reattach_rebinds_the_matching_side_and_routes_to_it() {
        let state = test_state();
        state.device_sessions.insert("s1".into(), session(10, 20));
        state.drop_device_sessions_for_conn(20);

        match state.reattach_device_session("s1", 1, "host", 99) {
            DeviceReattachOutcome::Rebound { other_conn, .. } => {
                assert_eq!(other_conn, 10, "the reattacher is told where its peer is")
            }
            _ => panic!("the host's own device must be able to reattach"),
        }
        let s = state.device_sessions.get("s1").expect("still live");
        assert_eq!(s.host_conn, 99);
        assert!(s.host_detached_at.is_none(), "no longer detached");
        drop(s);
        assert_eq!(
            state.touch_device_session("s1", 99),
            Some((10, 1)),
            "relay routing works from the NEW socket"
        );
        // And the OLD socket's late close must not re-detach what it no
        // longer owns: its conn id matches nothing now.
        let (ended, detached) = state.drop_device_sessions_for_conn(20);
        assert!(ended.is_empty() && detached.is_empty());
        assert!(state
            .device_sessions
            .get("s1")
            .is_some_and(|s| s.host_detached_at.is_none()));
    }

    /// The grace is a WINDOW, not a leak: a detached session nobody reclaims
    /// is reaped, and the host's single slot comes back with it.
    #[tokio::test]
    async fn a_detached_session_nobody_reclaims_is_reaped_after_the_grace() {
        let state = test_state();
        state.device_sessions.insert("s1".into(), session(10, 20));
        state.drop_device_sessions_for_conn(20);

        crate::ws::reap_stale_device_sessions(&state);
        assert!(
            state.device_sessions.contains_key("s1"),
            "inside the grace window the session is held"
        );

        state
            .device_sessions
            .get_mut("s1")
            .expect("held")
            .host_detached_at = Some(Instant::now());
        // Gap built by ADDING to `now`, never by rewinding it: a rewound
        // `Instant` panics on a machine booted more recently than the offset.
        crate::ws::reap_stale_device_sessions_at(
            &state,
            Instant::now() + std::time::Duration::from_secs(61),
        );
        assert!(!state.device_sessions.contains_key("s1"));
        assert_eq!(state.count_device_sessions(1, "host"), (0, 0), "slot freed");
    }

    /// A new connect from the same controller device replaces its own
    /// detached corpse (the OS killed the app, the key is gone, no reattach
    /// is coming), but never a session live on the connect's OWN socket.
    #[tokio::test]
    async fn a_new_connect_supersedes_its_own_detached_corpse() {
        let state = test_state();
        state.device_sessions.insert("old".into(), session(10, 20));
        state.drop_device_sessions_for_conn(10);

        let superseded = state.supersede_stale_session(1, "ctl", "host", 12);
        assert_eq!(
            superseded,
            Some(("old".to_string(), 20, 1, 10)),
            "the corpse is removed and the host identified for notification"
        );
        assert!(!state.device_sessions.contains_key("old"));

        state.device_sessions.insert("live".into(), session(11, 21));
        assert!(
            state.supersede_stale_session(1, "ctl", "host", 11).is_none(),
            "a session live on this same socket is not for taking (Files while Control is up)"
        );
        assert!(state.device_sessions.contains_key("live"));
    }

    /// The phone changed network: its old socket is still registered and the
    /// session on it was never detached, so the old rule refused the retry
    /// from the new socket for as long as the old one took to time out.
    #[tokio::test]
    async fn a_device_that_moved_sockets_replaces_its_session_on_the_old_one() {
        let state = test_state();
        state.device_sessions.insert("stranded".into(), session(10, 20));
        assert!(
            state
                .device_sessions
                .get("stranded")
                .expect("inserted")
                .controller_detached_at
                .is_none(),
            "the old socket has not been seen to drop"
        );
        assert_eq!(state.count_device_sessions(1, "host").1, 1, "the host's one slot is taken");

        assert_eq!(
            state.supersede_stale_session(1, "ctl", "host", 11),
            Some(("stranded".to_string(), 20, 1, 10)),
            "a connect from the same device on a NEW socket takes it over"
        );
        assert_eq!(state.count_device_sessions(1, "host").1, 0, "slot freed for the retry");
    }

    /// Only the same user AND the same controller device AND the same host:
    /// anything else is refused exactly as before.
    #[tokio::test]
    async fn another_device_user_or_host_does_not_supersede() {
        let state = test_state();
        state.device_sessions.insert("theirs".into(), session(10, 20));
        assert!(state.supersede_stale_session(1, "some-other-device", "host", 11).is_none());
        assert!(state.supersede_stale_session(2, "ctl", "host", 11).is_none());
        assert!(state.supersede_stale_session(1, "ctl", "another-host", 11).is_none());
        assert!(state.device_sessions.contains_key("theirs"));
    }

    /// The claim is checked, not believed: the right user with the WRONG
    /// device gets NotYours, and an unknown session id gets NoSuchSession.
    #[tokio::test]
    async fn reattach_refuses_a_wrong_device_and_an_unknown_session() {
        let state = test_state();
        state.device_sessions.insert("s1".into(), session(10, 20));
        state.drop_device_sessions_for_conn(20);

        assert!(matches!(
            state.reattach_device_session("s1", 1, "some-third-device", 99),
            DeviceReattachOutcome::NotYours
        ));
        assert!(matches!(
            state.reattach_device_session("nope", 1, "host", 99),
            DeviceReattachOutcome::NoSuchSession
        ));
        assert!(
            state
                .device_sessions
                .get("s1")
                .is_some_and(|s| s.host_conn == 20 && s.host_detached_at.is_some()),
            "a refused claim must change nothing"
        );
    }

    /// Quiet is not gone: an ACTIVE session whose both sockets are still in
    /// the registry is refreshed at the idle TTL instead of reaped — a phone
    /// with the app minimized legitimately sends no input for as long as the
    /// user is in another app. Sessions whose conns were properly closed or
    /// evicted (so the registry no longer holds them) must still reap. Both
    /// halves of the two-sided check are pinned separately: a session with
    /// only ONE registered socket is not spared, or `&&` could silently
    /// become `||`.
    #[tokio::test]
    async fn an_idle_session_is_spared_only_while_both_sockets_are_registered() {
        let state = test_state();
        let (tx, _rx_ctl) = mpsc::channel::<ServerMessage>(8);
        let (ctl_conn, _, _) = state.register_session(1, "me".into(), tx, false, None, String::new());
        let (tx, _rx_host) = mpsc::channel::<ServerMessage>(8);
        let (host_conn, _, _) = state.register_session(1, "me".into(), tx, false, None, String::new());

        // Everything is stamped NOW and the reaper is run 181s later, so the
        // same relative gaps hold with arithmetic that cannot underflow.
        let idle = Instant::now();
        let mut live = session(ctl_conn, host_conn);
        live.touched_at = idle;
        state.device_sessions.insert("live".into(), live);
        // Conns the registry has never held — the shape left when a conn was
        // evicted or unregistered without the device-session detach running.
        let mut gone = session(9998, 9999);
        gone.touched_at = idle;
        state.device_sessions.insert("gone".into(), gone);
        // Exactly ONE registered socket: must NOT be spared.
        let mut half_live = session(ctl_conn, 9999);
        half_live.touched_at = idle;
        state.device_sessions.insert("half_live".into(), half_live);

        // 181s after everything was stamped: past the 180s idle TTL.
        crate::ws::reap_stale_device_sessions_at(
            &state,
            idle + std::time::Duration::from_secs(181),
        );

        assert!(
            state.device_sessions.contains_key("live"),
            "both sockets registered -> idle refreshes instead of reaping"
        );
        assert!(
            state
                .device_sessions
                .get("live")
                .is_some_and(|s| Instant::now().duration_since(s.touched_at).as_secs() < 180),
            "the clock must actually be refreshed, or the next tick undoes the reprieve"
        );
        assert!(
            !state.device_sessions.contains_key("gone"),
            "unregistered conns must still hit the idle TTL"
        );
        assert!(
            !state.device_sessions.contains_key("half_live"),
            "one live socket is not two: the check must be a conjunction"
        );

        // A detached side disables the reprieve even though its peer's socket
        // is registered — the detach grace stays the authority there.
        let mut half = session(ctl_conn, host_conn);
        half.touched_at = idle;
        half.host_detached_at = Some(idle);
        state.device_sessions.insert("half".into(), half);
        crate::ws::reap_stale_device_sessions_at(
            &state,
            idle + std::time::Duration::from_secs(181),
        );
        assert!(
            !state.device_sessions.contains_key("half"),
            "an expired detach still reaps whatever the registry says"
        );
    }

    /// The reprieve has a ceiling. A panicked socket task skips its cleanup,
    /// leaving its conn REGISTERED — such a ghost passes the registry check,
    /// and only the REPRIEVE_MAX cap frees the host's slot from it.
    #[tokio::test]
    async fn the_reprieve_cannot_spare_a_session_forever() {
        let state = test_state();
        let (tx, _rx_ctl) = mpsc::channel::<ServerMessage>(8);
        let (ctl_conn, _, _) = state.register_session(1, "me".into(), tx, false, None, String::new());
        let (tx, _rx_host) = mpsc::channel::<ServerMessage>(8);
        let (host_conn, _, _) = state.register_session(1, "me".into(), tx, false, None, String::new());

        // Shift the REAP MOMENT forward instead of rewinding the timestamps:
        // rewinding a real Instant by 24h panics on a machine booted more
        // recently than that (underflow — it happened). Same relative gaps:
        // at reap time, touched_at is 181s stale and the reprieve is 24h+1s old.
        let base = Instant::now();
        let reap_at = base + std::time::Duration::from_secs(24 * 60 * 60 + 1);
        let mut s = session(ctl_conn, host_conn);
        s.touched_at = reap_at - std::time::Duration::from_secs(181);
        s.reprieved_since = Some(base);
        state.device_sessions.insert("ghost".into(), s);

        crate::ws::reap_stale_device_sessions_at(&state, reap_at);
        assert!(
            !state.device_sessions.contains_key("ghost"),
            "a day of unbroken silence ends the sparing, registered conns or not"
        );

        // Real traffic resets the ceiling — touch clears reprieved_since.
        // The age of the reprieve is irrelevant here — touch clears it
        // whatever it holds — so a fresh Instant avoids the underflow trap.
        let mut s = session(ctl_conn, host_conn);
        s.reprieved_since = Some(Instant::now());
        state.device_sessions.insert("busy".into(), s);
        state.touch_device_session("busy", ctl_conn);
        assert!(
            state
                .device_sessions
                .get("busy")
                .is_some_and(|s| s.reprieved_since.is_none()),
            "relayed traffic must clear the sparing clock"
        );
    }

    /// The detach itself counts as activity. A minimized controller sends
    /// nothing, so idle ages near the TTL are the normal steady state — a
    /// session 150s quiet when its socket dropped used to hit the 180s idle
    /// reap 30s into a grace window documented as 60s.
    #[tokio::test]
    async fn a_detach_refreshes_the_idle_clock_so_the_grace_is_never_truncated() {
        let state = test_state();
        let mut s = session(10, 20);
        // Stamped NOW and compared for MOVEMENT, rather than rewound. The
        // property under test is "the detach resets the idle clock", and a
        // clock that moved forward proves that without needing to express a
        // past instant the machine may be too young to have.
        let stamped = Instant::now();
        s.touched_at = stamped;
        state.device_sessions.insert("s1".into(), s);

        // Enough for the monotonic clock to tick, so `>` below is not a race.
        std::thread::sleep(std::time::Duration::from_millis(5));
        state.drop_device_sessions_for_conn(20);
        assert!(
            state
                .device_sessions
                .get("s1")
                .is_some_and(|s| s.touched_at > stamped),
            "the detach must RESET the idle clock, not leave it where it was"
        );
        assert!(
            state
                .device_sessions
                .get("s1")
                .is_some_and(|s| Instant::now().duration_since(s.touched_at).as_secs() < 2),
            "marking a side detached must restart the idle clock"
        );
        crate::ws::reap_stale_device_sessions(&state);
        assert!(
            state.device_sessions.contains_key("s1"),
            "a fresh detach is inside the grace, whatever the idle age was before"
        );
    }

    #[tokio::test]
    async fn counts_drive_both_caps_independently() {
        let state = test_state();
        state.device_sessions.insert("a".into(), session(10, 20));
        let mut other_host = session(11, 21);
        other_host.host_device = "host2".into();
        state.device_sessions.insert("b".into(), other_host);

        let (mine, on_host) = state.count_device_sessions(1, "host");
        assert_eq!(mine, 2, "both belong to this user");
        assert_eq!(on_host, 1, "only one targets that host device");
    }

    #[tokio::test]
    async fn device_of_conn_reports_only_after_attestation() {
        let state = test_state();
        let (tx, _rx) = mpsc::channel(4);
        let (conn_id, _, _) = state.register_session(1, "u".into(), tx, false, None, String::new());
        assert_eq!(
            state.device_of_conn(1, conn_id),
            None,
            "unattested by default"
        );

        state.attest_device(1, conn_id, "devA".into());
        assert_eq!(state.device_of_conn(1, conn_id), Some("devA".into()));
        assert_eq!(state.conn_of_device(1, "devA"), Some(conn_id));
        assert_eq!(state.conn_of_device(1, "devB"), None);
    }

    /// The invariant the disconnect path in ws.rs leans on when deciding
    /// whether to announce `DevicePresence { online: false }`: after a fast
    /// reconnect (new socket attested, old socket closing behind it) the
    /// device is STILL online, and `conn_of_device` must say so once the old
    /// conn is gone — otherwise every reconnect would flash "offline" across
    /// the user's open device lists.
    #[tokio::test]
    async fn a_device_stays_resolvable_after_its_older_socket_unregisters() {
        let state = test_state();
        let (tx_old, _rx_old) = mpsc::channel(4);
        let (old, _, _) = state.register_session(1, "u".into(), tx_old, false, None, String::new());
        state.attest_device(1, old, "devA".into());

        let (tx_new, _rx_new) = mpsc::channel(4);
        let (new, _, _) = state.register_session(1, "u".into(), tx_new, false, None, String::new());
        state.attest_device(1, new, "devA".into());

        // While BOTH are registered, the device resolves to the NEWER socket:
        // the older one is the socket being replaced (a PC that dropped with
        // no close keeps it registered until the idle timeout), and a connect
        // rung there would wait out its whole deadline for "no answer".
        assert_eq!(state.conn_of_device(1, "devA"), Some(new));

        // The old socket is what the disconnect path is about to unregister;
        // it still knows which device it carried.
        assert_eq!(state.device_of_conn(1, old), Some("devA".into()));
        state.unregister_session(1, old);
        // ...and the device is still online on the newer socket, so no
        // offline hint is due.
        assert_eq!(state.conn_of_device(1, "devA"), Some(new));

        // The positive control: when the LAST socket for the device goes,
        // it really is gone.
        state.unregister_session(1, new);
        assert_eq!(state.conn_of_device(1, "devA"), None);
    }
}

#[cfg(test)]
mod session_cap_tests {
    use super::*;

    fn test_state() -> Arc<AppState> {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/does_not_connect")
            .expect("lazy pool");
        AppState::new(
            pool,
            "test-secret".into(),
            None,
            std::sync::Arc::new(crate::wake::NullWake),
        )
    }

    /// Register, and hand back the receiver so the caller can keep it alive:
    /// dropping it would close the channel and make the session look dead for
    /// reasons that have nothing to do with what these tests measure.
    fn connect(
        state: &AppState,
        delivery: bool,
        claim: Option<&str>,
    ) -> (u64, mpsc::Receiver<ServerMessage>) {
        let (tx, rx) = mpsc::channel::<ServerMessage>(8);
        let (conn_id, _, _) = state.register_session(
            1,
            "tester".into(),
            tx,
            delivery,
            claim.map(|s| s.to_string()),
            String::new(),
        );
        (conn_id, rx)
    }

    fn live_conns(state: &AppState) -> Vec<u64> {
        state
            .sessions
            .get(&1)
            .map(|v| v.iter().map(|s| s.conn_id).collect())
            .unwrap_or_default()
    }

    fn device_session(controller_conn: u64, host_conn: u64) -> DeviceSession {
        DeviceSession {
            controller_user: 1,
            host_user: 1,
            controller_username: "tester".into(),
            allow_input: true,
            controller_conn,
            host_conn,
            controller_device: "ctl".into(),
            host_device: "host".into(),
            state: DeviceSessionState::Active,
            touched_at: Instant::now(),
            controller_detached_at: None,
            host_detached_at: None,
            reprieved_since: None,
        }
    }

    #[tokio::test]
    async fn delivery_dedupe_kills_the_same_claim() {
        // Red without the dedupe block: every wake-driven redial stacks
        // another delivery socket, because the Doze-frozen predecessor is not
        // collected until the 75s idle reaper.
        let state = test_state();
        let (first, _r1) = connect(&state, true, Some("dev-a"));
        let (second, _r2) = connect(&state, true, Some("dev-a"));
        assert_eq!(
            live_conns(&state),
            vec![second],
            "one install holds exactly one delivery socket"
        );
        assert_ne!(first, second);
    }

    #[tokio::test]
    async fn two_devices_keep_two_delivery_sockets() {
        // Positive control: the dedupe keys on the DEVICE, not on "is a
        // delivery socket". A phone and a tablet are both entitled to one.
        let state = test_state();
        let (phone, _r1) = connect(&state, true, Some("dev-phone"));
        let (tablet, _r2) = connect(&state, true, Some("dev-tablet"));
        assert_eq!(live_conns(&state), vec![phone, tablet]);
    }

    #[tokio::test]
    async fn an_unclaimed_delivery_socket_is_never_deduped() {
        // A fresh install has not enrolled yet, so it asserts no identity;
        // deduping on absence would hang up an unrelated device.
        let state = test_state();
        let (a, _r1) = connect(&state, true, None);
        let (b, _r2) = connect(&state, true, None);
        assert_eq!(live_conns(&state), vec![a, b]);
    }

    #[tokio::test]
    async fn the_delivery_subcap_evicts_only_delivery_sessions() {
        let state = test_state();
        let (visible_a, _va) = connect(&state, false, None);
        let (visible_b, _vb) = connect(&state, false, None);
        let mut held = Vec::new();
        for _ in 0..4 {
            held.push(connect(&state, true, None));
        }
        let oldest_delivery = held[0].0;
        let (newest, _rn) = connect(&state, true, None);

        let live = live_conns(&state);
        assert!(
            !live.contains(&oldest_delivery),
            "the oldest delivery socket is the victim"
        );
        assert!(
            live.contains(&visible_a) && live.contains(&visible_b),
            "visible clients are untouched by delivery churn"
        );
        assert!(live.contains(&newest));
    }

    /// A session evicted by the cap while it is in voice leaves the same
    /// voice-drop record its own disconnect would have: Leave / Move here
    /// pressed on another device during the rejoin grace tombstones it, so its
    /// replayed join is refused. Unregister found no Session for the evicted
    /// conn (the eviction removed it), so it had no sid and recorded nothing.
    #[tokio::test]
    async fn a_session_evicted_in_voice_still_leaves_its_voice_drop() {
        let state = test_state();
        let mut held = Vec::new();
        for i in 0..10 {
            let (tx, rx) = mpsc::channel::<ServerMessage>(8);
            let (conn, _, _) = state.register_session(1, "tester".into(), tx, false, None, format!("sid-{i}"));
            held.push((conn, rx));
        }
        let in_voice = held[0].0;
        state.join_room("voice_42", 1, in_voice);
        // Control: an ordinary disconnect in voice records the drop.
        state.join_room("voice_43", 1, held[5].0);
        state.unregister_session(1, held[5].0);
        assert!(state.recent_voice_drops(1, Duration::from_secs(60)).contains(&("sid-5".to_string(), "voice_43".to_string())));

        // Two more connections: the second evicts the oldest - the one in voice.
        for i in 10..12 {
            let (tx, rx) = mpsc::channel::<ServerMessage>(8);
            let (conn, _, _) = state.register_session(1, "tester".into(), tx, false, None, format!("sid-{i}"));
            held.push((conn, rx));
        }
        assert!(!live_conns(&state).contains(&in_voice), "the oldest session was the victim");
        // ...and then its socket task runs its own teardown.
        let (_, vacated) = state.unregister_session(1, in_voice);
        assert!(vacated.iter().any(|v| v.room_id == "voice_42" && v.fully_left), "it was taken out of the room");
        assert!(
            state.recent_voice_drops(1, Duration::from_secs(60)).contains(&("sid-0".to_string(), "voice_42".to_string())),
            "the evicted session's drop is recorded: {:?}",
            state.recent_voice_drops(1, Duration::from_secs(60))
        );
        // The hand-off is consumed: a second teardown of the same conn records nothing new.
        assert!(state.evicted_sids.get(&in_voice).is_none());
    }

    #[tokio::test]
    async fn eviction_prefers_a_delivery_ghost_over_a_visible_conn() {
        // The ghost is registered in the MIDDLE, never at index 0 — otherwise
        // "oldest" and "delivery" name the same session and the test would
        // pass against the old `remove(0)` too, proving nothing.
        let state = test_state();
        let mut visible = Vec::new();
        for _ in 0..3 {
            visible.push(connect(&state, false, None));
        }
        let (ghost, _g) = connect(&state, true, None);
        let oldest_visible = visible[0].0;
        for _ in 0..7 {
            visible.push(connect(&state, false, None));
        }
        let live = live_conns(&state);
        assert_eq!(live.len(), 10, "the cap held");
        assert!(
            !live.contains(&ghost),
            "a pocketed phone's socket is the cheapest thing to drop"
        );
        assert!(
            live.contains(&oldest_visible),
            "being oldest is not what makes a session expendable"
        );
        for (c, _) in &visible {
            assert!(live.contains(c), "no visible client was evicted");
        }
    }

    #[tokio::test]
    async fn eviction_spares_a_conn_party_to_a_device_session() {
        // THE REGRESSION TEST. The victim used to be `entry.remove(0)` — the
        // oldest conn — which is exactly the all-day desktop HOSTING a
        // remote-control session. Revert the victim-selection block and this
        // goes red: `pc` is evicted and the session dies with "the other
        // device did not come back".
        let state = test_state();
        let (pc, _pc_rx) = connect(&state, false, None);
        let (controller, _c_rx) = connect(&state, false, None);
        state
            .device_sessions
            .insert("sess-1".into(), device_session(controller, pc));

        let mut later = Vec::new();
        for _ in 0..8 {
            later.push(connect(&state, false, None));
        }
        let (newest, _n) = connect(&state, false, None);

        let live = live_conns(&state);
        assert!(
            live.contains(&pc),
            "the conn hosting a live device session must survive the cap"
        );
        assert!(live.contains(&controller), "so must the conn driving it");
        assert!(live.contains(&newest));
        assert_eq!(live.len(), 10, "the cap still holds");
    }

    #[tokio::test]
    async fn the_cap_still_holds_when_every_conn_is_protected() {
        // Protection must never turn a bound into a leak: if every candidate
        // is party to a device session, something is still evicted.
        let state = test_state();
        let mut conns = Vec::new();
        for _ in 0..10 {
            conns.push(connect(&state, false, None));
        }
        for (i, pair) in conns.chunks(2).enumerate() {
            state
                .device_sessions
                .insert(format!("sess-{i}"), device_session(pair[0].0, pair[1].0));
        }
        let (newest, _n) = connect(&state, false, None);
        let live = live_conns(&state);
        assert_eq!(live.len(), 10, "the cap is a hard bound, protection or not");
        assert!(
            live.contains(&newest),
            "the new connection is never the one refused"
        );
    }

    #[tokio::test]
    async fn a_cross_user_share_protects_this_users_end() {
        // Under a device share the two ends belong to DIFFERENT accounts, so
        // the protected set is filtered by user. Driven through
        // register_session rather than by re-implementing the filter in the
        // test — a test that recomputes the logic it is checking passes no
        // matter what the shipped code does.
        let state = test_state();
        let (mine, _m) = connect(&state, false, None);
        let mut s = device_session(mine, 999_999);
        s.controller_user = 1;
        s.host_user = 2; // the far end is someone else's socket
        state.device_sessions.insert("shared".into(), s);

        for _ in 0..10 {
            connect(&state, false, None);
        }
        assert!(
            live_conns(&state).contains(&mine),
            "the conn driving a SHARED session survives the cap like any other"
        );
    }

    #[tokio::test]
    async fn another_users_conn_id_does_not_protect_this_user() {
        // Conn ids are global. If the protected set were collected without
        // filtering by user, user 2's recorded conn id would shield whichever
        // of user 1's sockets happened to share that number.
        let state = test_state();
        let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
        let (first, _, _) = state.register_session(1, "one".into(), tx, false, None, String::new());
        // A session belonging ENTIRELY to user 2, recording user 1's conn id
        // in the slot that is not user 1's.
        let mut s = device_session(555_555, first);
        s.controller_user = 2;
        s.host_user = 2;
        state.device_sessions.insert("theirs".into(), s);

        let mut rest = Vec::new();
        for _ in 0..10 {
            rest.push(connect(&state, false, None));
        }
        assert!(
            !live_conns(&state).contains(&first),
            "a conn is only protected by a session THIS user is party to"
        );
        assert_eq!(live_conns(&state).len(), 10);
    }

    // Multi-thread flavour so the sqlx pool in `test_state` has a runtime; the
    // workers below are real OS threads, not tasks, deliberately.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn registering_never_deadlocks_against_the_reaper() {
        // Victim selection has to know which conns are party to a live device
        // session, which means touching BOTH maps. The reaper already takes
        // them device_sessions -> sessions (conn_is_live runs inside a
        // device_sessions.retain), so registration must take them in that same
        // order — a `sessions` guard held across a `device_sessions` scan is a
        // classic inversion, and DashMap shards are shared across users, so it
        // would deadlock the whole process rather than one account.
        //
        // Runs on real OS threads and watches a PROGRESS COUNTER rather than
        // joining: DashMap blocks the thread, so a deadlock would starve any
        // async timer set to rescue it (measured — a tokio::time::timeout
        // version of this test hung the suite instead of failing it). The
        // watchdog below turns the hang into a clean assertion failure; the
        // stuck threads are reaped when the process exits.
        let state = test_state();
        for i in 0..6u64 {
            state
                .device_sessions
                .insert(format!("s-{i}"), device_session(i * 2, i * 2 + 1));
        }

        let progress = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let mut tasks = Vec::new();
        for u in 0..8i32 {
            let st = Arc::clone(&state);
            let progress = Arc::clone(&progress);
            tasks.push(std::thread::spawn(move || {
                // Sessions are HELD, not registered-and-dropped: the map entry
                // has to be populated for the near-cap probe to actually take
                // a `sessions` read guard, and populated past the cap for
                // victim selection to run at all. A test that leaves the entry
                // empty exercises neither and would pass against an inversion.
                let mut held = Vec::new();
                for _ in 0..40 {
                    let (tx, rx) = mpsc::channel::<ServerMessage>(4);
                    let (conn, _, _) =
                        st.register_session(u as UserId, "u".into(), tx, false, None, String::new());
                    held.push((conn, rx));
                    // Interleave the reaper's own access pattern.
                    st.device_sessions.retain(|_, s| {
                        !(st.conn_is_live(u as UserId, s.controller_conn)
                            && s.controller_conn == u64::MAX)
                    });
                    // Keep a standing population so the cap is exercised, but
                    // still churn so unregister participates in the race.
                    if held.len() > 12 {
                        let (old, _) = held.remove(0);
                        st.unregister_session(u as UserId, old);
                    }
                    progress.fetch_add(1, Ordering::Relaxed);
                }
            }));
        }

        // Watchdog: fail on STALLED progress rather than on total runtime, so
        // a slow machine cannot flake this while a genuine deadlock still
        // fails fast.
        const TOTAL: usize = 8 * 40;
        let deadline = Instant::now() + Duration::from_secs(30);
        let mut last = 0;
        let mut stalled_since = Instant::now();
        loop {
            let done = progress.load(Ordering::Relaxed);
            if done >= TOTAL {
                break;
            }
            if done > last {
                last = done;
                stalled_since = Instant::now();
            }
            assert!(
                stalled_since.elapsed() < Duration::from_secs(10) && Instant::now() < deadline,
                "register_session deadlocked against the device_sessions reaper \
                 (stopped at {done}/{TOTAL} registrations)"
            );
            std::thread::sleep(Duration::from_millis(20));
        }
        for t in tasks {
            t.join().expect("no thread panicked");
        }
    }

    #[tokio::test]
    async fn undelivered_prune_drops_only_expired_users() {
        let state = test_state();
        for u in 1000..2100i32 {
            state.enqueue_undelivered(u as UserId, ServerMessage::Pong);
        }
        state.enqueue_undelivered(7, ServerMessage::Pong);

        // THE GAP IS BUILT BY ADDING, NEVER SUBTRACTING. `Instant::now() - 61min`
        // panics on a machine booted more recently than that — which is exactly
        // what happened here on a nine-minute-old boot the morning after the
        // Wake-on-LAN work. So user 7's frame is stamped FORWARD instead, and
        // the prune runs a moment after it: everyone else is then an hour stale
        // relative to that point, and 7 is one second fresh.
        let base = Instant::now();
        let fresh = base + Duration::from_secs(60 * 61);
        for mut e in state.undelivered.iter_mut() {
            if *e.key() == 7 {
                for slot in e.value_mut().iter_mut() {
                    slot.0 = fresh;
                }
            }
        }

        let before = state.undelivered.len();
        state.prune_undelivered_at(fresh + Duration::from_secs(1));
        state.enqueue_undelivered(8, ServerMessage::Pong);
        assert!(
            state.undelivered.contains_key(&7),
            "a fresh queue survives the prune"
        );
        assert!(state.undelivered.contains_key(&8));
        assert!(
            state.undelivered.len() < before / 2,
            "stale queues are released rather than held for the process lifetime \
             (before {before}, after {})",
            state.undelivered.len()
        );
    }
}

#[cfg(test)]
mod presence_log_tests {
    use super::*;
    use crate::protocol::ServerMessage;
    use tokio::sync::mpsc;

    fn test_state() -> Arc<AppState> {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/does_not_connect")
            .expect("lazy pool");
        AppState::new(pool, "test-secret".into(), None, std::sync::Arc::new(crate::wake::NullWake))
    }

    #[test]
    fn a_user_on_two_devices_has_one_span_and_clear_media_does_not_close_it() {
        let mut room = Room::new("voice_9".into(), "voice_9".into());
        room.add_member(5, 1);
        room.add_member(5, 2);
        room.set_media(MediaKind::Stream, 5, 1, true);
        room.set_media(MediaKind::Stream, 5, 2, true);
        assert_eq!(room.presence_log.span_count(), 1);
        room.assert_log_matches_members();
        // The documented user-level clear_media limitation must NOT drop the veto:
        room.clear_media(MediaKind::Stream, 5);
        assert_eq!(room.presence_log.open_users(), [5].into_iter().collect::<HashSet<_>>());
        // One device leaves: still a member, span still open.
        room.remove_member_conn(5, 1);
        assert_eq!(room.presence_log.open_users().len(), 1);
        room.assert_log_matches_members();
        // Last device leaves: span closes, exactly one span total.
        room.remove_member_conn(5, 2);
        assert!(room.presence_log.open_users().is_empty());
        assert_eq!(room.presence_log.span_count(), 1);
        room.assert_log_matches_members();
    }

    #[test]
    fn every_path_that_removes_membership_closes_the_span() {
        let mut room = Room::new("voice_9".into(), "voice_9".into());
        room.add_member(1, 10);
        room.add_member(2, 20);
        room.remove_member(1);
        room.remove_member_conn(2, 20);
        assert!(room.presence_log.open_users().is_empty());
        room.assert_log_matches_members();
        assert_eq!(room.presence_log.span_count(), 2);
    }

    #[test]
    fn overlap_is_inclusive_at_both_edges_and_media_flags_are_ord() {
        let mut log = PresenceLog::new(0);
        log.open_at(7, 100);
        log.mark_media(7, true, false);
        log.close_at(7, 200);
        // touching the start edge / the end edge counts; strictly outside does not
        assert!(log.overlapping(200, 300).contains(&7));
        assert!(log.overlapping(0, 100).contains(&7));
        assert!(!log.overlapping(201, 300).contains(&7));
        assert!(!log.overlapping(0, 99).contains(&7));
        assert_eq!(log.overlapping_media(150, 160).get(&7), Some(&(true, false)));
        // still-open span overlaps any later window
        log.open_at(8, 250);
        assert!(log.overlapping(1_000, 2_000).contains(&8));
        assert!(log.present_throughout(8, 260, 5_000));
        assert!(!log.present_throughout(7, 150, 250));
        assert_eq!(log.first_join_of(7), Some(100));
    }

    #[test]
    fn open_and_close_are_idempotent() {
        let mut log = PresenceLog::new(0);
        log.open_at(1, 10);
        log.open_at(1, 20); // no second span
        assert_eq!(log.span_count(), 1);
        log.close_at(1, 30);
        log.close_at(1, 40); // no-op
        assert_eq!(log.span_count(), 1);
        log.open_at(1, 50); // a real re-join is a second span
        assert_eq!(log.span_count(), 2);
    }

    #[test]
    fn overflow_and_prune_advance_the_watermark() {
        let mut log = PresenceLog::new(0);
        for i in 0..(PresenceLog::MAX_SPANS as i64 + 1) {
            log.open_at(i, i * 10);
            log.close_at(i, i * 10 + 5);
        }
        // the oldest closed span was dropped and the watermark moved to its left_ms
        assert_eq!(log.span_count(), PresenceLog::MAX_SPANS);
        assert!(log.observed_from_ms() >= 5);
        // pruning far in the future forgets everything AND advances the watermark
        let far = 10_000_000 + PresenceLog::RETENTION_MS;
        log.prune_at(far);
        assert_eq!(log.span_count(), 0);
        assert_eq!(log.observed_from_ms(), far - PresenceLog::RETENTION_MS);
        assert!(log.is_expired_at(far));
    }

    #[test]
    fn worst_case_window_is_inside_retention() {
        // A proposal may reach MAX_ENDED_AGO + MAX_CLIP + PAD into the past; the
        // log must still remember it (else the approver set silently shrinks to
        // the client's declared list).
        let mut log = PresenceLog::new(0);
        let now = 100 * 60 * 1000;
        let start = now - PresenceLog::MAX_ENDED_AGO_MS - PresenceLog::MAX_CLIP_MS - PresenceLog::PAD_MS;
        log.open_at(3, start - 1000);
        log.close_at(3, start + 1000);
        log.prune_at(now);
        assert!(log.overlapping(start, now).contains(&3), "retention {} too short", PresenceLog::RETENTION_MS);
    }

    /// The log survives the last member leaving and is restored on rejoin — the
    /// case a lone clipper's socket blip creates. Red if any of the five
    /// room-removal sites bypasses settle_room (and its drop_room_if_empty).
    #[tokio::test]
    async fn an_empty_voice_rooms_log_is_kept_and_restored() {
        let state = test_state();
        let (tx, _rx) = mpsc::channel::<ServerMessage>(8);
        let (conn, _, _) = state.register_session(1, "u".into(), tx, false, None, String::new());
        state.join_room("voice_42", 1, conn);
        state.join_room("voice_42", 2, 999); // a second user, one socket
        state.leave_room("voice_42", 2, 999);
        // room still has user 1
        assert!(state.rooms.get("voice_42").unwrap().members.contains(&1));
        state.leave_room("voice_42", 1, conn);
        assert!(state.rooms.get("voice_42").is_none(), "empty rooms are still dropped");
        assert!(state.orphan_presence_logs.contains_key("voice_42"), "the log must be kept");
        // rejoin: the log comes back with both closed spans + a new open one
        state.join_room("voice_42", 1, conn);
        let room = state.rooms.get("voice_42").unwrap();
        assert!(!state.orphan_presence_logs.contains_key("voice_42"));
        assert_eq!(room.presence_log.span_count(), 3);
        assert!(room.presence_log.overlapping(0, i64::MAX).contains(&2), "user 2's earlier presence must still be known");
        drop(room);
        // the disconnect path drops rooms too — same rule
        let (_, _) = state.unregister_session(1, conn);
        assert!(state.rooms.get("voice_42").is_none());
        assert!(state.orphan_presence_logs.contains_key("voice_42"));
    }
}

#[cfg(test)]
mod speak_right_tests {
    use super::*;
    use crate::protocol::ServerMessage;
    use tokio::sync::mpsc;

    fn test_state() -> Arc<AppState> {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/does_not_connect")
            .expect("lazy pool");
        AppState::new(pool, "test-secret".into(), None, std::sync::Arc::new(crate::wake::NullWake))
    }

    /// Every VoiceSpeakState a receiver has queued, as (room, user, can_speak).
    fn speak_frames(rx: &mut mpsc::Receiver<ServerMessage>) -> Vec<(String, UserId, bool)> {
        let mut out = Vec::new();
        while let Ok(msg) = rx.try_recv() {
            if let ServerMessage::VoiceSpeakState { room_id, user_id, can_speak, .. } = msg {
                out.push((room_id, user_id, can_speak));
            }
        }
        out
    }

    #[test]
    fn absent_means_may_speak_and_set_reports_only_a_change() {
        let mut room = Room::new("voice_1".into(), "voice_1".into());
        room.add_member(5, 50);
        assert!(room.can_speak(5), "nothing stored = may speak");
        assert!(!room.set_can_speak(5, true), "already allowed: no change");
        assert!(room.set_can_speak(5, false), "allowed -> denied is a change");
        assert!(!room.can_speak(5));
        assert!(!room.set_can_speak(5, false), "denied again: no change");
        assert!(room.set_can_speak(5, true), "denied -> allowed is a change");
        assert!(room.can_speak(5));
        room.assert_speak_denied_within_members();
    }

    /// The entry must not outlive the membership: a stale deny would silence a
    /// member's NEXT join before the join gate had answered, and a stale entry
    /// for a departed user is exactly what `set_can_speak` refuses to create.
    #[test]
    fn a_deny_is_cleared_when_the_member_fully_leaves_by_either_path() {
        let mut room = Room::new("voice_1".into(), "voice_1".into());
        room.add_member(1, 10);
        room.add_member(2, 20);
        assert!(room.set_can_speak(1, false));
        assert!(room.set_can_speak(2, false));

        room.remove_member(1);
        room.remove_member_conn(2, 20); // their only connection
        room.assert_speak_denied_within_members();

        // Positive control: they are back, and start from "may speak" rather
        // than from the deny they carried out of the room.
        room.add_member(1, 11);
        room.add_member(2, 21);
        assert!(room.can_speak(1), "remove_member must clear the deny");
        assert!(room.can_speak(2), "remove_member_conn's last connection must clear the deny");
    }

    #[test]
    fn a_second_device_leaving_does_not_clear_the_deny() {
        let mut room = Room::new("voice_1".into(), "voice_1".into());
        room.add_member(3, 30);
        room.add_member(3, 31);
        assert!(room.set_can_speak(3, false));
        room.remove_member_conn(3, 30);
        assert!(room.members.contains(&3), "fixture: still present on the other device");
        assert!(!room.can_speak(3), "one device leaving must not lift the deny for the one still in the call");
        room.remove_member_conn(3, 31);
        room.assert_speak_denied_within_members();
    }

    #[test]
    fn a_non_member_cannot_be_given_a_deny() {
        let mut room = Room::new("voice_1".into(), "voice_1".into());
        room.add_member(1, 10);
        assert!(!room.set_can_speak(9, false), "not a member: no-op");
        room.assert_speak_denied_within_members();
        room.add_member(9, 90);
        assert!(room.can_speak(9), "and nothing was waiting for them when they arrived");
    }

    /// What the two senders put on the wire is what the room holds: the
    /// snapshot covers every member (the joiner included) with an explicit
    /// flag, the broadcast skips `exclude` and says nothing for a departed
    /// user. The empty-room and gone-user cases are the negative controls.
    #[tokio::test]
    async fn the_snapshot_and_the_broadcast_carry_the_stored_flag() {
        let state = test_state();
        let (tx1, mut rx1) = mpsc::channel::<ServerMessage>(32);
        let (tx2, mut rx2) = mpsc::channel::<ServerMessage>(32);
        let (c1, _, _) = state.register_session(1, "one".into(), tx1, false, None, String::new());
        let (c2, _, _) = state.register_session(2, "two".into(), tx2, false, None, String::new());
        state.join_room("voice_7", 1, c1);
        state.join_room("voice_7", 2, c2);
        assert!(state.rooms.get_mut("voice_7").unwrap().set_can_speak(2, false));

        assert_eq!(state.send_speak_snapshot("voice_7", 2, c2), 2);
        let mut snap = speak_frames(&mut rx2);
        snap.sort();
        assert_eq!(snap, vec![("voice_7".into(), 1, true), ("voice_7".into(), 2, false)]);
        assert!(speak_frames(&mut rx1).is_empty(), "the snapshot goes to the joining connection only");

        state.broadcast_speak_state("voice_7", 2, Some(c2));
        assert_eq!(speak_frames(&mut rx1), vec![("voice_7".into(), 2, false)]);
        assert!(speak_frames(&mut rx2).is_empty(), "the skipped connection");
        state.broadcast_speak_state("voice_7", 2, None);
        assert_eq!(speak_frames(&mut rx1), vec![("voice_7".into(), 2, false)]);
        assert_eq!(speak_frames(&mut rx2), vec![("voice_7".into(), 2, false)], "None reaches the member too");

        state.leave_room("voice_7", 2, c2);
        state.broadcast_speak_state("voice_7", 2, None);
        assert!(speak_frames(&mut rx1).is_empty(), "nothing is said for somebody who left");
        assert_eq!(state.send_speak_snapshot("voice_nope", 1, c1), 0);
        state.unregister_session(1, c1);
        state.unregister_session(2, c2);
    }

    /// The member's OWN other device in the room hears it: a second device's
    /// join found a change (the sweep then has nothing left to flip, so it says
    /// nothing), and only its self frame closes - or reopens - the first
    /// device's microphone. The joining connection is skipped (the snapshot
    /// told it), a device of theirs NOT in the room is not told, and another
    /// member still is.
    #[tokio::test]
    async fn a_members_other_device_in_the_room_hears_their_own_flag() {
        let state = test_state();
        let (tx1, mut rx1) = mpsc::channel::<ServerMessage>(32);
        let (tx_desk, mut rx_desk) = mpsc::channel::<ServerMessage>(32);
        let (tx_phone, mut rx_phone) = mpsc::channel::<ServerMessage>(32);
        let (tx_idle, mut rx_idle) = mpsc::channel::<ServerMessage>(32);
        let (c1, _, _) = state.register_session(1, "one".into(), tx1, false, None, String::new());
        let (desk, _, _) = state.register_session(2, "two".into(), tx_desk, false, None, String::new());
        let (phone, _, _) = state.register_session(2, "two".into(), tx_phone, false, None, String::new());
        let (idle, _, _) = state.register_session(2, "two".into(), tx_idle, false, None, String::new());
        state.join_room("voice_7", 1, c1);
        state.join_room("voice_7", 2, desk);
        state.join_room("voice_7", 2, phone); // the joining device
        assert!(state.rooms.get_mut("voice_7").unwrap().set_can_speak(2, false));

        state.broadcast_speak_state("voice_7", 2, Some(phone));
        assert_eq!(speak_frames(&mut rx_desk), vec![("voice_7".into(), 2, false)], "the device already in the call");
        assert!(speak_frames(&mut rx_phone).is_empty(), "the joining device: its snapshot said it");
        assert!(speak_frames(&mut rx_idle).is_empty(), "not in the room");
        assert_eq!(speak_frames(&mut rx1), vec![("voice_7".into(), 2, false)]);
        for c in [desk, phone, idle] {
            state.unregister_session(2, c);
        }
        state.unregister_session(1, c1);
    }
}

#[cfg(test)]
mod server_perms_lock_tests {
    use super::*;

    fn test_state() -> Arc<AppState> {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/does_not_connect")
            .expect("lazy pool");
        AppState::new(pool, "test-secret".into(), None, std::sync::Arc::new(crate::wake::NullWake))
    }

    /// Wait (bounded) until `n` clones of `server`'s lock exist: the map's own,
    /// the holder's, and a taker queued behind it.
    async fn queued(state: &AppState, server: &str, n: usize) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while state.server_perms_locks.get(server).map(|m| Arc::strong_count(&m)) != Some(n) {
            assert!(Instant::now() < deadline, "the second taker never queued on {server}");
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    /// One holder per server: a second taker for the SAME server waits until
    /// the first lets go (and then gets it); another server's is not held up;
    /// and nothing is left in the map once nobody holds or waits on a lock.
    #[tokio::test]
    async fn one_holder_per_server_and_no_entry_left_behind() {
        let state = test_state();
        let first = state.lock_server_perms("s1").await;

        let other = tokio::time::timeout(Duration::from_secs(5), state.lock_server_perms("s2"))
            .await
            .expect("another server's lock is not held up");
        drop(other);
        assert!(!state.server_perms_locks.contains_key("s2"), "released and unwaited: forgotten");

        let st = Arc::clone(&state);
        let (got, mut got_rx) = tokio::sync::oneshot::channel::<()>();
        let second = tokio::spawn(async move {
            let _g = st.lock_server_perms("s1").await;
            let _ = got.send(());
        });
        queued(&state, "s1", 3).await;
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert!(got_rx.try_recv().is_err(), "the second taker must wait while the first holds it");
        assert!(state.server_perms_locks.contains_key("s1"));

        drop(first);
        assert!(state.server_perms_locks.contains_key("s1"), "a queued taker keeps the entry (and so the same lock)");
        tokio::time::timeout(Duration::from_secs(5), second).await.expect("released: the second gets it").expect("task");
        assert!(got_rx.try_recv().is_ok(), "the second taker held it");
        assert!(!state.server_perms_locks.contains_key("s1"), "nobody holds or waits: forgotten");
    }
}

/// Game frames go ONLY to connections that announced `games` (docs/GAMES.md,
/// *Capability*): an older client must never be handed a frame it does not
/// know, and a delivery socket must never be woken by a busy table.
#[cfg(test)]
mod games_cap_tests {
    use super::*;
    use crate::protocol::ServerMessage;

    fn test_state() -> Arc<AppState> {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/does_not_connect")
            .expect("lazy pool");
        AppState::new(pool, "test-secret".into(), None, std::sync::Arc::new(crate::wake::NullWake))
    }

    #[tokio::test]
    async fn only_a_visible_connection_that_announced_games_plays() {
        let state = test_state();
        let (tx1, _rx1) = mpsc::channel::<ServerMessage>(8);
        let (tx2, _rx2) = mpsc::channel::<ServerMessage>(8);
        let (tx3, _rx3) = mpsc::channel::<ServerMessage>(8);
        let (desk, _, _) = state.register_session(7, "a".into(), tx1, false, None, "s1".into());
        let (old, _, _) = state.register_session(7, "a".into(), tx2, false, None, "s2".into());
        let (pocket, _, _) = state.register_session(7, "a".into(), tx3, true, None, "s3".into());
        // Positive control first: announcing it is what turns it on.
        assert!(!state.conn_plays_games(7, desk), "nothing announced yet");
        state.set_conn_games(7, desk, true);
        assert!(state.conn_plays_games(7, desk));
        // A connection that did not announce it, a delivery socket that
        // claims it, a stranger and an unknown connection: never.
        state.set_conn_games(7, old, false);
        assert!(!state.conn_plays_games(7, old));
        state.set_conn_games(7, pocket, true);
        assert!(!state.conn_plays_games(7, pocket), "a delivery socket is never sent game frames");
        assert!(!state.conn_plays_games(8, desk), "keyed on the user too");
        assert!(!state.conn_plays_games(7, 999_999));
        // Gone with the connection.
        state.unregister_session(7, desk);
        assert!(!state.conn_plays_games(7, desk));
    }
}

/// Web Push's "is that browser here?" (`sid_is_present`) once the web app can
/// say its page cannot notify by itself (`ClientMessage::SetPushAway`). The
/// bug this answers: an iPhone's Home Screen app gone to the background is
/// frozen by iOS within seconds, but its socket stays up until the 75 s idle
/// reaper takes it, and until then the server counted that browser open, sent
/// it no push, and the frozen page showed nothing either. The DB-backed half
/// (who is actually rung) is in push_web_db_tests.rs.
#[cfg(test)]
mod web_push_away_tests {
    use super::*;
    use crate::protocol::{ServerMessage, UserInfo};

    fn test_state() -> Arc<AppState> {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/does_not_connect")
            .expect("lazy pool");
        let state = AppState::new(pool, "test-secret".into(), None, std::sync::Arc::new(crate::wake::NullWake));
        state.web_push_watch(7);
        state
    }

    /// A page's connection, as the socket registers it; the receiver is
    /// returned so the channel stays open.
    fn connect(state: &AppState, sid: &str, delivery: bool) -> (u64, mpsc::Receiver<ServerMessage>) {
        let (tx, rx) = mpsc::channel::<ServerMessage>(8);
        let (conn, _, _) = state.register_session(7, "me".into(), tx, delivery, None, sid.into());
        (conn, rx)
    }

    fn dm(conv: &str) -> ServerMessage {
        ServerMessage::DirectMessage {
            message_id: "m".into(),
            conversation_id: conv.into(),
            sender: UserInfo::new(8, "alice".into()),
            content: "CIPHERTEXT".into(),
            timestamp: 0,
        }
    }

    fn convs(frames: &[ServerMessage]) -> Vec<String> {
        frames
            .iter()
            .filter_map(|m| match m {
                ServerMessage::DirectMessage { conversation_id, .. } => Some(conversation_id.clone()),
                _ => None,
            })
            .collect()
    }

    #[tokio::test]
    async fn a_page_that_cannot_notify_leaves_its_browser_away_with_its_socket_up() {
        let state = test_state();
        let (phone, _rx) = connect(&state, "phone", false);
        assert!(state.sid_is_present(7, "phone"), "control: an open page is present");
        assert!(state.set_conn_push_away(7, phone, true));
        assert!(!state.sid_is_present(7, "phone"), "its page said it cannot notify: away, socket or not");
        assert!(!state.set_conn_push_away(7, phone, true), "a repeat changes nothing");
        assert!(state.set_conn_push_away(7, phone, false));
        assert!(state.sid_is_present(7, "phone"), "on screen again: present");

        // Another page of the same browser on screen keeps it present.
        let (tab, _rx2) = connect(&state, "phone", false);
        state.set_conn_push_away(7, phone, true);
        assert!(state.sid_is_present(7, "phone"), "a second tab on screen still shows it");
        state.set_conn_push_away(7, tab, true);
        assert!(!state.sid_is_present(7, "phone"));

        // A delivery socket is never a page: never present, never marked.
        let (pocket, _rx3) = connect(&state, "android", true);
        assert!(!state.sid_is_present(7, "android"));
        assert!(!state.set_conn_push_away(7, pocket, true), "a delivery socket is left alone");
        // Unknown connection, unknown user: nothing.
        assert!(!state.set_conn_push_away(7, 999_999, true));
        assert!(!state.set_conn_push_away(8, phone, true));
    }

    /// The worker of a browser in the background is told what arrived after
    /// its page said so, and not what that page had on screen before.
    #[tokio::test]
    async fn the_worker_is_told_what_arrived_after_the_page_went_to_the_background() {
        let state = test_state();
        let (phone, _rx) = connect(&state, "phone", false);
        state.web_push_record(7, dm("seen"));
        assert!(state.web_push_unseen(7, 1, "phone").is_empty(), "control: nothing while the page is on screen");
        state.web_push_record(7, dm("seen-too"));
        state.set_conn_push_away(7, phone, true);
        state.web_push_record(7, dm("missed"));
        assert_eq!(convs(&state.web_push_unseen(7, 1, "phone")), vec!["missed"], "only what came after it left");
        // Back on screen: told nothing more, however much arrives.
        state.set_conn_push_away(7, phone, false);
        state.web_push_record(7, dm("on-screen"));
        assert!(state.web_push_unseen(7, 1, "phone").is_empty());
    }

    /// The frozen page's socket is reaped a minute later (iOS): that close
    /// must not move the mark, or what arrived meanwhile and was not yet told
    /// (a burst inside the 30 s coalescing) would never be named.
    #[tokio::test]
    async fn the_socket_of_a_page_already_away_closing_buries_nothing() {
        let state = test_state();
        let (phone, _rx) = connect(&state, "phone", false);
        state.web_push_record(7, dm("seen"));
        state.set_conn_push_away(7, phone, true);
        state.web_push_record(7, dm("missed"));
        state.unregister_session(7, phone); // the idle reaper, 75 s on
        state.web_push_record(7, dm("after"));
        assert_eq!(convs(&state.web_push_unseen(7, 1, "phone")), vec!["missed", "after"]);

        // CONTROL, the old client's way: a page that never said so is away
        // from its socket's close, and what it had before is not named.
        let (old, _rx2) = connect(&state, "laptop", false);
        state.web_push_record(7, dm("laptop-seen"));
        state.unregister_session(7, old);
        state.web_push_record(7, dm("laptop-missed"));
        assert_eq!(convs(&state.web_push_unseen(7, 2, "laptop")), vec!["laptop-missed"]);
    }

    /// A phone in the background whose network changes reconnects while its
    /// page is still hidden. The new socket registers present (a server
    /// cannot know better) and its first report says "away, carried": no
    /// return and no new departure, so what arrived in the earlier stretch
    /// and was not yet named is still named, and no fresh away moment is
    /// recorded to read as a return. CONTROL: the same reconnect reported as a
    /// plain `away` buries it.
    #[tokio::test]
    async fn a_hidden_page_reconnecting_keeps_its_mark() {
        let state = test_state();
        for (sid, carried) in [("phone", true), ("control", false)] {
            let (old, _rx) = connect(&state, sid, false);
            state.web_push_record(7, dm(&format!("{sid}-seen")));
            state.set_conn_push_away(7, old, true);
            state.web_push_record(7, dm(&format!("{sid}-missed"))); // coalesced: not told yet
            state.unregister_session(7, old); // the network changed
            std::thread::sleep(std::time::Duration::from_millis(250)); // so a fresh away moment would show
            let (new, _rx2) = connect(&state, sid, false);
            if carried {
                assert!(state.carry_conn_push_away(7, new));
                assert!(!state.sid_is_present(7, sid), "away again, on the new socket");
                assert!(
                    state.web_push_away_age(sid).unwrap() >= std::time::Duration::from_millis(250),
                    "no new away moment recorded: it is still the one from before the reconnect"
                );
                assert_eq!(convs(&state.web_push_unseen(7, 1, sid)), vec![format!("{sid}-missed")]);
            } else {
                state.set_conn_push_away(7, new, true);
                assert!(state.web_push_away_age(sid).unwrap() < std::time::Duration::from_millis(250));
                assert!(state.web_push_unseen(7, 2, sid).is_empty(), "CONTROL: a plain away buries it");
            }
        }
        // Carried changes nothing on a delivery socket or an unknown connection.
        let (pocket, _rx3) = connect(&state, "android", true);
        assert!(!state.carry_conn_push_away(7, pocket));
        assert!(!state.carry_conn_push_away(7, 999_999));
    }

    /// `carried` is honoured only as a connection's FIRST report: a later one
    /// comes from a connection that was heard on screen, and is the plain
    /// departure it is (a new away moment, a new mark).
    #[tokio::test]
    async fn carried_after_a_report_is_a_plain_departure() {
        let state = test_state();
        let (conn, _rx) = connect(&state, "phone", false);
        state.set_conn_push_away(7, conn, true);
        state.set_conn_push_away(7, conn, false); // on screen
        state.web_push_record(7, dm("seen-on-screen"));
        std::thread::sleep(std::time::Duration::from_millis(250));
        assert!(state.carry_conn_push_away(7, conn));
        assert!(!state.sid_is_present(7, "phone"));
        assert!(state.web_push_away_age("phone").unwrap() < std::time::Duration::from_millis(250), "a new away moment");
        state.web_push_record(7, dm("after"));
        assert_eq!(convs(&state.web_push_unseen(7, 1, "phone")), vec!["after"], "what it had on screen is not named");
    }

    /// The same for a connection the per-user cap evicted: its teardown finds
    /// no Session and learns from the hand-over whether it was present.
    #[tokio::test]
    async fn an_evicted_page_already_away_buries_nothing_either() {
        let state = test_state();
        let (phone, _rx) = connect(&state, "phone", false); // the oldest: the cap's victim
        state.set_conn_push_away(7, phone, true);
        state.web_push_record(7, dm("missed"));
        let mut held = Vec::new();
        for i in 0..10 {
            held.push(connect(&state, &format!("other-{i}"), false));
        }
        assert!(!state.conn_ids_of(7).contains(&phone), "the cap evicted the oldest");
        state.unregister_session(7, phone);
        assert_eq!(convs(&state.web_push_unseen(7, 1, "phone")), vec!["missed"]);
    }

    fn read_dm(conv: &str) -> ServerMessage {
        ServerMessage::ConversationRead { server_id: None, channel_ids: vec![], whole_server: false, conversation_id: Some(conv.into()) }
    }

    fn reads(frames: &[ServerMessage]) -> Vec<String> {
        frames
            .iter()
            .filter_map(|m| match m {
                ServerMessage::ConversationRead { conversation_id: Some(c), .. } => Some(c.clone()),
                _ => None,
            })
            .collect()
    }

    /// A read closes what this browser's worker showed at an EARLIER wake
    /// (src/read_elsewhere.rs), and that notification stays up through a
    /// stretch with the page on screen: the page hears only the reads made
    /// while it is open. So a read is answered against the worker's cursor
    /// alone, never the away mark, which a stretch on screen moves past it;
    /// and while the page is on screen too, or the cursor would move past it
    /// unanswered. The bug: the worker showed dm:c1, it was read on the
    /// desktop, the phone's page was opened and left, and the next wake was
    /// answered `read: []`, so dm:c1 stayed up for good.
    #[tokio::test]
    async fn a_read_reaches_the_next_wake_however_long_the_page_was_on_screen_between() {
        for how in ["closed", "backgrounded", "asked-while-on-screen"] {
            let state = test_state();
            state.web_push_record(7, dm("c1"));
            assert_eq!(convs(&state.web_push_unseen(7, 1, "phone")), vec!["c1"], "{how}: wake 1 shows dm:c1");
            assert!(state.web_push_record_read(7, read_dm("c1")).is_some(), "{how}: read on the desktop, logged");
            // The phone's page opened (the read went nowhere: it was not running).
            let (phone, _rx) = connect(&state, "phone", false);
            state.web_push_record(7, dm("seen-on-screen"));
            match how {
                "closed" => {
                    state.unregister_session(7, phone);
                }
                "backgrounded" => assert!(state.set_conn_push_away(7, phone, true)),
                _ => {
                    // A push already on its way when the page came up.
                    let on_screen = state.web_push_unseen(7, 1, "phone");
                    assert!(convs(&on_screen).is_empty(), "{how}: no message while the page is on screen");
                    assert_eq!(reads(&on_screen), vec!["c1"], "{how}: but the read, which the page never heard");
                    state.unregister_session(7, phone);
                }
            }
            assert!(state.web_push_away_mark("phone") >= 3, "{how}: the away mark is past the read");
            state.web_push_record(7, dm("c2"));
            let next = state.web_push_unseen(7, 1, "phone");
            assert_eq!(convs(&next), vec!["c2"], "{how}: what the page had on screen is not named");
            let want: Vec<String> = if how == "asked-while-on-screen" { vec![] } else { vec!["c1".into()] };
            assert_eq!(reads(&next), want, "{how}: the read reaches the next wake, once");
            // CONTROL: told once; the wake after hears of it no more.
            assert!(state.web_push_unseen(7, 1, "phone").is_empty(), "{how}");
        }
    }
}
