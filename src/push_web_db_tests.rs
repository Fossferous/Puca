//! Web Push against a real database (TEST_DATABASE_URL only; they skip without
//! it, like every DB test here — see CLAUDE.md). The transport is a recorder,
//! so these test the DECISIONS — who is rung, who is pruned, what the worker is
//! told — over the real SQL; the wire is tested in wake/webpush.rs.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::to_bytes;
use axum::extract::{Extension, State};
use axum::http::StatusCode;
use axum::response::Response;
use axum::Json;

use crate::auth::Claims;
use crate::protocol::{ServerMessage, UserInfo};
use crate::push_web_handlers::{self as h, GatesBody, PendingRequest, SubscribeRequest, UnsubscribeRequest, UpdateGatesRequest};
use crate::state::AppState;
use crate::wake::sender::{self, WakeKind, WakeScope};
use crate::wake::webpush::{WebPushTarget, WebPushTransport};
use crate::wake::WakeError;

/// Records every push and answers from a script (Ok when it runs out).
#[derive(Default)]
struct Recorder {
    pushed: Mutex<Vec<String>>,
    script: Mutex<VecDeque<Result<(), WakeError>>>,
}

struct RecorderHandle(Arc<Recorder>);

#[async_trait::async_trait]
impl WebPushTransport for RecorderHandle {
    async fn push(&self, target: &WebPushTarget) -> Result<(), WakeError> {
        self.0.pushed.lock().unwrap().push(target.endpoint.clone());
        self.0.script.lock().unwrap().pop_front().unwrap_or(Ok(()))
    }
    fn public_key(&self) -> Option<String> {
        Some("BPUBLIC".into())
    }
}

impl Recorder {
    fn count(&self) -> usize {
        self.pushed.lock().unwrap().len()
    }
    fn pushed_to(&self, ep: &str) -> usize {
        self.pushed.lock().unwrap().iter().filter(|e| *e == ep).count()
    }
}

async fn setup() -> Option<(sqlx::PgPool, Arc<AppState>, Arc<Recorder>)> {
    let pool = crate::migrator::test_pool(4).await?;
    let rec = Arc::new(Recorder::default());
    let state = AppState::new_with_web_push(
        pool.clone(),
        "test-secret".into(),
        None,
        Arc::new(crate::wake::NullWake),
        Arc::new(RecorderHandle(rec.clone())),
    );
    // The privacy jitter (up to 3 s per ring task) only slows these down.
    state.web_push_jitter_ms.store(0, std::sync::atomic::Ordering::Relaxed);
    Some((pool, state, rec))
}

/// A user with a live session; returns the claims a request from it carries.
/// `ls` = "Stay signed in" (30-day tokens) or not (24-hour tokens).
async fn signed_in_with(pool: &sqlx::PgPool, tag: &str, ls: bool) -> Claims {
    let username = format!("wp_{tag}_{}", uuid::Uuid::new_v4());
    let (id,): (i32,) = sqlx::query_as("INSERT INTO users (username, salt, verifier) VALUES ($1, '00', '00') RETURNING id")
        .bind(&username)
        .fetch_one(pool)
        .await
        .expect("insert user");
    let (tv,): (i32,) = sqlx::query_as("SELECT token_version FROM users WHERE id = $1").bind(id).fetch_one(pool).await.unwrap();
    let sid = new_session(pool, id as i64).await;
    Claims {
        sub: id as i64,
        username,
        exp: chrono::Utc::now().timestamp() + 3600,
        tv,
        sst: chrono::Utc::now().timestamp(),
        sid,
        ls,
    }
}

async fn signed_in(pool: &sqlx::PgPool, tag: &str) -> Claims {
    signed_in_with(pool, tag, true).await
}

/// Another sign-in of the same user: a new session row, a new sid.
async fn new_session(pool: &sqlx::PgPool, user_id: i64) -> String {
    let sid = uuid::Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO token_sessions (sid, user_id) VALUES ($1, $2)")
        .bind(&sid)
        .bind(user_id as i32)
        .execute(pool)
        .await
        .expect("insert session");
    sid
}

async fn drop_user(pool: &sqlx::PgPool, c: &Claims) {
    let _ = sqlx::query("DELETE FROM users WHERE id = $1").bind(c.sub as i32).execute(pool).await;
}

fn browser_keys() -> (String, String) {
    let (_, t) = crate::wake::webpush::tests::browser("https://fcm.googleapis.com/x");
    use base64::Engine;
    let b = base64::engine::general_purpose::URL_SAFE_NO_PAD;
    (b.encode(&t.p256dh), b.encode(&t.auth))
}

fn endpoint() -> String {
    format!("https://fcm.googleapis.com/fcm/send/{}", uuid::Uuid::new_v4())
}

async fn body_json(r: Response) -> (StatusCode, serde_json::Value) {
    let status = r.status();
    let bytes = to_bytes(r.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null))
}

async fn try_subscribe(state: &Arc<AppState>, c: &Claims, ep: &str, gates: GatesBody, takeover: bool) -> (StatusCode, serde_json::Value) {
    let (p256dh, auth) = browser_keys();
    body_json(
        h::subscribe(
            State(state.clone()),
            Extension(c.clone()),
            Json(SubscribeRequest { endpoint: ep.into(), p256dh, auth, gates, takeover }),
        )
        .await,
    )
    .await
}

async fn subscribe(state: &Arc<AppState>, c: &Claims, ep: &str, gates: GatesBody) -> (i64, String) {
    let (status, v) = try_subscribe(state, c, ep, gates, false).await;
    assert_eq!(status, StatusCode::OK, "{v}");
    (v["id"].as_i64().unwrap(), v["secret"].as_str().unwrap().to_string())
}

async fn pending(state: &Arc<AppState>, id: i64, secret: &str) -> (StatusCode, serde_json::Value) {
    body_json(h::pending(State(state.clone()), Json(PendingRequest { id, secret: secret.into() })).await).await
}

async fn rows_for(pool: &sqlx::PgPool, c: &Claims) -> i64 {
    sqlx::query_as::<_, (i64,)>("SELECT COUNT(*) FROM web_push_subscriptions WHERE user_id = $1")
        .bind(c.sub as i32)
        .fetch_one(pool)
        .await
        .unwrap()
        .0
}

/// Let time pass for a subscription: its 30-second coalescing and any backoff
/// are over (the failure COUNT is kept).
async fn later(pool: &sqlx::PgPool, sub_id: i64) {
    sqlx::query(
        "UPDATE web_push_subscriptions SET last_push_at = last_push_at - INTERVAL '1 hour', \
         last_failure_at = last_failure_at - INTERVAL '7 hours' WHERE id = $1",
    )
    .bind(sub_id)
    .execute(pool)
    .await
    .unwrap();
}

fn dm_from(sender: &Claims, conv: &str) -> ServerMessage {
    ServerMessage::DirectMessage {
        message_id: "m".into(),
        conversation_id: conv.into(),
        sender: UserInfo::new(sender.sub, sender.username.clone()),
        content: "CIPHERTEXT".into(),
        timestamp: 0,
    }
}

/// What a DM needs to be handed over at all: a conversation between the two, and the
/// recipient's consent (here, a friendship). The pending route re-runs that gate on every
/// DirectMessage it names (ws::still_entitled), as the Android delivery socket does.
async fn may_dm(pool: &sqlx::PgPool, a: &Claims, b: &Claims) {
    sqlx::query("INSERT INTO dm_conversations (id, user1_id, user2_id) VALUES ($1, $2, $3)")
        .bind(format!("wp-{}", uuid::Uuid::new_v4()))
        .bind(a.sub)
        .bind(b.sub)
        .execute(pool)
        .await
        .expect("conversation");
    sqlx::query("INSERT INTO friends (user1_id, user2_id) VALUES ($1, $2)")
        .bind(a.sub)
        .bind(b.sub)
        .execute(pool)
        .await
        .expect("friends");
}

/// A live connection of the session `sid`, as the WebSocket would register it.
fn connect(state: &Arc<AppState>, c: &Claims, sid: &str) -> u64 {
    let (tx, rx) = tokio::sync::mpsc::channel(8);
    std::mem::forget(rx); // keep the channel open: a closed one is a dead socket
    state.register_session(c.sub, c.username.clone(), tx, false, None, sid.to_string()).0
}

/// Wait for the spawned ring task to have pushed `want` times, then a little
/// longer so a push that should NOT happen has had its chance.
async fn settle(rec: &Recorder, want: usize) -> usize {
    for _ in 0..50 {
        if rec.count() >= want {
            break;
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
    tokio::time::sleep(Duration::from_millis(200)).await;
    rec.count()
}

/// The whole round: subscribe, a DM is logged, the push goes out, the worker
/// asks what knocked and is told who — not what — and a wrong secret learns
/// nothing.
#[tokio::test]
async fn a_dm_rings_the_browser_and_the_worker_learns_only_who() {
    let Some((pool, state, rec)) = setup().await else { return };
    let me = signed_in(&pool, "me").await;
    let alice = signed_in(&pool, "alice").await;
    may_dm(&pool, &me, &alice).await;
    let ep = endpoint();
    let (id, secret) = subscribe(&state, &me, &ep, GatesBody::default()).await;

    // What `wake_user_scoped` logs before it rings.
    state.web_push_record(me.sub, dm_from(&alice, "conv-1"));
    let rung = sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(alice.sub)).await;
    assert_eq!(rung, 1);
    assert_eq!(rec.pushed.lock().unwrap().as_slice(), &[ep.clone()]);

    let (status, v) = pending(&state, id, &secret).await;
    assert_eq!(status, StatusCode::OK);
    let items = v["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["title"], format!("{} sent you a message", alice.username));
    assert_eq!(items[0]["body"], "New message");
    assert_eq!(items[0]["nav"], "dm:conv-1");
    assert!(!v.to_string().contains("CIPHERTEXT"));
    // Told once: the next wake's worker is not told about it again.
    let (_, again) = pending(&state, id, &secret).await;
    assert_eq!(again["items"].as_array().unwrap().len(), 0);

    // Wrong secret and unknown id: one answer, nothing learned.
    let (s1, _) = pending(&state, id, "wrong").await;
    let (s2, _) = pending(&state, id + 1_000_000, &secret).await;
    assert_eq!((s1, s2), (StatusCode::NOT_FOUND, StatusCode::NOT_FOUND));

    drop_user(&pool, &me).await;
    drop_user(&pool, &alice).await;
}

/// Every way a session ends stops its pushes AND its worker's secret — and the
/// dead row is deleted when next looked at.
#[tokio::test]
async fn every_way_of_signing_a_device_out_stops_its_pushes() {
    let Some((pool, state, rec)) = setup().await else { return };

    // 1. Session revoked (sign out this session from another device).
    let me = signed_in(&pool, "rev").await;
    let (id, secret) = subscribe(&state, &me, &endpoint(), GatesBody::default()).await;
    sqlx::query("UPDATE token_sessions SET revoked_at = NOW() WHERE sid = $1").bind(&me.sid).execute(&pool).await.unwrap();
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(1)).await, 0);
    assert_eq!(rec.count(), 0, "no push for a revoked session");
    assert_eq!(rows_for(&pool, &me).await, 0, "and its row is gone");
    let (status, _) = pending(&state, id, &secret).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    drop_user(&pool, &me).await;

    // 2. token_version bumped (sign out everywhere, password change).
    let me = signed_in(&pool, "tv").await;
    let (id, secret) = subscribe(&state, &me, &endpoint(), GatesBody::default()).await;
    sqlx::query("UPDATE users SET token_version = token_version + 1 WHERE id = $1").bind(me.sub as i32).execute(&pool).await.unwrap();
    // The worker asks first this time: 410, and the row goes.
    let (status, _) = pending(&state, id, &secret).await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(rows_for(&pool, &me).await, 0);
    drop_user(&pool, &me).await;

    // 3. This session signs itself out.
    let me = signed_in(&pool, "out").await;
    subscribe(&state, &me, &endpoint(), GatesBody::default()).await;
    let r = crate::handlers::logout_session(State(state.clone()), Extension(me.clone())).await;
    assert_eq!(axum::response::IntoResponse::into_response(r).status(), StatusCode::OK);
    assert_eq!(rows_for(&pool, &me).await, 0, "sign-out deletes this session's subscription");
    drop_user(&pool, &me).await;

    // 4. The session's absolute cap has passed.
    let mut me = signed_in(&pool, "cap").await;
    me.ls = false;
    me.sst = chrono::Utc::now().timestamp() - crate::auth::session_cap_secs(false) - 60;
    subscribe(&state, &me, &endpoint(), GatesBody::default()).await;
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(1)).await, 0);
    assert_eq!(rec.count(), 0);
    drop_user(&pool, &me).await;

    // 5. The device the session proved itself on is revoked.
    let me = signed_in(&pool, "dev").await;
    let device_id = uuid::Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO devices (id, user_id, device_pub, sign_pub, name, platform, auth_record, auth_sig) \
         VALUES ($1, $2, 'x25519:AA', 'ed25519:AA', 'test', 'windows', '{}', 'x')",
    )
    .bind(&device_id)
    .bind(me.sub as i32)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE token_sessions SET device_id = $1 WHERE sid = $2").bind(&device_id).bind(&me.sid).execute(&pool).await.unwrap();
    let (id, secret) = subscribe(&state, &me, &endpoint(), GatesBody::default()).await;
    sqlx::query("UPDATE devices SET revoked_at = NOW() WHERE id = $1").bind(&device_id).execute(&pool).await.unwrap();
    let (status, _) = pending(&state, id, &secret).await;
    assert_eq!(status, StatusCode::GONE, "the worker's secret dies with the device");
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(1)).await, 0);
    assert_eq!(rec.count(), 0);
    drop_user(&pool, &me).await;

    // Control: a live session on the same state IS rung — the zeros above
    // are the revocations, not a transport that never sends.
    let me = signed_in(&pool, "live").await;
    subscribe(&state, &me, &endpoint(), GatesBody::default()).await;
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(1)).await, 1);
    drop_user(&pool, &me).await;
}

/// A session is dead once its last token lapsed unrenewed — 24 hours after
/// its last mint without "Stay signed in", 30 days with it — although nothing
/// revoked it and its cap is weeks away. A shared computer's browser must not
/// keep showing "alice sent you a message" for the rest of the month, nor its
/// worker's secret keep reading the titles.
#[tokio::test]
async fn a_lapsed_sign_in_stops_the_pushes_and_the_secret() {
    let Some((pool, state, rec)) = setup().await else { return };

    // A 24-hour session whose last token was minted 25 hours ago.
    let short = signed_in_with(&pool, "lapsed", false).await;
    let (id, secret) = subscribe(&state, &short, &endpoint(), GatesBody::default()).await;
    sqlx::query("UPDATE token_sessions SET last_seen_at = NOW() - INTERVAL '25 hours' WHERE sid = $1")
        .bind(&short.sid)
        .execute(&pool)
        .await
        .unwrap();
    let (status, _) = pending(&state, id, &secret).await;
    assert_eq!(status, StatusCode::GONE, "the worker's secret dies with the sign-in");
    assert_eq!(sender::ring_web_now(&state, short.sub, WakeKind::DirectMessage, &WakeScope::dm(1)).await, 0);
    assert_eq!(rec.count(), 0, "no push for a lapsed sign-in");
    assert_eq!(rows_for(&pool, &short).await, 0);

    // Controls: the same 25 hours on a "Stay signed in" session is still
    // live (its tokens last 30 days), and so is a 24-hour one minted 23
    // hours ago.
    let long = signed_in_with(&pool, "long", true).await;
    subscribe(&state, &long, &endpoint(), GatesBody::default()).await;
    sqlx::query("UPDATE token_sessions SET last_seen_at = NOW() - INTERVAL '25 hours' WHERE sid = $1")
        .bind(&long.sid)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(sender::ring_web_now(&state, long.sub, WakeKind::DirectMessage, &WakeScope::dm(1)).await, 1);
    let recent = signed_in_with(&pool, "recent", false).await;
    subscribe(&state, &recent, &endpoint(), GatesBody::default()).await;
    sqlx::query("UPDATE token_sessions SET last_seen_at = NOW() - INTERVAL '23 hours' WHERE sid = $1")
        .bind(&recent.sid)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(sender::ring_web_now(&state, recent.sub, WakeKind::DirectMessage, &WakeScope::dm(1)).await, 1);

    for c in [&short, &long, &recent] {
        drop_user(&pool, c).await;
    }
}

/// The device's mutes and blocks, and the user's notification settings, are
/// applied before anything is sent.
#[tokio::test]
async fn mutes_blocks_and_settings_are_honoured_before_sending() {
    let Some((pool, state, rec)) = setup().await else { return };
    let me = signed_in(&pool, "gates").await;
    let (id, _) = subscribe(
        &state,
        &me,
        &endpoint(),
        GatesBody { muted_servers: vec!["srv-muted".into()], muted_channels: vec![77], blocked_ids: vec![13] },
    )
    .await;
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::ChannelMessage, &WakeScope::channel("srv-muted", 1, 2)).await, 0);
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::ChannelMessage, &WakeScope::channel("srv-1", 77, 2)).await, 0);
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(13)).await, 0);
    assert_eq!(rec.count(), 0, "nothing reached the push service");
    // Control.
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::ChannelMessage, &WakeScope::channel("srv-1", 1, 2)).await, 1);
    later(&pool, id).await;

    // The device changed its mutes: the new set applies.
    let r = h::update_gates(
        State(state.clone()),
        Extension(me.clone()),
        Json(UpdateGatesRequest { id, gates: GatesBody { muted_channels: vec![1], ..GatesBody::default() } }),
    )
    .await;
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::ChannelMessage, &WakeScope::channel("srv-1", 1, 2)).await, 0);
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::ChannelMessage, &WakeScope::channel("srv-muted", 5, 2)).await, 1);
    later(&pool, id).await;
    // Someone else cannot change them.
    let other = signed_in(&pool, "other").await;
    let r = h::update_gates(State(state.clone()), Extension(other.clone()), Json(UpdateGatesRequest { id, gates: GatesBody::default() })).await;
    assert_eq!(r.status(), StatusCode::NOT_FOUND);

    // The user's own notification settings (notification_preferences).
    sqlx::query("INSERT INTO notification_preferences (user_id, push_dms) VALUES ($1, false)")
        .bind(me.sub as i32)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(2)).await, 0, "DMs off");
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::ChannelMessage, &WakeScope::channel("s", 5, 2)).await, 1, "channel messages still on");

    drop_user(&pool, &me).await;
    drop_user(&pool, &other).await;
}

/// A browser's push address moves to another account ONLY on that account's
/// explicit tap (`takeover`): a re-registration at app start after someone
/// else signed in on a shared browser is refused, so they are never opted in
/// by the previous person. And only the owner can remove theirs.
#[tokio::test]
async fn a_browser_moves_to_another_account_only_on_its_own_tap() {
    let Some((pool, state, rec)) = setup().await else { return };
    let a = signed_in(&pool, "a").await;
    let b = signed_in(&pool, "b").await;
    let ep = endpoint();
    let (id_a, secret_a) = subscribe(&state, &a, &ep, GatesBody::default()).await;

    // B's app starts on the same browser and re-registers silently: refused.
    let (status, v) = try_subscribe(&state, &b, &ep, GatesBody::default(), false).await;
    assert_eq!(status, StatusCode::CONFLICT, "{v}");
    assert_eq!(rows_for(&pool, &a).await, 1, "A's row is untouched");
    assert_eq!(rows_for(&pool, &b).await, 0, "and B is not subscribed");
    let (s, _) = pending(&state, id_a, &secret_a).await;
    assert_eq!(s, StatusCode::OK, "A's secret still works: nothing moved");

    // B taps the switch: now it moves, with a new secret.
    let (status, v) = try_subscribe(&state, &b, &ep, GatesBody::default(), true).await;
    assert_eq!(status, StatusCode::OK, "{v}");
    assert_eq!(rows_for(&pool, &a).await, 0, "A is no longer rung on B's browser");
    assert_eq!(rows_for(&pool, &b).await, 1);
    let (s, _) = pending(&state, v["id"].as_i64().unwrap(), &secret_a).await;
    assert_eq!(s, StatusCode::NOT_FOUND, "A's old secret is dead");
    assert_eq!(sender::ring_web_now(&state, a.sub, WakeKind::DirectMessage, &WakeScope::dm(9)).await, 0);
    assert_eq!(rec.count(), 0);

    let r = h::unsubscribe(State(state.clone()), Extension(a.clone()), Json(UnsubscribeRequest { endpoint: ep.clone() })).await;
    assert_eq!(body_json(r).await.1["removed"], false, "A cannot remove B's subscription");
    let r = h::unsubscribe(State(state.clone()), Extension(b.clone()), Json(UnsubscribeRequest { endpoint: ep.clone() })).await;
    assert_eq!(body_json(r).await.1["removed"], true);
    assert_eq!(rows_for(&pool, &b).await, 0);
    drop_user(&pool, &a).await;
    drop_user(&pool, &b).await;
}

/// The start-up PATCH from a NEW session (signed in again after the old one
/// ended) must not revive the old row or its secret: 404, and the client
/// registers afresh with a new secret.
#[tokio::test]
async fn a_new_session_cannot_revive_an_old_subscription() {
    let Some((pool, state, rec)) = setup().await else { return };
    let me = signed_in(&pool, "revive").await;
    let ep = endpoint();
    let (id, old_secret) = subscribe(&state, &me, &ep, GatesBody::default()).await;
    // Sign out everywhere, then sign in again on the same browser.
    sqlx::query("UPDATE token_sessions SET revoked_at = NOW() WHERE sid = $1").bind(&me.sid).execute(&pool).await.unwrap();
    let again = Claims { sid: new_session(&pool, me.sub).await, ..me.clone() };

    let r = h::update_gates(State(state.clone()), Extension(again.clone()), Json(UpdateGatesRequest { id, gates: GatesBody::default() })).await;
    assert_eq!(r.status(), StatusCode::NOT_FOUND, "no rebind to the new session");
    let (sid,): (String,) = sqlx::query_as("SELECT sid FROM web_push_subscriptions WHERE id = $1").bind(id).fetch_one(&pool).await.unwrap();
    assert_eq!(sid, me.sid, "the row still belongs to the ended session");
    let (s, _) = pending(&state, id, &old_secret).await;
    assert_eq!(s, StatusCode::GONE, "and its copied secret reads nothing");

    // The client's answer to that 404: register afresh — a new secret.
    let (new_id, new_secret) = subscribe(&state, &again, &ep, GatesBody::default()).await;
    assert_ne!(new_secret, old_secret);
    let (s, _) = pending(&state, new_id, &old_secret).await;
    assert_eq!(s, StatusCode::NOT_FOUND, "the old secret stays dead");
    let (s, _) = pending(&state, new_id, &new_secret).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(2)).await, 1);
    assert_eq!(rec.count(), 1);
    // The same session's own PATCH still works (control).
    let r = h::update_gates(State(state.clone()), Extension(again.clone()), Json(UpdateGatesRequest { id: new_id, gates: GatesBody::default() })).await;
    assert_eq!(r.status(), StatusCode::OK);
    drop_user(&pool, &me).await;
}

/// Only a 404/410 prunes at once. Other failures back off, and a row that has
/// failed for a day is given up on (a rotated VAPID key answers 403 forever).
#[tokio::test]
async fn failures_back_off_and_a_day_of_them_gives_up() {
    let Some((pool, state, rec)) = setup().await else { return };
    let me = signed_in(&pool, "prune").await;
    let (id, _) = subscribe(&state, &me, &endpoint(), GatesBody::default()).await;
    rec.script.lock().unwrap().push_back(Err(WakeError::Transient("HTTP 503".into())));
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(2)).await, 0);
    assert_eq!(rows_for(&pool, &me).await, 1, "an outage keeps the subscription");
    // Backing off: the next event does not even try.
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(2)).await, 0);
    assert_eq!(rec.count(), 1, "no retry inside the backoff");
    // Once it is over, it tries; a 410 then prunes at once.
    later(&pool, id).await;
    rec.script.lock().unwrap().push_back(Err(WakeError::Unregistered));
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(2)).await, 0);
    assert_eq!(rec.count(), 2);
    assert_eq!(rows_for(&pool, &me).await, 0, "a 410 prunes it");

    // A 403 after a key rotation: kept for now, given up on after a day.
    let (id, _) = subscribe(&state, &me, &endpoint(), GatesBody::default()).await;
    rec.script.lock().unwrap().push_back(Err(WakeError::Auth("HTTP 403".into())));
    sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(2)).await;
    assert_eq!(rows_for(&pool, &me).await, 1, "one 403 prunes nothing");
    sqlx::query("UPDATE web_push_subscriptions SET failures = $2, failing_since = NOW() - INTERVAL '25 hours' WHERE id = $1")
        .bind(id)
        .bind(sender::GIVE_UP_FAILURES)
        .execute(&pool)
        .await
        .unwrap();
    later(&pool, id).await;
    let before = rec.count();
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(2)).await, 0);
    assert_eq!(rec.count(), before, "a given-up row is not pushed to");
    assert_eq!(rows_for(&pool, &me).await, 0, "and is deleted");

    // A success clears the count (control for the backoff above).
    let (id, _) = subscribe(&state, &me, &endpoint(), GatesBody::default()).await;
    sqlx::query("UPDATE web_push_subscriptions SET failures = 3, failing_since = NOW() WHERE id = $1").bind(id).execute(&pool).await.unwrap();
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(2)).await, 1, "no last_failure_at: due");
    let (failures,): (i32,) = sqlx::query_as("SELECT failures FROM web_push_subscriptions WHERE id = $1").bind(id).fetch_one(&pool).await.unwrap();
    assert_eq!(failures, 0);
    drop_user(&pool, &me).await;
}

/// Coalescing is PER BROWSER and no event is dropped: a push to one browser
/// for a channel the other muted must not hold back the DM that follows for
/// the other — and a burst is still one push per browser.
#[tokio::test]
async fn one_browsers_push_never_holds_back_anothers() {
    let Some((pool, state, rec)) = setup().await else { return };
    let me = signed_in(&pool, "burst").await;
    let phone = endpoint();
    let laptop = endpoint();
    subscribe(&state, &me, &phone, GatesBody { muted_channels: vec![77], ..GatesBody::default() }).await;
    let laptop_claims = Claims { sid: new_session(&pool, me.sub).await, ..me.clone() };
    subscribe(&state, &laptop_claims, &laptop, GatesBody::default()).await;
    let frame = dm_from(&me, "c");

    // Channel 77: muted on the phone, so only the laptop is rung.
    sender::wake_user_scoped(&state, me.sub, WakeKind::ChannelMessage, WakeScope::channel("s", 77, 2), &frame, false);
    assert_eq!(settle(&rec, 1).await, 1);
    assert_eq!((rec.pushed_to(&phone), rec.pushed_to(&laptop)), (0, 1));
    // The DM right after it rings the phone; the laptop is coalescing.
    sender::wake_user_scoped(&state, me.sub, WakeKind::DirectMessage, WakeScope::dm(2), &frame, false);
    assert_eq!(settle(&rec, 2).await, 2);
    assert_eq!((rec.pushed_to(&phone), rec.pushed_to(&laptop)), (1, 1));
    // A burst behind it: nobody is rung again.
    for _ in 0..5 {
        sender::wake_user_scoped(&state, me.sub, WakeKind::DirectMessage, WakeScope::dm(2), &frame, false);
    }
    assert_eq!(settle(&rec, 3).await, 2, "one push per browser per burst");
    assert!(state.web_push_queue.is_empty(), "the ring task finished and left nothing behind");
    drop_user(&pool, &me).await;
}

/// THE PER-BROWSER RULE. The desktop app being open must not silence the
/// phone (the Android phone in the same position is notified), but the
/// browser that subscribed being open must not be pushed to: it has the frame
/// and notifies itself. And what it saw while open is not named later.
#[tokio::test]
async fn a_browser_is_rung_when_it_is_away_whatever_the_other_devices_do() {
    let Some((pool, state, rec)) = setup().await else { return };
    let me = signed_in(&pool, "perbrowser").await;
    let alice = signed_in(&pool, "alice2").await;
    may_dm(&pool, &me, &alice).await;
    let (id, secret) = subscribe(&state, &me, &endpoint(), GatesBody::default()).await;

    // 1. The desktop app (another session) is connected; the phone is not.
    let desktop_sid = uuid::Uuid::new_v4().to_string();
    let _desktop = connect(&state, &me, &desktop_sid);
    let frame = dm_from(&alice, "conv-a");
    assert!(state.send_to_user(me.sub, frame.clone()), "the desktop takes the frame");
    sender::wake_user_scoped(&state, me.sub, WakeKind::DirectMessage, WakeScope::dm(alice.sub), &frame, true);
    assert_eq!(settle(&rec, 1).await, 1, "the phone is rung although the desktop app is open");
    let (_, v) = pending(&state, id, &secret).await;
    assert_eq!(v["items"][0]["nav"], "dm:conv-a");
    later(&pool, id).await;

    // 2. The phone's own browser opens: no push, and its worker is told nothing.
    let phone_conn = connect(&state, &me, &me.sid);
    state.web_push_record(me.sub, dm_from(&alice, "conv-b"));
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(alice.sub)).await, 0);
    assert_eq!(rec.count(), 1, "no push to a browser that is open");
    let (_, v) = pending(&state, id, &secret).await;
    assert_eq!(v["items"].as_array().unwrap().len(), 0, "the open app has it");

    // 3. The phone goes away again: conv-b, seen while it was open, is not
    // named; what arrives after is.
    state.web_push_record(me.sub, dm_from(&alice, "conv-c"));
    state.unregister_session(me.sub, phone_conn);
    state.web_push_record(me.sub, dm_from(&alice, "conv-d"));
    assert_eq!(sender::ring_web_now(&state, me.sub, WakeKind::DirectMessage, &WakeScope::dm(alice.sub)).await, 1);
    let (_, v) = pending(&state, id, &secret).await;
    let navs: Vec<&str> = v["items"].as_array().unwrap().iter().map(|i| i["nav"].as_str().unwrap()).collect();
    assert_eq!(navs, vec!["dm:conv-d"], "only what arrived while it was away");

    drop_user(&pool, &me).await;
    drop_user(&pool, &alice).await;
}

/// THE BACKGROUNDED PHONE. An iPhone's Home Screen app (or an Android phone's
/// web app) gone to the background is frozen within seconds, but its socket
/// stays up until the server's 75 s idle reaper takes it. Until this change
/// that browser counted as open the whole time: no push for a message in the
/// first minute or so, and the frozen page showed nothing either. Its page now
/// says so (`SetPushAway`), and from that moment it is rung like a closed one;
/// back on screen, it is not.
#[tokio::test]
async fn a_phone_in_the_background_is_rung_although_its_socket_is_still_up() {
    let Some((pool, state, rec)) = setup().await else { return };
    let me = signed_in(&pool, "background").await;
    let alice = signed_in(&pool, "alice3").await;
    may_dm(&pool, &me, &alice).await;
    let (id, secret) = subscribe(&state, &me, &endpoint(), GatesBody::default()).await;
    let phone = connect(&state, &me, &me.sid);

    // On screen: not rung (control).
    let seen = dm_from(&alice, "conv-seen");
    sender::wake_user_scoped(&state, me.sub, WakeKind::DirectMessage, WakeScope::dm(alice.sub), &seen, true);
    assert_eq!(settle(&rec, 1).await, 0, "a page on screen shows it itself");

    // To the background: the very next message rings it, its socket still up.
    assert!(state.set_conn_push_away(me.sub, phone, true));
    let missed = dm_from(&alice, "conv-missed");
    sender::wake_user_scoped(&state, me.sub, WakeKind::DirectMessage, WakeScope::dm(alice.sub), &missed, true);
    assert_eq!(settle(&rec, 1).await, 1, "rung while the socket is up");
    assert!(state.conn_ids_of(me.sub).contains(&phone), "the socket really was still there");
    let (_, v) = pending(&state, id, &secret).await;
    let navs: Vec<&str> = v["items"].as_array().unwrap().iter().map(|i| i["nav"].as_str().unwrap()).collect();
    assert_eq!(navs, vec!["dm:conv-missed"], "named: what arrived after it left, not what it had on screen");

    // Back on screen: not rung again, whatever arrives (past the coalescing).
    later(&pool, id).await;
    assert!(state.set_conn_push_away(me.sub, phone, false));
    let on_screen = dm_from(&alice, "conv-on-screen");
    sender::wake_user_scoped(&state, me.sub, WakeKind::DirectMessage, WakeScope::dm(alice.sub), &on_screen, true);
    assert_eq!(settle(&rec, 2).await, 1, "on screen again: no push");

    drop_user(&pool, &me).await;
    drop_user(&pool, &alice).await;
}

/// The reply in a back-and-forth. The phone is woken for a DM, opens Púca,
/// replies, switches away, and the answer comes a few seconds later: that is
/// a NEW burst (it answered the last ring), so the 30 s coalescing must not
/// swallow it — the frozen page could not show it either. CONTROL: a phone
/// that never came back is still one push per burst.
#[tokio::test]
async fn the_answer_after_you_reply_and_switch_away_is_pushed() {
    let Some((pool, state, rec)) = setup().await else { return };
    let me = signed_in(&pool, "reply").await;
    let alice = signed_in(&pool, "alice5").await;
    may_dm(&pool, &me, &alice).await;
    let phone_ep = endpoint();
    let (id, secret) = subscribe(&state, &me, &phone_ep, GatesBody::default()).await;
    let phone = connect(&state, &me, &me.sid);
    // A second browser of the same account that stays in the background: the control.
    let tablet = Claims { sid: new_session(&pool, me.sub).await, ..me.clone() };
    let tablet_ep = endpoint();
    subscribe(&state, &tablet, &tablet_ep, GatesBody::default()).await;
    let tablet_conn = connect(&state, &tablet, &tablet.sid);
    state.set_conn_push_away(me.sub, phone, true);
    state.set_conn_push_away(me.sub, tablet_conn, true);

    let first = dm_from(&alice, "conv-1");
    sender::wake_user_scoped(&state, me.sub, WakeKind::DirectMessage, WakeScope::dm(alice.sub), &first, true);
    assert_eq!(settle(&rec, 2).await, 2, "both woken for the first message");
    let _ = pending(&state, id, &secret).await;

    // The phone opens Púca from it, replies, and switches away again (the
    // database counts seconds since the push, rounded, so they go by).
    tokio::time::sleep(Duration::from_millis(1600)).await;
    state.set_conn_push_away(me.sub, phone, false);
    state.set_conn_push_away(me.sub, phone, true);
    let answer = dm_from(&alice, "conv-1");
    sender::wake_user_scoped(&state, me.sub, WakeKind::DirectMessage, WakeScope::dm(alice.sub), &answer, true);
    assert_eq!(settle(&rec, 3).await, 3, "a new burst for the phone");
    assert_eq!(rec.pushed_to(&phone_ep), 2, "the answer woke the phone, well inside 30 s");
    assert_eq!(rec.pushed_to(&tablet_ep), 1, "CONTROL: the tablet never came back: still one push per burst");
    let (_, v) = pending(&state, id, &secret).await;
    assert_eq!(v["items"].as_array().unwrap().len(), 1, "and its worker names it: {v}");

    // And the phone, still away, is one push per burst again.
    let more = dm_from(&alice, "conv-1");
    sender::wake_user_scoped(&state, me.sub, WakeKind::DirectMessage, WakeScope::dm(alice.sub), &more, true);
    assert_eq!(settle(&rec, 4).await, 3, "no second push inside the new burst");

    drop_user(&pool, &me).await;
    drop_user(&pool, &alice).await;
}

/// A message that reached the page while it was on screen does not wake it
/// once it has left: the ring task waits a random moment (the privacy
/// jitter, up to 3 s) before it looks, and a person who reads a message and
/// switches away within it would be woken to a worker with nothing to name —
/// the generic "New activity in Púca". Rung only for what came after.
#[tokio::test]
async fn what_the_page_had_before_it_left_wakes_nothing() {
    let Some((pool, state, rec)) = setup().await else { return };
    let me = signed_in(&pool, "jitter").await;
    let alice = signed_in(&pool, "alice4").await;
    may_dm(&pool, &me, &alice).await;
    let (id, secret) = subscribe(&state, &me, &endpoint(), GatesBody::default()).await;
    let phone = connect(&state, &me, &me.sid);

    // Delivered to the open page and queued for ringing. The ring task is
    // spawned on this (single-threaded) runtime and cannot run before the
    // next await, so the page goes to the background first.
    let seen = dm_from(&alice, "conv-seen");
    assert!(state.send_to_user(me.sub, seen.clone()));
    sender::wake_user_scoped(&state, me.sub, WakeKind::DirectMessage, WakeScope::dm(alice.sub), &seen, true);
    state.set_conn_push_away(me.sub, phone, true);
    assert_eq!(settle(&rec, 1).await, 0, "what it had on screen is no reason to wake it");

    // CONTROL: the next message is.
    let missed = dm_from(&alice, "conv-missed");
    sender::wake_user_scoped(&state, me.sub, WakeKind::DirectMessage, WakeScope::dm(alice.sub), &missed, true);
    assert_eq!(settle(&rec, 1).await, 1);
    let (_, v) = pending(&state, id, &secret).await;
    assert_eq!(v["items"].as_array().unwrap().len(), 1, "{v}");
    assert_eq!(v["items"][0]["nav"], "dm:conv-missed");

    // The same for a socket that closes inside the jitter (an old client's
    // way of leaving): its earlier message wakes nothing.
    let other = signed_in(&pool, "closing").await;
    may_dm(&pool, &other, &alice).await;
    subscribe(&state, &other, &endpoint(), GatesBody::default()).await;
    let laptop = connect(&state, &other, &other.sid);
    let before = rec.count();
    let seen = dm_from(&alice, "conv-laptop");
    sender::wake_user_scoped(&state, other.sub, WakeKind::DirectMessage, WakeScope::dm(alice.sub), &seen, true);
    state.unregister_session(other.sub, laptop);
    assert_eq!(settle(&rec, before + 1).await, before, "nothing new since it closed");

    drop_user(&pool, &me).await;
    drop_user(&pool, &other).await;
    drop_user(&pool, &alice).await;
}

/// The test button pushes to THIS session's browser only, now.
#[tokio::test]
async fn the_test_button_rings_only_the_calling_sessions_browser() {
    let Some((pool, state, rec)) = setup().await else { return };
    let me = signed_in(&pool, "test").await;
    let ep_here = endpoint();
    subscribe(&state, &me, &ep_here, GatesBody::default()).await;
    // A second session (another browser) of the same account.
    let other_session = Claims { sid: new_session(&pool, me.sub).await, ..me.clone() };
    subscribe(&state, &other_session, &endpoint(), GatesBody::default()).await;

    let (status, v) = body_json(h::send_test(State(state.clone()), Extension(me.clone())).await).await;
    assert_eq!(status, StatusCode::OK, "{v}");
    assert_eq!(v["sent"], 1);
    assert_eq!(rec.pushed.lock().unwrap().as_slice(), &[ep_here]);
    drop_user(&pool, &me).await;
}

/// A token from before the sid claim cannot subscribe: nothing could ever
/// revoke the row it would make.
#[tokio::test]
async fn a_session_that_cannot_be_revoked_cannot_subscribe() {
    let Some((pool, state, _rec)) = setup().await else { return };
    let me = signed_in(&pool, "legacy").await;
    let legacy = Claims { sid: String::new(), ..me.clone() };
    let (s, _) = try_subscribe(&state, &legacy, &endpoint(), GatesBody::default(), false).await;
    assert_eq!(s, StatusCode::CONFLICT);
    // A sid with no session row behind it: the same.
    let ghost = Claims { sid: "no-such-session".into(), ..me.clone() };
    let (s, _) = try_subscribe(&state, &ghost, &endpoint(), GatesBody::default(), false).await;
    assert_eq!(s, StatusCode::CONFLICT);
    // And an endpoint off the push-service list is refused.
    let (s, _) = try_subscribe(&state, &me, "https://10.20.30.40/push", GatesBody::default(), false).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(rows_for(&pool, &me).await, 0);
    drop_user(&pool, &me).await;
}

/// The worker is told only of what the member may see NOW. A channel message was logged while
/// they could see its channel, and before the worker asked the channel was crossed for them, or
/// its collection was (docs/USER_GUIDE.md, Collections and permissions), or they were taken off
/// the server: none of those may be named ("bob sent a message" says who posted, where and
/// when). Until 0.9.863 the route reported what it had logged with no re-check, where the
/// Android delivery socket re-checked the same frames. A DM from someone who has blocked them
/// since goes the same way. CONTROLS: a channel nothing happened to, and a DM from a friend.
#[tokio::test]
async fn the_worker_is_told_only_of_what_the_member_still_sees() {
    let Some((pool, state, _rec)) = setup().await else { return };
    let me = signed_in(&pool, "viewer").await;
    let bob = signed_in(&pool, "poster").await;
    let carol = signed_in(&pool, "friend").await;
    let dave = signed_in(&pool, "blocker").await;
    may_dm(&pool, &me, &carol).await;
    may_dm(&pool, &me, &dave).await;
    let (id, secret) = subscribe(&state, &me, &endpoint(), GatesBody::default()).await;

    // One of bob's servers per case, me a member of each, one text channel in each.
    let mut servers: Vec<(&str, String, i32, Option<i32>)> = Vec::new();
    for case in ["crossed", "collection", "removed", "kept"] {
        let sid = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO servers (id, name, owner_id) VALUES ($1, $2, $3)")
            .bind(&sid)
            .bind(format!("wp-{case}"))
            .bind(bob.sub as i32)
            .execute(&pool)
            .await
            .expect("server");
        for who in [&bob, &me] {
            sqlx::query("INSERT INTO server_members (server_id, user_id) VALUES ($1, $2)")
                .bind(&sid)
                .bind(who.sub as i32)
                .execute(&pool)
                .await
                .expect("member");
        }
        let _: (i64,) = sqlx::query_as(
            "INSERT INTO server_roles (server_id, name, color, permissions, position, is_default) \
             VALUES ($1, '@everyone', '#99AAB5', $2, 0, true) RETURNING id",
        )
        .bind(&sid)
        .bind(crate::permissions::Permissions::VIEW_CHANNEL.bits() as i64)
        .fetch_one(&pool)
        .await
        .expect("@everyone");
        let parent: Option<i32> = if case == "collection" {
            let (c,): (i32,) = sqlx::query_as("INSERT INTO channels (server_id, name, type) VALUES ($1, $2, $3) RETURNING id")
                .bind(&sid)
                .bind("shelf")
                .bind(2)
                .fetch_one(&pool)
                .await
                .expect("collection");
            Some(c)
        } else {
            None
        };
        let (channel,): (i32,) =
            sqlx::query_as("INSERT INTO channels (server_id, name, type, parent_id) VALUES ($1, $2, $3, $4) RETURNING id")
                .bind(&sid)
                .bind("general")
                .bind(0)
                .bind(parent)
                .fetch_one(&pool)
                .await
                .expect("channel");
        servers.push((case, sid, channel, parent));
    }
    for (_, sid, channel, _) in &servers {
        state.web_push_record(
            me.sub,
            ServerMessage::MessageNotification {
                server_id: sid.clone(),
                channel_id: *channel as i64,
                message_id: "m".into(),
                author: UserInfo::new(bob.sub, bob.username.clone()),
            },
        );
    }
    state.web_push_record(me.sub, dm_from(&carol, "conv-friend"));
    state.web_push_record(me.sub, dm_from(&dave, "conv-blocker"));

    // What lands between the message and the worker asking.
    let deny = |sid: String, channel: i32| {
        let pool = pool.clone();
        async move {
            sqlx::query(
                "INSERT INTO channel_permission_overwrites (channel_id, role_id, allow, deny) \
                 SELECT $1, id, 0, $2 FROM server_roles WHERE server_id = $3 AND is_default",
            )
            .bind(channel as i64)
            .bind(crate::permissions::Permissions::VIEW_CHANNEL.bits() as i64)
            .bind(sid)
            .execute(&pool)
            .await
            .expect("deny");
        }
    };
    let case = |name: &str| servers.iter().find(|s| s.0 == name).cloned().unwrap();
    let crossed = case("crossed");
    deny(crossed.1.clone(), crossed.2).await;
    let collection = case("collection");
    deny(collection.1.clone(), collection.3.unwrap()).await;
    let removed = case("removed");
    sqlx::query("DELETE FROM server_members WHERE server_id = $1 AND user_id = $2")
        .bind(&removed.1)
        .bind(me.sub as i32)
        .execute(&pool)
        .await
        .expect("removed");
    sqlx::query("INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2)")
        .bind(dave.sub as i32)
        .bind(me.sub as i32)
        .execute(&pool)
        .await
        .expect("block");

    let (status, v) = pending(&state, id, &secret).await;
    for (_, sid, _, _) in &servers {
        let _ = sqlx::query("DELETE FROM servers WHERE id = $1").bind(sid).execute(&pool).await;
    }
    for c in [&me, &bob, &carol, &dave] {
        drop_user(&pool, c).await;
    }

    assert_eq!(status, StatusCode::OK, "{v}");
    let mut tags: Vec<String> = v["items"].as_array().unwrap().iter().map(|i| i["tag"].as_str().unwrap().to_string()).collect();
    tags.sort();
    let mut want = vec![format!("chan:{}", case("kept").1), "dm:conv-friend".to_string()];
    want.sort();
    assert_eq!(tags, want, "only the channel nothing happened to, and the friend's DM: {v}");
}

/// Read on another device (src/read_elsewhere.rs): a DM the worker showed is
/// read on the desktop, and the worker woken by the next push is told so in
/// `read`, beside what is new, and the read DM is not shown again. Through the
/// real dispatch (the desktop's `ConversationSeen`) and the real route.
#[tokio::test]
async fn a_dm_read_on_another_device_reaches_the_next_wake_as_read() {
    let Some((pool, state, _rec)) = setup().await else { return };
    let me = signed_in(&pool, "re_me").await;
    let alice = signed_in(&pool, "re_alice").await;
    may_dm(&pool, &me, &alice).await;
    let (conv,): (String,) = sqlx::query_as("SELECT id FROM dm_conversations WHERE user1_id = $1 AND user2_id = $2")
        .bind(me.sub)
        .bind(alice.sub)
        .fetch_one(&pool)
        .await
        .expect("their conversation");
    let (id, secret) = subscribe(&state, &me, &endpoint(), GatesBody::default()).await;

    state.web_push_record(me.sub, dm_from(&alice, &conv));
    let (_, first) = pending(&state, id, &secret).await;
    assert_eq!(first["items"][0]["tag"], format!("dm:{conv}"), "shown: {first}");
    assert_eq!(first["read"], serde_json::json!([]));

    // The desktop (another session of the account) has it in front of the person.
    let desk_sid = new_session(&pool, me.sub).await;
    let desk = connect(&state, &me, &desk_sid);
    let seen = serde_json::json!({ "type": "ConversationSeen", "payload": { "conversation_id": conv } }).to_string();
    let mut joined = std::collections::HashSet::new();
    assert_eq!(crate::ws::handle_message(&state, me.sub, desk, &me.username, &seen, &mut joined, "").await, Ok(()));

    // Then something new, in another conversation.
    state.web_push_record(me.sub, dm_from(&alice, "conv-other"));
    let (status, v) = pending(&state, id, &secret).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["items"].as_array().unwrap().len(), 1, "{v}");
    assert_eq!(v["items"][0]["tag"], "dm:conv-other");
    assert_eq!(v["read"], serde_json::json!([{ "tag": format!("dm:{conv}") }]), "ids only");
    assert!(!v.to_string().contains("CIPHERTEXT"));

    // CONTROL: told once; the next wake hears of neither again.
    let (_, again) = pending(&state, id, &secret).await;
    assert_eq!(again["items"], serde_json::json!([]));
    assert_eq!(again["read"], serde_json::json!([]));

    drop_user(&pool, &me).await;
    drop_user(&pool, &alice).await;
}
