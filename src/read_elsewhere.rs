//! Read on another device (docs/SECURITY_MODEL.md, *Read on another device*).
//!
//! THE GAP IT CLOSES. Reading a channel or a DM on the desktop left its
//! notification on the phone, and the other way round, until it was opened
//! there too: each device took away only its own. Now a device that has read
//! a conversation says so (`ClientMessage::ConversationSeen`), the server
//! checks the account may read it, and the account's OTHER connections are
//! told (`ServerMessage::ConversationRead`) so each takes that conversation's
//! notification away. A whole server marked read (`POST /servers/:id/read`)
//! tells them too.
//!
//! WHY A FRAME OF ITS OWN AND NOT THE READ CURSOR. A client that sends this
//! frame sends it when it marks the conversation read for itself, by the one
//! rule its own unread marks follow (frontend/src/api/conversationReads.ts:
//! shown and in front of its person, not locked, the messages on screen with
//! nothing over them and at their newest, the window used in the last
//! minute). But `POST /channels/:id/read` also comes from clients older than
//! it, which post it with nobody looking (the channel a desktop app opens on,
//! loaded while the app starts in the tray), and taking a notification off
//! the phone for that would clear one nobody saw. DMs have no read state on
//! the server at all.
//!
//! WHO HEARS IT. Only the reader's own account, only connections that
//! announced `read_elsewhere` (`/ws?caps=`; an older client is never handed a
//! frame it does not know), never the connection that read it (or, for the
//! REST route, any connection of the session that read it), never a delivery
//! socket. A read the account may not make (a channel it cannot VIEW, a DM it
//! is not in, a lookup that failed) tells nobody anything and answers nothing.
//!
//! NOTHING RIDES A RELAY. The frame names ids only (a server, its channels, a
//! DM conversation) and goes over the account's own sockets. A browser whose
//! page is not running is not pushed for it (a push must show a notification,
//! iOS revokes a subscription whose pushes show nothing, and every push stays
//! the constant `{"w":"1"}`): the read is logged beside the frames its worker
//! will ask about (`AppState::web_push_record_read`), and the worker woken by
//! the next push closes what was read (`/push/web/pending`'s `read`).

use std::sync::Arc;

use crate::permissions::{ChannelPermAccess, Permissions};
use crate::protocol::ServerMessage;
use crate::state::{AppState, ReadBy, UserId};

/// A DM conversation id is a short server-made string; anything longer is not
/// one, and is not looked up.
pub const MAX_CONVERSATION_ID_LEN: usize = 128;

/// Tell the account's other connections, and log it for its browsers' push
/// workers. Returns how many connections it reached.
fn tell(state: &Arc<AppState>, user_id: UserId, by: ReadBy<'_>, frame: ServerMessage) -> usize {
    state.web_push_record_read(user_id, frame.clone());
    state.send_read_elsewhere(user_id, by, frame)
}

/// `ClientMessage::ConversationSeen` from `conn_id`. Exactly one of the two
/// ids; anything else is ignored. Never answered, never an Error.
pub async fn on_seen(
    state: &Arc<AppState>,
    user_id: UserId,
    conn_id: u64,
    channel_id: Option<i64>,
    conversation_id: Option<String>,
) -> usize {
    let frame = match (channel_id, conversation_id) {
        (Some(channel_id), None) => channel_seen(state, user_id, channel_id).await,
        (None, Some(conversation_id)) => dm_seen(state, user_id, conversation_id).await,
        _ => None,
    };
    match frame {
        Some(frame) => tell(state, user_id, ReadBy::Conn(conn_id), frame),
        None => 0,
    }
}

/// The frame for a channel the account may VIEW; None for any other.
async fn channel_seen(state: &Arc<AppState>, user_id: UserId, channel_id: i64) -> Option<ServerMessage> {
    match crate::permissions::try_user_channel_permissions(&state.pool, channel_id, user_id).await {
        Ok(ChannelPermAccess::Allowed { server_id, perms }) if perms.has(Permissions::VIEW_CHANNEL) => {
            Some(ServerMessage::ConversationRead {
                server_id: Some(server_id),
                channel_ids: vec![channel_id],
                whole_server: false,
                conversation_id: None,
            })
        }
        Ok(_) => None,
        Err(_) => None, // logged by the resolver; a lookup that failed tells nobody
    }
}

/// The frame for a DM the account is in; None for any other.
async fn dm_seen(state: &Arc<AppState>, user_id: UserId, conversation_id: String) -> Option<ServerMessage> {
    if conversation_id.is_empty() || conversation_id.len() > MAX_CONVERSATION_ID_LEN {
        return None;
    }
    // The text and bind types of every other participant check
    // (dm_handlers.rs; scripts/check-sql-bind-types.py).
    let row: Result<Option<(i32,)>, sqlx::Error> =
        sqlx::query_as("SELECT 1 FROM dm_conversations WHERE id = $1 AND (user1_id = $2 OR user2_id = $3)")
            .bind(&conversation_id)
            .bind(user_id)
            .bind(user_id)
            .fetch_optional(&state.pool)
            .await;
    match row {
        Ok(Some(_)) => Some(ServerMessage::ConversationRead {
            server_id: None,
            channel_ids: Vec::new(),
            whole_server: false,
            conversation_id: Some(conversation_id),
        }),
        Ok(None) => None,
        Err(e) => {
            tracing::warn!("read elsewhere: participant lookup failed: {e}");
            None
        }
    }
}

/// `POST /servers/:id/read` marked `channel_ids` (every channel of the server
/// the account may VIEW) read for session `sid`: its other sessions take the
/// server's notifications away. Called after the write succeeded.
pub fn server_read(state: &Arc<AppState>, user_id: UserId, sid: &str, server_id: &str, channel_ids: Vec<i64>) -> usize {
    if channel_ids.is_empty() {
        return 0;
    }
    tell(
        state,
        user_id,
        ReadBy::Session(sid),
        ServerMessage::ConversationRead {
            server_id: Some(server_id.to_string()),
            channel_ids,
            whole_server: true,
            conversation_id: None,
        },
    )
}

#[cfg(test)]
mod tests {
    //! Who is told, through the real dispatch (`ws::handle_message`) and the
    //! real route (`server_handlers::mark_server_read`), against a real
    //! database (TEST_DATABASE_URL; they skip themselves without one).
    use super::*;
    use crate::fault_injection::{app, claims, user};
    use crate::protocol::UserInfo;
    use axum::extract::{Extension, Path, State};
    use axum::http::StatusCode;
    use axum::response::IntoResponse;
    use std::collections::HashSet;
    use tokio::sync::mpsc;

    /// The fixture the client's own test checks it sends and reads
    /// (frontend/src/tests/readElsewhere.test.ts).
    fn fixture() -> serde_json::Value {
        serde_json::from_str(include_str!("../frontend/src/tests/fixtures/readElsewhere.json")).expect("JSON")
    }

    /// A connection of `user` on session `sid`, announcing `read_elsewhere`
    /// or not, as the WebSocket connect path registers it.
    fn conn(state: &Arc<AppState>, user: i64, sid: &str, caps: bool, delivery: bool) -> (u64, mpsc::Receiver<ServerMessage>) {
        let (tx, rx) = mpsc::channel::<ServerMessage>(16);
        let (c, _, _) = state.register_session(user, format!("u{user}"), tx, delivery, None, sid.to_string());
        state.set_conn_read_elsewhere(user, c, caps);
        (c, rx)
    }

    fn reads(rx: &mut mpsc::Receiver<ServerMessage>) -> Vec<serde_json::Value> {
        let mut out = Vec::new();
        while let Ok(m) = rx.try_recv() {
            out.push(serde_json::to_value(m).unwrap());
        }
        out
    }

    fn lazy_state() -> Arc<AppState> {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/does_not_connect")
            .expect("lazy pool");
        AppState::new(pool, "test-secret".into(), None, Arc::new(crate::wake::NullWake))
    }

    fn read_frame(server: Option<&str>, channels: &[i64], whole: bool, dm: Option<&str>) -> ServerMessage {
        ServerMessage::ConversationRead {
            server_id: server.map(str::to_string),
            channel_ids: channels.to_vec(),
            whole_server: whole,
            conversation_id: dm.map(str::to_string),
        }
    }

    // ---- no database ---------------------------------------------------------

    /// The client's frames parse, and ours are the bytes it reads: the
    /// fixture its own test (readElsewhere.test.ts) sends and parses.
    #[test]
    fn the_frames_are_the_clients_fixture() {
        let f = fixture();
        let ch: crate::protocol::ClientMessage = serde_json::from_value(f["seen_channel"].clone()).expect("seen_channel");
        assert!(matches!(ch, crate::protocol::ClientMessage::ConversationSeen { channel_id: Some(42), conversation_id: None }));
        let dm: crate::protocol::ClientMessage = serde_json::from_value(f["seen_dm"].clone()).expect("seen_dm");
        assert!(matches!(
            dm,
            crate::protocol::ClientMessage::ConversationSeen { channel_id: None, conversation_id: Some(ref c) } if c == "conv-1"
        ));
        assert!(
            serde_json::from_str::<crate::protocol::ClientMessage>(r#"{"type":"ConversationSeen","payload":{"channel_id":"42"}}"#).is_err(),
            "a channel id is a number, not guessed at"
        );
        let j = |m: ServerMessage| serde_json::to_value(m).unwrap();
        assert_eq!(j(read_frame(Some("srv-1"), &[42], false, None)), f["read_channel"]);
        assert_eq!(j(read_frame(Some("srv-1"), &[42, 43], true, None)), f["read_server"]);
        assert_eq!(j(read_frame(None, &[], false, Some("conv-1"))), f["read_dm"]);
        // Ids only: nothing else is ever on it.
        for k in ["read_channel", "read_server", "read_dm"] {
            let keys: Vec<&String> = f[k]["payload"].as_object().unwrap().keys().collect();
            for key in keys {
                assert!(["server_id", "channel_ids", "whole_server", "conversation_id"].contains(&key.as_str()), "{k}: {key}");
            }
        }
    }

    /// Who `send_read_elsewhere` reaches: the account's connections that
    /// announced the capability, minus the reader (its connection, or every
    /// connection of its session for a REST read), never a delivery socket,
    /// never another account.
    #[tokio::test]
    async fn only_the_readers_other_capable_connections_are_told() {
        let state = lazy_state();
        let (desktop, mut desktop_rx) = conn(&state, 7, "desk", true, false);
        let (_tab, mut tab_rx) = conn(&state, 7, "desk", true, false);
        let (_phone, mut phone_rx) = conn(&state, 7, "phone", true, false);
        let (_old, mut old_rx) = conn(&state, 7, "old", false, false);
        let (_pocket, mut pocket_rx) = conn(&state, 7, "phone", true, true);
        let (_theirs, mut theirs_rx) = conn(&state, 8, "theirs", true, false);
        let frame = read_frame(None, &[], false, Some("conv-1"));

        assert_eq!(state.send_read_elsewhere(7, ReadBy::Conn(desktop), frame.clone()), 2);
        assert_eq!(reads(&mut phone_rx).len(), 1);
        assert_eq!(reads(&mut tab_rx).len(), 1, "another tab: another connection");
        assert!(reads(&mut desktop_rx).is_empty(), "not the reader's own socket");
        assert!(reads(&mut old_rx).is_empty(), "not a client that did not announce it");
        assert!(reads(&mut pocket_rx).is_empty(), "not a delivery socket, even one that claims it");
        assert!(reads(&mut theirs_rx).is_empty(), "not another account");

        // A REST read knows the session, not the socket: every connection of it is left out.
        assert_eq!(state.send_read_elsewhere(7, ReadBy::Session("desk"), frame), 1);
        assert_eq!(reads(&mut phone_rx).len(), 1);
        assert!(reads(&mut tab_rx).is_empty() && reads(&mut desktop_rx).is_empty());
        assert!(reads(&mut theirs_rx).is_empty());
    }

    /// A delivery socket is never marked, whatever it announced.
    #[tokio::test]
    async fn a_delivery_socket_is_never_marked() {
        let state = lazy_state();
        let (pocket, _rx) = conn(&state, 7, "phone", true, true);
        assert!(!state.sessions.get(&7).unwrap().iter().find(|s| s.conn_id == pocket).unwrap().read_elsewhere);
    }

    /// The push worker's log takes a read only when it can close something,
    /// once per message, and only for an account with a subscription.
    #[tokio::test]
    async fn the_push_log_takes_a_read_only_when_it_can_close_something() {
        let state = lazy_state();
        let dm_msg = |conv: &str| ServerMessage::DirectMessage {
            message_id: "m".into(),
            conversation_id: conv.into(),
            sender: UserInfo::new(2, "alice".into()),
            content: "CIPHERTEXT".into(),
            timestamp: 0,
        };
        let chan_msg = |server: &str, channel: i64| ServerMessage::MessageNotification {
            server_id: server.into(),
            channel_id: channel,
            message_id: "m".into(),
            author: UserInfo::new(2, "bob".into()),
        };
        let read_dm = read_frame(None, &[], false, Some("c1"));
        assert_eq!(state.web_push_record_read(7, read_dm.clone()), None, "no subscription: nothing logged");
        state.web_push_watch(7);
        assert_eq!(state.web_push_record_read(7, read_dm.clone()), None, "nothing logged to close");
        state.web_push_record(7, dm_msg("c2"));
        assert_eq!(state.web_push_record_read(7, read_dm.clone()), None, "another conversation's message");
        state.web_push_record(7, dm_msg("c1"));
        assert!(state.web_push_record_read(7, read_dm.clone()).is_some(), "after a message of it");
        assert_eq!(state.web_push_record_read(7, read_dm.clone()), None, "once per message");
        state.web_push_record(7, dm_msg("c1"));
        assert!(state.web_push_record_read(7, read_dm).is_some(), "a new message, a new read");

        state.web_push_record(7, chan_msg("s1", 5));
        assert_eq!(state.web_push_record_read(7, read_frame(Some("s1"), &[6], false, None)), None, "another channel");
        assert_eq!(state.web_push_record_read(7, read_frame(Some("s2"), &[5], false, None)), None, "another server");
        assert!(state.web_push_record_read(7, read_frame(Some("s1"), &[5, 6], true, None)).is_some(), "the whole server");
        // Not a read at all.
        assert_eq!(state.web_push_record_read(7, dm_msg("c1")), None);
    }

    // ---- against a real database ---------------------------------------------

    struct World {
        me: i64,
        other: i64,
        server: String,
        text: i64,
        hidden: i64,
        conv: String,
        strangers_conv: String,
        stranger: i64,
    }

    async fn world(pool: &sqlx::PgPool) -> World {
        let me = user(pool, "re_me").await;
        let other = user(pool, "re_other").await;
        let stranger = user(pool, "re_str").await;
        let server = format!("srv_re_{}", uuid::Uuid::new_v4().simple());
        sqlx::query("INSERT INTO servers (id, name, owner_id) VALUES ($1, 'read-elsewhere', $2)")
            .bind(&server)
            .bind(other as i32)
            .execute(pool)
            .await
            .expect("server");
        for u in [me, other] {
            sqlx::query("INSERT INTO server_members (server_id, user_id) VALUES ($1, $2)")
                .bind(&server)
                .bind(u as i32)
                .execute(pool)
                .await
                .expect("member");
        }
        sqlx::query(
            "INSERT INTO server_roles (server_id, name, color, permissions, position, is_default) VALUES ($1, '@everyone', '#99AAB5', $2, 0, true)",
        )
        .bind(&server)
        .bind(Permissions::DEFAULT_MEMBER.bits() as i64)
        .execute(pool)
        .await
        .expect("@everyone");
        let (text,): (i32,) = sqlx::query_as("INSERT INTO channels (server_id, name, type) VALUES ($1, 'general', 0) RETURNING id")
            .bind(&server)
            .fetch_one(pool)
            .await
            .expect("text channel");
        let (hidden,): (i32,) = sqlx::query_as("INSERT INTO channels (server_id, name, type) VALUES ($1, 'staff', 0) RETURNING id")
            .bind(&server)
            .fetch_one(pool)
            .await
            .expect("hidden channel");
        let (everyone,): (i64,) = sqlx::query_as("SELECT id FROM server_roles WHERE server_id = $1 AND is_default")
            .bind(&server)
            .fetch_one(pool)
            .await
            .expect("@everyone id");
        // i64, as every other site of this text binds it (scripts/check-sql-bind-types.py).
        sqlx::query("INSERT INTO channel_permission_overwrites (channel_id, role_id, allow, deny) VALUES ($1, $2, 0, $3)")
            .bind(hidden as i64)
            .bind(everyone)
            .bind(Permissions::VIEW_CHANNEL.bits() as i64)
            .execute(pool)
            .await
            .expect("deny VIEW");
        let conv = format!("re-{}", uuid::Uuid::new_v4());
        let strangers_conv = format!("re-{}", uuid::Uuid::new_v4());
        for (id, a, b) in [(&conv, me, other), (&strangers_conv, other, stranger)] {
            sqlx::query("INSERT INTO dm_conversations (id, user1_id, user2_id) VALUES ($1, $2, $3)")
                .bind(id.clone())
                .bind(a)
                .bind(b)
                .execute(pool)
                .await
                .expect("conversation");
        }
        World { me, other, server, text: text as i64, hidden: hidden as i64, conv, strangers_conv, stranger }
    }

    async fn drop_world(pool: &sqlx::PgPool, w: &World) {
        let _ = sqlx::query("DELETE FROM servers WHERE id = $1").bind(&w.server).execute(pool).await;
        let ids: Vec<i32> = [w.me, w.other, w.stranger].iter().map(|u| *u as i32).collect();
        let _ = sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&ids).execute(pool).await;
    }

    async fn seen(state: &Arc<AppState>, user: i64, conn: u64, frame: &serde_json::Value) {
        let mut joined = HashSet::new();
        let r = crate::ws::handle_message(state, user, conn, "me", &frame.to_string(), &mut joined, "").await;
        assert_eq!(r, Ok(()), "never an Error: the chat view shows every Error to the person");
    }

    /// The client's frames, with this world's ids put in.
    fn seen_channel(id: i64) -> serde_json::Value {
        let mut f = fixture()["seen_channel"].clone();
        f["payload"]["channel_id"] = id.into();
        f
    }
    fn seen_dm(id: &str) -> serde_json::Value {
        let mut f = fixture()["seen_dm"].clone();
        f["payload"]["conversation_id"] = id.into();
        f
    }

    /// A channel seen on the desktop reaches the account's phone and tablet,
    /// and nothing else: not the desktop's own socket, not a socket of the
    /// account that did not announce the capability, not the phone's
    /// delivery socket, not another member of the server.
    #[tokio::test]
    async fn a_seen_channel_reaches_only_the_accounts_other_capable_connections() {
        let Some(pool) = crate::migrator::test_pool(4).await else { return };
        let w = world(&pool).await;
        let state = app(&pool);
        let (desktop, mut desktop_rx) = conn(&state, w.me, "desk", true, false);
        let (_tab, mut tab_rx) = conn(&state, w.me, "desk", true, false); // another tab, same session
        let (_phone, mut phone_rx) = conn(&state, w.me, "phone", true, false);
        let (_old, mut old_rx) = conn(&state, w.me, "old", false, false);
        let (_pocket, mut pocket_rx) = conn(&state, w.me, "phone", true, true);
        let (_theirs, mut theirs_rx) = conn(&state, w.other, "theirs", true, false);

        seen(&state, w.me, desktop, &seen_channel(w.text)).await;

        let want = serde_json::json!({
            "type": "ConversationRead",
            "payload": { "server_id": w.server, "channel_ids": [w.text] },
        });
        assert_eq!(reads(&mut phone_rx), vec![want.clone()], "the phone is told, ids only");
        assert_eq!(reads(&mut tab_rx), vec![want], "another tab of the same browser is another connection");
        assert!(reads(&mut desktop_rx).is_empty(), "never the connection that read it");
        assert!(reads(&mut old_rx).is_empty(), "never a client that does not know the frame");
        assert!(reads(&mut pocket_rx).is_empty(), "never the Android app's delivery socket");
        assert!(reads(&mut theirs_rx).is_empty(), "never another account");

        // The frame's shape is the client's fixture, word for word.
        let mut fixture_frame = fixture()["read_channel"].clone();
        fixture_frame["payload"]["server_id"] = w.server.clone().into();
        fixture_frame["payload"]["channel_ids"] = serde_json::json!([w.text]);
        let ours = serde_json::to_value(ServerMessage::ConversationRead {
            server_id: Some(w.server.clone()),
            channel_ids: vec![w.text],
            whole_server: false,
            conversation_id: None,
        })
        .unwrap();
        assert_eq!(ours, fixture_frame);
        drop_world(&pool, &w).await;
    }

    /// A read the account may not make tells nobody: a channel hidden from
    /// it, a channel that does not exist, a DM it is not in, a frame naming
    /// both or neither. The control is the same account's DM, which is told.
    #[tokio::test]
    async fn a_refused_read_tells_nobody() {
        let Some(pool) = crate::migrator::test_pool(4).await else { return };
        let w = world(&pool).await;
        let state = app(&pool);
        let (desktop, _desktop_rx) = conn(&state, w.me, "desk", true, false);
        let (_phone, mut phone_rx) = conn(&state, w.me, "phone", true, false);

        seen(&state, w.me, desktop, &seen_channel(w.hidden)).await;
        assert!(reads(&mut phone_rx).is_empty(), "a channel the account cannot VIEW");
        seen(&state, w.me, desktop, &seen_channel(i32::MAX as i64)).await;
        assert!(reads(&mut phone_rx).is_empty(), "a channel that does not exist");
        seen(&state, w.me, desktop, &seen_dm(&w.strangers_conv)).await;
        assert!(reads(&mut phone_rx).is_empty(), "a DM between two other people");
        seen(&state, w.me, desktop, &seen_dm(&"x".repeat(MAX_CONVERSATION_ID_LEN + 1))).await;
        assert!(reads(&mut phone_rx).is_empty(), "not a conversation id at all");
        let both = serde_json::json!({ "type": "ConversationSeen", "payload": { "channel_id": w.text, "conversation_id": w.conv } });
        seen(&state, w.me, desktop, &both).await;
        let neither = serde_json::json!({ "type": "ConversationSeen", "payload": {} });
        seen(&state, w.me, desktop, &neither).await;
        assert!(reads(&mut phone_rx).is_empty(), "both, or neither");

        // CONTROL: the account's own DM is told, as its fixture says.
        seen(&state, w.me, desktop, &seen_dm(&w.conv)).await;
        let mut want = fixture()["read_dm"].clone();
        want["payload"]["conversation_id"] = w.conv.clone().into();
        assert_eq!(reads(&mut phone_rx), vec![want], "the account's own DM");
        drop_world(&pool, &w).await;
    }

    /// `POST /servers/:id/read` tells the account's OTHER sessions, after the
    /// write: every channel it marked and `whole_server`, and not the hidden
    /// channel it did not mark. Not the session that asked (it took its own
    /// away), not another member. A refused one (not a member) tells nobody.
    #[tokio::test]
    async fn a_server_marked_read_reaches_the_accounts_other_sessions_only() {
        let Some(pool) = crate::migrator::test_pool(4).await else { return };
        let w = world(&pool).await;
        let state = app(&pool);
        let (_desktop, mut desktop_rx) = conn(&state, w.me, "desk", true, false);
        let (_phone, mut phone_rx) = conn(&state, w.me, "phone", true, false);
        let (_theirs, mut theirs_rx) = conn(&state, w.other, "theirs", true, false);
        let mut asker = claims(w.me);
        asker.sid = "desk".into();

        let r = crate::server_handlers::mark_server_read(State(state.clone()), Path(w.server.clone()), Extension(asker))
            .await
            .into_response();
        assert_eq!(r.status(), StatusCode::OK);
        let mut want = fixture()["read_server"].clone();
        want["payload"]["server_id"] = w.server.clone().into();
        want["payload"]["channel_ids"] = serde_json::json!([w.text]);
        assert_eq!(reads(&mut phone_rx), vec![want], "the phone: the server, the channel it may see, whole_server");
        assert!(reads(&mut desktop_rx).is_empty(), "never the session that marked it");
        assert!(reads(&mut theirs_rx).is_empty(), "never another member");

        // Refused: the stranger is no member. Their phone hears nothing.
        let (_sphone, mut sphone_rx) = conn(&state, w.stranger, "sphone", true, false);
        let mut stranger = claims(w.stranger);
        stranger.sid = "sdesk".into();
        let r = crate::server_handlers::mark_server_read(State(state.clone()), Path(w.server.clone()), Extension(stranger))
            .await
            .into_response();
        assert_eq!(r.status(), StatusCode::FORBIDDEN);
        assert!(reads(&mut sphone_rx).is_empty(), "a refused read tells nobody");
        drop_world(&pool, &w).await;
    }

    /// For a browser whose page is not running: the read is logged beside the
    /// frames its worker asks about, only when it can close something (a
    /// message of that conversation is logged before it), and once per
    /// message.
    #[tokio::test]
    async fn a_read_is_logged_for_the_push_worker_only_when_it_closes_something() {
        let Some(pool) = crate::migrator::test_pool(4).await else { return };
        let w = world(&pool).await;
        let state = app(&pool);
        let (desktop, _rx) = conn(&state, w.me, "desk", true, false);
        state.web_push_watch(w.me);
        let log_len = |s: &Arc<AppState>| s.web_push_log.get(&w.me).map(|q| q.len()).unwrap_or(0);

        seen(&state, w.me, desktop, &seen_dm(&w.conv)).await;
        assert_eq!(log_len(&state), 0, "nothing of that conversation logged: nothing to close");

        state.web_push_record(
            w.me,
            ServerMessage::DirectMessage {
                message_id: "m1".into(),
                conversation_id: w.conv.clone(),
                sender: UserInfo::new(w.other, "other".into()),
                content: "CIPHERTEXT".into(),
                timestamp: 0,
            },
        );
        seen(&state, w.me, desktop, &seen_dm(&w.conv)).await;
        assert_eq!(log_len(&state), 2, "after a message of it: logged");
        seen(&state, w.me, desktop, &seen_dm(&w.conv)).await;
        assert_eq!(log_len(&state), 2, "the same read again: once per message");
        seen(&state, w.me, desktop, &seen_channel(w.text)).await;
        assert_eq!(log_len(&state), 2, "a channel with no message logged: not logged");
        drop_world(&pool, &w).await;
    }
}
