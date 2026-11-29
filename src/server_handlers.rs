//! Server, Channel, and Message Handlers
//!
//! REST API handlers for multi-server architecture.

use axum::{
    extract::{Json, Path, State},
    http::StatusCode,
    response::IntoResponse,
    Extension,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use uuid::Uuid;

use crate::auth::Claims;
use crate::protocol::{ServerGoneReason, ServerMessage};
use crate::state::AppState;

// --- DTOs ---

#[derive(Deserialize)]
pub struct CreateServerRequest {
    pub name: String,
}

#[derive(Serialize)]
pub struct ServerResponse {
    pub id: String,
    pub name: String,
    pub owner_id: i64,
    pub created_at: String,
    pub icon_file_id: Option<String>,
    pub description: Option<String>,
    /// Server-admin policy: clients must require media E2EE for calls here.
    pub require_media_e2ee: bool,
    /// Clips (docs/CLIPS.md): owner-enabled replay-buffer posting; longest clip
    /// in seconds; optional pinned target text channel (None = clipper picks).
    pub clips_enabled: bool,
    pub clip_max_seconds: i32,
    pub clip_channel_id: Option<i64>,
    /// Discoverable via /discover. Was NEVER returned by any read endpoint until
    /// 2026-08-19, so the settings modal seeded its toggle from `?? false` and
    /// every Save on a public server silently wrote is_public=false (the PATCH
    /// sends the toggle unconditionally). NULL in legacy rows reads as false.
    pub is_public: bool,
    /// Minutes of inactivity before a voice member is moved to the AFK channel.
    /// Discord's option set (1|5|15|30|60); 15 was the old hardcoded value.
    pub afk_timeout_minutes: i32,
    /// Card games in voice calls (docs/GAMES.md): the owner's switch, off by
    /// default (migration 073). The client offers a table only when this is
    /// on AND the socket confirmed `games`.
    pub games_enabled: bool,
    /// The server mode that is on (docs/SERVER_MODES.md), None for none. Its
    /// presence is also how a client knows this backend has modes at all: an
    /// older one omits the field, and the client then offers none.
    pub active_mode_id: Option<i64>,
}

// --- ICE Configuration DTOs ---

#[derive(Serialize, Clone)]
pub struct IceServer {
    pub urls: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credential: Option<String>,
}

#[derive(Serialize)]
pub struct IceConfiguration {
    #[serde(rename = "iceServers")]
    pub ice_servers: Vec<IceServer>,
    #[serde(rename = "iceTransportPolicy")]
    pub ice_transport_policy: String,
}

// --- Server Handlers ---

/// Create a new server
pub async fn create_server(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(payload): Json<CreateServerRequest>,
) -> impl IntoResponse {
    // Cap the name up front: it is served unauthenticated via /discover and
    // stored unbounded otherwise (a storage + amplification lever). Trim, and
    // require 1..=100 characters (unicode-aware).
    let name = payload.name.trim();
    let name_len = name.chars().count();
    if name_len == 0 || name_len > 100 {
        return (
            StatusCode::BAD_REQUEST,
            "Server name must be 1-100 characters",
        )
            .into_response();
    }

    let server_id = Uuid::new_v4().to_string();

    // Create the server.
    //
    // INSERT ... SELECT ... FOR SHARE, not a plain VALUES: this row lock is what
    // serializes against a concurrent DELETE /account. That handler checks
    // "do you still own servers?" and then tombstones the users row inside a
    // transaction; without a shared lock point, a create committing between its
    // check and its commit would leave a server owned by an account that can
    // never authenticate again, stranding every member (no ownership-transfer
    // endpoint exists). Whichever side takes the users row first wins cleanly:
    // if the delete holds it, this SELECT re-evaluates after the commit and
    // sees deleted_at set, inserting nothing; if this holds it, the delete's
    // in-transaction re-check sees the new server and aborts.
    let result = sqlx::query(
        "INSERT INTO servers (id, name, owner_id) \
         SELECT $1, $2, id FROM users WHERE id = $3 AND deleted_at IS NULL FOR SHARE",
    )
    .bind(&server_id)
    .bind(name)
    .bind(claims.sub as i32)
    .execute(&state.pool)
    .await;

    match result {
        Err(e) => {
            tracing::error!("Failed to create server: {:?}", e);
            return (StatusCode::INTERNAL_SERVER_ERROR, "Failed to create server").into_response();
        }
        Ok(r) if r.rows_affected() == 0 => {
            tracing::warn!(
                "create_server refused: user {} is deleted or missing",
                claims.sub
            );
            return (StatusCode::CONFLICT, "This account is no longer active").into_response();
        }
        Ok(_) => {}
    }

    // Add owner as member
    let _ = sqlx::query("INSERT INTO server_members (server_id, user_id) VALUES ($1, $2)")
        .bind(&server_id)
        .bind(claims.sub as i32)
        .execute(&state.pool)
        .await;

    // Create the default channel set: a text channel and a voice channel (both
    // named "default", editable), plus an AFK voice channel. AFK sorts last.
    let _ = sqlx::query(
        "INSERT INTO channels (name, type, position, is_afk, server_id) VALUES \
            ('default', 0, 0, false, $1), \
            ('default', 1, 1, false, $1), \
            ('AFK', 1, 2, true, $1)",
    )
    .bind(&server_id)
    .execute(&state.pool)
    .await;

    // Create @everyone role (default, assigned to all members).
    //
    // ONE source of truth: Permissions::DEFAULT_MEMBER, plus STREAM. This list
    // used to be spelled out again here and had DRIFTED from DEFAULT_MEMBER —
    // it omitted ATTACH_FILES, ADD_REACTIONS, VIDEO and USE_VOICE_ACTIVITY, so
    // the constant that documents the default and the row actually written
    // disagreed. Nothing enforced those bits, which is why nobody noticed; it
    // also meant anyone reasoning from DEFAULT_MEMBER about what a member holds
    // (including an audit deciding whether enforcing a bit is safe) got the
    // wrong answer. Migration 046 backfills the same bits onto existing
    // @everyone roles so new and old servers agree.
    //
    // STREAM is not in DEFAULT_MEMBER but is granted here for the same reason
    // it is backfilled: screen sharing is unrestricted today, so a default that
    // withheld it would take the feature away the moment it is enforced.
    // MANAGE_TASKS is deliberately NOT granted by default.
    let everyone_perms = (crate::permissions::Permissions::DEFAULT_MEMBER
        | crate::permissions::Permissions::STREAM)
        .bits() as i64;
    let _ = sqlx::query(
        "INSERT INTO server_roles (server_id, name, color, permissions, position, is_default) VALUES ($1, '@everyone', '#99AAB5', $2, 0, true)"
    )
    .bind(&server_id)
    .bind(everyone_perms)
    .execute(&state.pool)
    .await;

    // Create Owner role with ADMINISTRATOR permission (1 << 22 = 4194304).
    // is_default MUST be the boolean literal `false`, not integer `0` — Postgres
    // rejects `0` for a BOOLEAN column, which silently failed this INSERT and left
    // every new server without an Owner role (M13). The decode MUST be i64:
    // server_roles.id is BIGSERIAL, and (i32,) fails with ColumnDecode, which
    // re-broke this same INSERT after M13.
    let owner_role_result: Result<(i64,), _> = sqlx::query_as(
        "INSERT INTO server_roles (server_id, name, color, permissions, position, is_default) VALUES ($1, 'Owner', '#F1C40F', 4194304, 100, false) RETURNING id"
    )
    .bind(&server_id)
    .fetch_one(&state.pool)
    .await;

    // Assign owner to Owner role
    match owner_role_result {
        Ok((owner_role_id,)) => {
            let _ = sqlx::query(
                "INSERT INTO member_roles (server_id, user_id, role_id) VALUES ($1, $2, $3)",
            )
            .bind(&server_id)
            .bind(claims.sub as i32)
            .bind(owner_role_id)
            .execute(&state.pool)
            .await;
        }
        Err(e) => {
            // Ownership still works via the servers.owner_id check, but log so a
            // recurring failure here (schema drift, etc.) is visible.
            tracing::error!(
                "Failed to create Owner role for server {}: {:?}",
                server_id,
                e
            );
        }
    }

    // Return the full server shape the client stores as `currentServer` —
    // omitting owner_id made the creator render as a non-owner (no settings,
    // no role management, no moderation tab) until the app was restarted.
    // Every field of ServerResponse, with the new row's defaults: the client
    // seats THIS object as currentServer, and a missing clip_max_seconds reads
    // as "this server predates clips" in Server Settings until a refetch.
    Json(serde_json::json!({
        "id": server_id,
        "name": payload.name,
        "owner_id": claims.sub,
        "is_public": false,
        "description": null,
        "icon_file_id": null,
        "require_media_e2ee": false,
        "clips_enabled": false,
        "clip_max_seconds": 120,
        "clip_channel_id": null,
        // Migration 073's column default: games are on for every server
        // (docs/GAMES.md, owner decision 2026-10-03), so the creator's
        // launcher shows without a refetch. Pinned to the row by
        // games::tests::db::games_are_on_by_default_for_new_and_existing_servers.
        "games_enabled": true,
        "active_mode_id": null
    }))
    .into_response()
}

// There is deliberately NO "default server" here.
//
// `GET /servers/default` used to take any valid JWT and INSERT a
// `server_members` row for a hardcoded well-known server id, with no invite
// and — decisively — no BAN check, while both legitimate join paths
// (invite_handlers::join_via_invite and server_handlers::join_public_server)
// check bans. So a user banned from that server rejoined it by calling this
// endpoint. Its create branch was broken in its own right: it inserted the
// server, the member row and three channels but NO roles, so with no
// `is_default` @everyone role `get_user_channel_permissions` resolved an empty
// base and every non-owner member held no VIEW_CHANNEL at all.
//
// Deleted rather than fixed: no shipped client calls it (frontend/src/
// components/Chat.tsx already carries "getOrCreateDefaultServer removed - no
// auto-join default server", and neither native crate has ever referenced it).
// If a seeded default server is ever wanted, it belongs in a migration that
// creates @everyone and Owner alongside it, joined through the normal
// ban-checked path — not minted lazily by whoever hits an endpoint first.
// Existing server_members rows for that id are untouched by the removal.

/// The pinned clips channel as THIS caller may see it: `Some(id)` only when
/// they can VIEW that channel of that server, else `None`.
///
/// The pin validator (update_server_settings) accepts any text channel of the
/// server — the owner chooses it, and a hidden staff channel is a legitimate
/// choice — while list_channels hides a VIEW-denied channel's existence from
/// a member entirely. Echoing the raw column therefore handed every member
/// (and a brand-new joiner, invite_handlers.rs) the integer id of a channel
/// the rest of the API refuses to admit exists (r2-5-L5-01). A member who
/// cannot see the pin cannot propose into it either (propose_clip re-gates
/// the target), so nulling it costs the entitled path nothing.
///
/// FAIL CLOSED: NotFound, NotMember, a channel that belongs to another server,
/// no VIEW bit and a resolver error (which get_user_channel_permissions maps
/// to NotFound, never a default-allow) all read as `None`.
pub async fn visible_clip_channel_id(
    pool: &sqlx::PgPool,
    user_id: i32,
    server_id: &str,
    clip_channel_id: Option<i32>,
) -> Option<i32> {
    let cid = clip_channel_id?;
    match crate::permissions::get_user_channel_permissions(pool, cid as i64, user_id as i64).await {
        crate::permissions::ChannelPermAccess::Allowed { server_id: sid, perms }
            if sid == server_id && perms.has(crate::permissions::Permissions::VIEW_CHANNEL) =>
        {
            Some(cid)
        }
        _ => None,
    }
}

/// List servers user is a member of
pub async fn list_servers(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> impl IntoResponse {
    // owner_id is INTEGER (i32), also include icon_file_id, description, and the E2EE policy.
    // Rail order is per-member (server_members.position, migration 036):
    // dragged-into-place servers first, never-ordered ones after by join age.
    let servers: Vec<(String, String, i32, String, Option<String>, Option<String>, bool, bool, i32, Option<i32>, bool, i32, bool, Option<i32>)> = sqlx::query_as(
        r#"
        SELECT s.id, s.name, s.owner_id, (replace(s.created_at::text, ' ', 'T') || 'Z') AS created_at, s.icon_file_id, s.description, s.require_media_e2ee, s.clips_enabled, s.clip_max_seconds, s.clip_channel_id, COALESCE(s.is_public, false), s.afk_timeout_minutes, s.games_enabled, s.active_mode_id
        FROM servers s
        JOIN server_members sm ON s.id = sm.server_id
        WHERE sm.user_id = $1
        ORDER BY sm.position ASC NULLS LAST, s.created_at ASC
        "#
    )
    .bind(claims.sub as i32)
    .fetch_all(&state.pool)
    .await
    .unwrap_or_default();

    // One VIEW resolve per pinned server (only servers that carry a pin cost a
    // query); a member's rail is short, and the alternative — the raw column —
    // is the hidden-channel id leak described on visible_clip_channel_id.
    let mut response: Vec<ServerResponse> = Vec::with_capacity(servers.len());
    for (id, name, owner_id, created_at, icon_file_id, description, require_media_e2ee, clips_enabled, clip_max_seconds, clip_channel_id, is_public, afk_timeout_minutes, games_enabled, active_mode_id) in servers {
        let clip_channel_id = visible_clip_channel_id(&state.pool, claims.sub as i32, &id, clip_channel_id).await;
        response.push(ServerResponse {
            id,
            name,
            owner_id: owner_id as i64,
            created_at,
            icon_file_id,
            description,
            require_media_e2ee,
            clips_enabled,
            clip_max_seconds,
            clip_channel_id: clip_channel_id.map(|c| c as i64),
            is_public,
            afk_timeout_minutes,
            games_enabled,
            active_mode_id: active_mode_id.map(|m| m as i64),
        });
    }

    Json(response)
}

#[derive(serde::Deserialize)]
pub struct ReorderServersRequest {
    /// Every server id the user wants ordered, in rail order.
    pub server_ids: Vec<String>,
}

/// PATCH /servers/reorder — persist the caller's personal server-rail order.
/// Only touches the caller's own membership rows, so no permission checks
/// beyond auth; ids the user isn't a member of simply update nothing.
pub async fn reorder_servers(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(payload): Json<ReorderServersRequest>,
) -> impl IntoResponse {
    // Bound the work (one round-trip per element, same rationale as
    // reorder_channels). Nobody is in this many servers.
    if payload.server_ids.len() > 200 {
        return (
            StatusCode::BAD_REQUEST,
            "Too many servers in one reorder request",
        )
            .into_response();
    }

    let mut tx = match state.pool.begin().await {
        Ok(t) => t,
        Err(e) => {
            tracing::error!("Failed to begin server reorder transaction: {:?}", e);
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to reorder servers",
            )
                .into_response();
        }
    };

    for (position, server_id) in payload.server_ids.iter().enumerate() {
        let result = sqlx::query(
            "UPDATE server_members SET position = $1 WHERE server_id = $2 AND user_id = $3",
        )
        .bind(position as i32)
        .bind(server_id)
        .bind(claims.sub as i32)
        .execute(&mut *tx)
        .await;
        if let Err(e) = result {
            tracing::error!("Failed to update server position: {:?}", e);
            let _ = tx.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to reorder servers",
            )
                .into_response();
        }
    }

    if let Err(e) = tx.commit().await {
        tracing::error!("Failed to commit server reorder: {:?}", e);
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to reorder servers",
        )
            .into_response();
    }

    StatusCode::OK.into_response()
}

/// Member response with online status
#[derive(Serialize)]
pub struct MemberResponse {
    pub id: i64,
    pub username: String,
    pub display_name: Option<String>,
    pub is_online: bool,
    /// Idle/away for an ONLINE member (`online`, `idle`, `away`); absent when
    /// offline. What the sockets were last told (src/presence.rs), so a poll
    /// never announces a change a push has not. Older clients ignore it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<crate::presence::PresenceStatus>,
}

/// List all members of a server with online status
pub async fn list_server_members(
    State(state): State<Arc<AppState>>,
    Path(server_id): Path<String>,
    Extension(claims): Extension<Claims>,
) -> impl IntoResponse {
    // Verify user is member of server
    let is_member: Option<(i32,)> =
        sqlx::query_as("SELECT 1 FROM server_members WHERE server_id = $1 AND user_id = $2")
            .bind(&server_id)
            .bind(claims.sub as i32)
            .fetch_optional(&state.pool)
            .await
            .unwrap_or(None);

    if is_member.is_none() {
        return (StatusCode::FORBIDDEN, "Not a member of this server").into_response();
    }

    // Get all members from database. users.id is INT4, so decode as i32 — decoding
    // into i64 makes query_as error, which .unwrap_or_default() would silently turn
    // into an empty member list.
    let members: Vec<(i32, String, Option<String>, bool)> = sqlx::query_as(
        r#"
        SELECT u.id, u.username, u.display_name, u.show_online_status
        FROM users u
        JOIN server_members sm ON u.id = sm.user_id
        WHERE sm.server_id = $1
        ORDER BY u.username ASC
        "#,
    )
    .bind(&server_id)
    .fetch_all(&state.pool)
    .await
    .unwrap_or_default();

    // A block in either direction reads as offline too, mirroring the WS
    // presence fan-out (ws::presence_audience) — the stock client polls this
    // list, so a REST reader without the block term hands a blocked co-member
    // the blocker's live transitions the push side was gated to withhold.
    // Fail CLOSED: if the block set cannot be read, everyone in this response
    // is offline rather than risk leaking one blocked pair.
    let blocked: Option<std::collections::HashSet<i64>> =
        match crate::dm_handlers::blocked_ids_for(&state.pool, claims.sub).await {
        Ok(set) => Some(set),
        Err(e) => {
            tracing::warn!(
                "list_server_members: block lookup failed, reporting every member offline: {:?}",
                e
            );
            None
        }
    };

    // Check which members are currently online (have active WebSocket session).
    // A member hiding their status reads as offline to everyone but themselves.
    let response: Vec<MemberResponse> = members
        .into_iter()
        .map(|(id, username, display_name, shows_online)| {
            let id = id as i64;
            let not_blocked = blocked.as_ref().is_some_and(|set| !set.contains(&id));
            let is_online = not_blocked
                && state.is_user_visibly_online(id)
                && (shows_online || id == claims.sub);
            MemberResponse {
                id,
                username,
                display_name,
                is_online,
                status: is_online.then(|| state.listing_status(id)),
            }
        })
        .collect();

    Json(response).into_response()
}

/// Join a server (by invite or ID)
pub async fn join_server(
    State(state): State<Arc<AppState>>,
    Path(server_id): Path<String>,
    Extension(claims): Extension<Claims>,
) -> impl IntoResponse {
    // Check if server exists, and whether it's publicly joinable. COALESCE so a
    // legacy NULL is_public decodes cleanly and is treated as private (the safe
    // default) rather than erroring into a misleading 404.
    let server_row: Option<(bool,)> =
        sqlx::query_as("SELECT COALESCE(is_public, false) FROM servers WHERE id = $1")
            .bind(&server_id)
            .fetch_optional(&state.pool)
            .await
            .unwrap_or(None);

    let is_public = match server_row {
        Some((is_public,)) => is_public,
        None => return (StatusCode::NOT_FOUND, "Server not found").into_response(),
    };

    // H2: a server UUID is not a secret (get_invite_info returns it
    // unauthenticated), so a bare /join must be gated. Private servers require an
    // invite — route through join_via_invite, which atomically validates and
    // consumes the invite (respecting max_uses / expiry / kicked-member rejoins).
    if !is_public {
        return (StatusCode::FORBIDDEN, "This server is invite-only").into_response();
    }

    // Check if user is banned. NOT `.unwrap_or(None)`: this is the only ban
    // gate on the path, and folding a query error into "not banned" would
    // re-admit a banned user on any transient failure. Refuse instead.
    let is_banned: Option<(i32,)> =
        match sqlx::query_as("SELECT 1 FROM bans WHERE server_id = $1 AND user_id = $2")
            .bind(&server_id)
            .bind(claims.sub as i32)
            .fetch_optional(&state.pool)
            .await
        {
            Ok(row) => row,
            Err(e) => {
                tracing::error!("join_server: ban lookup failed for server {}: {:?}", server_id, e);
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Could not verify ban status",
                )
                    .into_response();
            }
        };

    if is_banned.is_some() {
        return (StatusCode::FORBIDDEN, "You are banned from this server").into_response();
    }

    // Add user as member (ignore if already member)
    let _ = sqlx::query(
        "INSERT INTO server_members (server_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(&server_id)
    .bind(claims.sub as i32)
    .execute(&state.pool)
    .await;

    // Assign @everyone role to the new member
    let everyone_role: Option<(i64,)> =
        sqlx::query_as("SELECT id FROM server_roles WHERE server_id = $1 AND is_default = true")
            .bind(&server_id)
            .fetch_optional(&state.pool)
            .await
            .unwrap_or(None);

    if let Some((role_id,)) = everyone_role {
        let _ = sqlx::query(
            "INSERT INTO member_roles (server_id, user_id, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"
        )
        .bind(&server_id)
        .bind(claims.sub as i32)
        .bind(role_id)
        .execute(&state.pool)
        .await;
    }

    StatusCode::OK.into_response()
}

/// Leave a server (remove yourself as a member). The owner cannot leave their
/// own server — they must delete it instead (otherwise it would be ownerless).
pub async fn leave_server(
    State(state): State<Arc<AppState>>,
    Path(server_id): Path<String>,
    Extension(claims): Extension<Claims>,
) -> impl IntoResponse {
    let owner: Option<(i32,)> = sqlx::query_as("SELECT owner_id FROM servers WHERE id = $1")
        .bind(&server_id)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);

    match owner {
        None => return (StatusCode::NOT_FOUND, "Server not found").into_response(),
        Some((owner_id,)) if owner_id as i64 == claims.sub => {
            return (
                StatusCode::BAD_REQUEST,
                "The owner cannot leave; delete the server instead",
            )
                .into_response();
        }
        _ => {}
    }

    // Remove membership and any assigned roles.
    let _ = sqlx::query("DELETE FROM member_roles WHERE server_id = $1 AND user_id = $2")
        .bind(&server_id)
        .bind(claims.sub as i32)
        .execute(&state.pool)
        .await;
    let res = sqlx::query("DELETE FROM server_members WHERE server_id = $1 AND user_id = $2")
        .bind(&server_id)
        .bind(claims.sub as i32)
        .execute(&state.pool)
        .await;

    match res {
        Ok(r) if r.rows_affected() > 0 => {
            // Straight after that delete, as a kick does: this account's other
            // devices stop showing a server it has left. The sweep below finds
            // them no longer a member, so it says nothing to them about the list,
            // and the frame comes first so they know why the RoomLeft that follows
            // arrived. The device that pressed gets it too, and goes by its own
            // answer (Chat.tsx, ownDeparturesRef).
            state.send_to_user(
                claims.sub,
                ServerMessage::RemovedFromServer {
                    server_id: server_id.clone(),
                    reason: Some(ServerGoneReason::Left),
                },
            );
            // Server-side force-evict from any live voice/media room, exactly
            // as kick/ban do (moderation_handlers.rs). Without it a member who
            // leaves keeps their live voice/screen-share/remote-control session
            // until the socket happens to drop — they fail VIEW everywhere now,
            // so this cuts media immediately rather than trusting the client to
            // disconnect. Also rotates the channel key (revocation) via the same
            // path. Runs AFTER the membership delete so the viewer resolve sees
            // them as gone.
            crate::ws::broadcast_perms_changed_and_evict(&state, &server_id).await;
            StatusCode::OK.into_response()
        }
        Ok(_) => (StatusCode::NOT_FOUND, "You are not a member of this server").into_response(),
        Err(e) => {
            tracing::error!("Failed to leave server: {:?}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "Failed to leave server").into_response()
        }
    }
}

/// Delete a server (owner only). All children cascade via ON DELETE CASCADE
/// (channels → messages/reactions/pins, roles, members, invites, bans, ...).
pub async fn delete_server(
    State(state): State<Arc<AppState>>,
    Path(server_id): Path<String>,
    Extension(claims): Extension<Claims>,
) -> impl IntoResponse {
    let owner: Option<(i32,)> = sqlx::query_as("SELECT owner_id FROM servers WHERE id = $1")
        .bind(&server_id)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);

    match owner {
        None => return (StatusCode::NOT_FOUND, "Server not found").into_response(),
        Some((owner_id,)) if owner_id as i64 != claims.sub => {
            return (StatusCode::FORBIDDEN, "Only the server owner can delete it").into_response();
        }
        _ => {}
    }

    // Who and what the cascade takes, which nothing can say afterwards. Under the row's
    // lock: a join or a new channel waits for this and then finds the server gone, so
    // nobody gets in after the list was read and goes untold.
    let deleted: Result<(Vec<(i32,)>, Vec<(i32,)>), sqlx::Error> = async {
        let mut tx = state.pool.begin().await?;
        sqlx::query("SELECT id FROM servers WHERE id = $1 FOR UPDATE")
            .bind(&server_id)
            .execute(&mut *tx)
            .await?;
        let members = sqlx::query_as("SELECT user_id FROM server_members WHERE server_id = $1")
            .bind(&server_id)
            .fetch_all(&mut *tx)
            .await?;
        let channels = sqlx::query_as("SELECT id FROM channels WHERE server_id = $1")
            .bind(&server_id)
            .fetch_all(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM servers WHERE id = $1")
            .bind(&server_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok((members, channels))
    }
    .await;

    match deleted {
        Ok((members, channels)) => {
            // Straight after that commit, with no await in between, as a kick does:
            // every member's client drops the server now (the owner's other devices
            // too), and the rooms start emptying, detached, so a request cancelled
            // from here on cannot lose it. The frame comes first so that a client
            // knows why the RoomLeft that follows arrived.
            for (member,) in members {
                state.send_to_user(
                    member as i64,
                    ServerMessage::RemovedFromServer {
                        server_id: server_id.clone(),
                        reason: Some(ServerGoneReason::Disbanded),
                    },
                );
            }
            // Its channels went with it, and with them every card table.
            state.games.close_server(&state, &server_id, crate::games_wire::GameEndReason::ChannelDeleted);
            let channels: Vec<i32> = channels.into_iter().map(|(id,)| id).collect();
            crate::ws::start_server_deleted(&state, &server_id, channels).wait().await;
            StatusCode::NO_CONTENT.into_response()
        }
        Err(e) => {
            tracing::error!("Failed to delete server: {:?}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "Failed to delete server").into_response()
        }
    }
}

// --- Invite System DTOs ---

#[derive(Serialize)]
pub struct PublicServerResponse {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub member_count: i32,
}

#[derive(Deserialize)]
pub struct UpdateServerRequest {
    pub name: Option<String>,
    pub is_public: Option<bool>,
    pub description: Option<String>,
    pub icon_file_id: Option<String>,
    pub require_media_e2ee: Option<bool>,
    /// Clips policy (docs/CLIPS.md). `clip_channel_id`: Some(0)/Some(-1) clears the pin.
    pub clips_enabled: Option<bool>,
    pub clip_max_seconds: Option<i32>,
    pub clip_channel_id: Option<i64>,
    /// AFK auto-move window, minutes. Discord's option set only — see
    /// afk_timeout_valid; validated for an honest 400, with the DB CHECK
    /// (migration 052) as the backstop.
    pub afk_timeout_minutes: Option<i32>,
    /// Card games in voice calls (docs/GAMES.md). Switching it off ends every
    /// open table of this server (`GameEnded { disabled }`).
    pub games_enabled: Option<bool>,
}

/// Discord's AFK-timeout options, verbatim: 1, 5, 15, 30 or 60 minutes.
/// One authority shared by the handler validation and mirrored by the DB
/// CHECK in migration 052 — if this set ever changes, both move together.
pub fn afk_timeout_valid(minutes: i32) -> bool {
    matches!(minutes, 1 | 5 | 15 | 30 | 60)
}

// --- Invite Handlers ---

/// List public servers for discovery
pub async fn list_public_servers(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    // Single grouped query instead of an N+1 COUNT-per-server loop (each public
    // server used to cost its own round-trip on this unauthenticated route).
    // LEFT JOIN so a server with zero members still appears with count 0.
    // COUNT is BIGINT/INT8 in Postgres, so decode into i64 then cast.
    // Hard cap the row count: this route is UNAUTHENTICATED and returned EVERY
    // public server, so anyone could create many public servers and make each
    // anonymous request fan out an unbounded payload (bandwidth amplification).
    // A fixed ceiling bounds the response; a real ranked/paginated discovery is
    // a separate feature.
    let rows: Vec<(String, String, Option<String>, i64)> = sqlx::query_as(
        "SELECT s.id, s.name, s.description, COUNT(sm.server_id) AS member_count \
         FROM servers s \
         LEFT JOIN server_members sm ON sm.server_id = s.id \
         WHERE s.is_public = true \
         GROUP BY s.id, s.name, s.description \
         ORDER BY s.name ASC \
         LIMIT 200",
    )
    .fetch_all(&state.pool)
    .await
    .unwrap_or_default();

    let response: Vec<PublicServerResponse> = rows
        .into_iter()
        .map(|(id, name, description, count)| PublicServerResponse {
            id,
            name,
            description,
            member_count: count as i32,
        })
        .collect();

    Json(response)
}

/// Update server settings (owner only)
pub async fn update_server_settings(
    State(state): State<Arc<AppState>>,
    Path(server_id): Path<String>,
    Extension(claims): Extension<Claims>,
    Json(payload): Json<UpdateServerRequest>,
) -> impl IntoResponse {
    tracing::info!(">>> update_server_settings: server={}, is_public={:?}, description={:?}, icon_file_id={:?}, require_media_e2ee={:?}",
        server_id, payload.is_public, payload.description, payload.icon_file_id, payload.require_media_e2ee);

    // Verify user is owner (owner_id is INTEGER in PostgreSQL)
    let is_owner: Option<(i32,)> =
        sqlx::query_as("SELECT 1 FROM servers WHERE id = $1 AND owner_id = $2")
            .bind(&server_id)
            .bind(claims.sub as i32)
            .fetch_optional(&state.pool)
            .await
            .unwrap_or(None);

    if is_owner.is_none() {
        tracing::warn!(
            "update_server_settings: user {} is not owner of server {}",
            claims.sub,
            server_id
        );
        return (
            StatusCode::FORBIDDEN,
            "Only the owner can update server settings",
        )
            .into_response();
    }

    // Length caps: name and description are served (name via /discover) and
    // were stored unbounded. Trim-and-cap the same as create_server.
    if let Some(ref name) = payload.name {
        let n = name.trim().chars().count();
        if n == 0 || n > 100 {
            return (
                StatusCode::BAD_REQUEST,
                "Server name must be 1-100 characters",
            )
                .into_response();
        }
    }
    if let Some(ref desc) = payload.description {
        if desc.chars().count() > 1000 {
            return (
                StatusCode::BAD_REQUEST,
                "Server description must be at most 1000 characters",
            )
                .into_response();
        }
    }

    // Mass-assignment guard: an icon_file_id may only reference a file the
    // CALLER uploaded. Without this an owner could point the server icon at ANY
    // user's file by UUID — an IDOR on the blob — and, combined with the reclaim
    // hook below, DELETE that file out from under its owner by then replacing
    // the icon (the reclaim used to resolve the old blob's true uploader and
    // remove it on their behalf). An empty string clears the icon and is
    // allowed; any non-empty id must resolve to an upload owned by claims.sub.
    // An invalid-uuid string fails the ::uuid cast → None → refused.
    //
    // id::text is what gets stored: the cast accepts other spellings of a uuid, and
    // every guard on the column compares text.
    let mut canonical_icon: Option<String> = None;
    if let Some(ref icon_id) = payload.icon_file_id {
        if !icon_id.is_empty() {
            let owns: Option<(String,)> = sqlx::query_as(
                "SELECT id::text FROM uploaded_files WHERE id = $1::uuid AND uploader_id = $2",
            )
            .bind(icon_id)
            .bind(claims.sub as i32)
            .fetch_optional(&state.pool)
            .await
            .unwrap_or(None);
            let Some((canonical,)) = owns else {
                tracing::warn!(
                    "update_server_settings: user {} tried to set server {} icon to file {} they do not own",
                    claims.sub, server_id, icon_id
                );
                return (
                    StatusCode::FORBIDDEN,
                    "Server icon must be a file you uploaded",
                )
                    .into_response();
            };
            canonical_icon = Some(canonical);
        }
    }

    // AFK timeout: Discord's five options only, same honest-400-over-CHECK
    // rationale as the clips validation below.
    if let Some(mins) = payload.afk_timeout_minutes {
        if !afk_timeout_valid(mins) {
            return (
                StatusCode::BAD_REQUEST,
                "AFK timeout must be 1, 5, 15, 30 or 60 minutes",
            )
                .into_response();
        }
    }

    // Clips policy validation. Mirror the CHECK constraint (honest 400 instead
    // of a 23514 surfacing as 500), and pin the target channel to THIS server
    // (same class as the icon_file_id mass-assignment guard above).
    if let Some(secs) = payload.clip_max_seconds {
        if !(60..=600).contains(&secs) {
            return (StatusCode::BAD_REQUEST, "Longest clip must be between 1 and 10 minutes").into_response();
        }
    }
    let mut clip_channel_bind: Option<Option<i32>> = None; // Some(None) clears
    if let Some(cid) = payload.clip_channel_id {
        if cid <= 0 {
            clip_channel_bind = Some(None);
        } else {
            // Column is `type` (schema), not `channel_type` (API name); a query
            // error must not be swallowed into "not a text channel".
            let ok: Option<(i32,)> = match sqlx::query_as(
                "SELECT 1 FROM channels WHERE id = $1 AND server_id = $2 AND type = 0",
            )
            .bind(cid as i32)
            .bind(&server_id)
            .fetch_optional(&state.pool)
            .await
            {
                Ok(v) => v,
                Err(e) => { tracing::error!("update_server_settings: clip channel lookup failed: {e:?}"); return (StatusCode::INTERNAL_SERVER_ERROR, "Could not verify the clip channel").into_response(); }
            };
            if ok.is_none() {
                return (StatusCode::BAD_REQUEST, "Clips can only be pinned to a text channel of this server").into_response();
            }
            clip_channel_bind = Some(Some(cid as i32));
        }
    }

    // REQUIRED PIN (S1): refuse to CREATE the clips-enabled-with-no-channel
    // state — members can only experience it as breakage (the composer's
    // "no clips channel yet" dead end, propose_clip's 409). Judged on the
    // EFFECTIVE state (payload where given, else the current row), and
    // scoped to TRANSITIONS: a server already in the legacy state (configured
    // under the old "let the clipper choose" default) may keep re-saving it,
    // or the rule would hold every unrelated Overview save hostage — the
    // 0.8.118 client always sends all three clip fields, so a legacy owner's
    // rename would 400 here forever. Mirrors the client-side guard exactly.
    // One transaction from the guard's read to the UPDATE, with the row
    // locked: two concurrent owner PATCHes could otherwise each pass the
    // guard against the other's before-state and commit the combination the
    // guard exists to refuse (review finding F2 — A enables while pinned, B
    // clears the pin while disabled, both land).
    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(e) => {
            tracing::error!("update_server_settings: begin failed: {e:?}");
            return (StatusCode::INTERNAL_SERVER_ERROR, "Failed to save settings").into_response();
        }
    };
    if payload.clips_enabled.is_some() || clip_channel_bind.is_some() {
        let current: Option<(bool, Option<i32>)> = match sqlx::query_as(
            "SELECT clips_enabled, clip_channel_id FROM servers WHERE id = $1 FOR UPDATE",
        )
        .bind(&server_id)
        .fetch_optional(&mut *tx)
        .await
        {
            Ok(v) => v,
            Err(e) => {
                tracing::error!("update_server_settings: clips state lookup failed: {e:?}");
                return (StatusCode::INTERNAL_SERVER_ERROR, "Could not verify the clip settings").into_response();
            }
        };
        let (cur_enabled, cur_pin) = current.unwrap_or((false, None));
        let eff_enabled = payload.clips_enabled.unwrap_or(cur_enabled);
        let eff_pin = clip_channel_bind.map_or(cur_pin, |b| b);
        let already_broken = cur_enabled && cur_pin.is_none();
        if eff_enabled && eff_pin.is_none() && !already_broken {
            return (
                StatusCode::BAD_REQUEST,
                "Choose a clips channel before turning clips on — members cannot post clips until one is pinned",
            )
                .into_response();
        }
    }

    // Build a fully parameterized UPDATE — every value is bound, never
    // interpolated into the SQL string (removes the fragile manual quote-doubling
    // that was here and any SQL-injection risk it carried).
    let mut qb = sqlx::QueryBuilder::<sqlx::Postgres>::new("UPDATE servers SET ");
    let mut any = false;
    if let Some(enabled) = payload.clips_enabled {
        if any { qb.push(", "); }
        qb.push("clips_enabled = ").push_bind(enabled);
        any = true;
    }
    if let Some(enabled) = payload.games_enabled {
        if any { qb.push(", "); }
        qb.push("games_enabled = ").push_bind(enabled);
        any = true;
    }
    if let Some(secs) = payload.clip_max_seconds {
        if any { qb.push(", "); }
        qb.push("clip_max_seconds = ").push_bind(secs);
        any = true;
    }
    if let Some(bind) = clip_channel_bind {
        if any { qb.push(", "); }
        qb.push("clip_channel_id = ").push_bind(bind);
        any = true;
    }
    if let Some(ref name) = payload.name {
        if any {
            qb.push(", ");
        }
        qb.push("name = ").push_bind(name);
        any = true;
    }
    if let Some(is_public) = payload.is_public {
        if any {
            qb.push(", ");
        }
        qb.push("is_public = ").push_bind(is_public);
        any = true;
    }
    if let Some(require_media_e2ee) = payload.require_media_e2ee {
        if any {
            qb.push(", ");
        }
        qb.push("require_media_e2ee = ")
            .push_bind(require_media_e2ee);
        any = true;
    }
    if let Some(mins) = payload.afk_timeout_minutes {
        if any {
            qb.push(", ");
        }
        qb.push("afk_timeout_minutes = ").push_bind(mins);
        any = true;
    }
    if let Some(ref desc) = payload.description {
        if any {
            qb.push(", ");
        }
        qb.push("description = ").push_bind(desc);
        any = true;
    }
    if let Some(ref icon_id) = payload.icon_file_id {
        if any {
            qb.push(", ");
        }
        qb.push("icon_file_id = ").push_bind(canonical_icon.as_ref().unwrap_or(icon_id));
        any = true;
    }

    // M15 deletion hook, mirroring the avatar one: remember the icon we are
    // about to replace so its blob can be reclaimed after a successful update.
    // The reclaim keeps a file that also backs something else, like a mode's
    // background. It is CALLER-scoped (see the reclaim_file call below) — never the
    // old blob's uploader — so replacing an icon can only ever delete the caller's
    // own file.
    let old_icon: Option<(Option<String>,)> = if payload.icon_file_id.is_some() {
        sqlx::query_as("SELECT icon_file_id FROM servers WHERE id = $1")
            .bind(&server_id)
            .fetch_optional(&state.pool)
            .await
            .unwrap_or(None)
    } else {
        None
    };

    if !any {
        tracing::info!("update_server_settings: no updates to apply");
        return StatusCode::OK.into_response();
    }

    qb.push(" WHERE id = ").push_bind(&server_id);

    let updated = match qb.build().execute(&mut *tx).await {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("Failed to update server settings: {:?}", e);
            let _ = tx.rollback().await;
            return (StatusCode::INTERNAL_SERVER_ERROR, "Failed to save settings").into_response();
        }
    };
    // The commit and the games switch's tail run DETACHED, as one task this
    // handler waits for: axum drops the handler when the client goes away,
    // and a request dropped after the commit must still end the server's
    // tables (off) and still tell every online member (GamesEnabled) - the
    // shape start_perms_change has for kicks and bans. settle_switch ends
    // the tables (after the commit, so a GameCreate that re-reads the switch
    // after opening sees it off and closes its own table too) BEFORE the
    // push, so nobody sees the launcher go while their table is still up.
    // "Require encryption for calls" rides the same task: a member already in
    // a call must not go on sending what the policy now forbids because the
    // owner's request was dropped after its commit.
    let games_switch = payload.games_enabled;
    let media_policy_saved = payload.require_media_e2ee.is_some();
    let committed = {
        let state = Arc::clone(&state);
        let server_id = server_id.clone();
        tokio::spawn(async move {
            tx.commit().await?;
            if let Some(asked) = games_switch {
                crate::games::settle_switch(&state, &server_id, asked).await;
            }
            if media_policy_saved {
                push_media_e2ee_policy(&state, &server_id).await;
            }
            Ok::<(), sqlx::Error>(())
        })
        .await
        .unwrap_or_else(|e| Err(sqlx::Error::Protocol(format!("the settings commit task failed: {e}"))))
    };
    match committed {
        Ok(()) => {
            tracing::info!(
                "update_server_settings: rows_affected={}",
                updated.rows_affected()
            );
            if let (Some((Some(old),)), Some(new)) = (&old_icon, &payload.icon_file_id) {
                if old != new {
                    // Reclaim scoped to the CALLER, never the old blob's true
                    // uploader. remove_file's WHERE clause is uploader-scoped;
                    // resolving the old file's real uploader and passing it here
                    // (as this used to) let an owner delete ANOTHER user's file:
                    // set the icon to the victim's file UUID, then replace it.
                    // With the new-icon ownership check above, a legitimately set
                    // icon was always uploaded by the caller, so caller-scoped
                    // reclaim still frees it; an icon uploaded by someone else is
                    // left as a (GC-able) orphan rather than deleted.
                    crate::upload_handlers::reclaim_file(&state.pool, old, claims.sub).await;
                }
            }
            StatusCode::OK.into_response()
        }
        Err(e) => {
            tracing::error!("Failed to update server settings: {:?}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "Failed to save settings").into_response()
        }
    }
}

/// "Require encryption for calls" was saved for `server_id`: tell every
/// online member at once (`ServerMessage::MediaE2eeRequired`), with the value
/// STORED, so a call already running applies it (audit 2026-10, second
/// review). Until this existed only the owner's own client refetched the
/// setting; every other member's call went on under whatever their server
/// list said when it was fetched, and on an engine that cannot encrypt that
/// meant sending and playing media the policy had just forbidden. Called
/// after the change committed. A read that fails pushes nothing: members then
/// see the setting on their next server-list fetch, as before. Answers how
/// many members at least one frame reached.
pub(crate) async fn push_media_e2ee_policy(state: &AppState, server_id: &str) -> usize {
    let stored = match sqlx::query_scalar::<_, bool>("SELECT require_media_e2ee FROM servers WHERE id = $1")
        .bind(server_id)
        .fetch_one(&state.pool)
        .await
    {
        Ok(v) => v,
        Err(e) => {
            tracing::error!("media e2ee policy: read for server {} failed: {}", server_id, e);
            return 0;
        }
    };
    let members = match sqlx::query_as::<_, (i32,)>("SELECT user_id FROM server_members WHERE server_id = $1")
        .bind(server_id)
        .fetch_all(&state.pool)
        .await
    {
        Ok(rows) => rows,
        Err(e) => {
            tracing::error!("media e2ee policy: member fetch for server {} failed: {}", server_id, e);
            return 0;
        }
    };
    let mut reached = 0;
    for (user,) in members {
        let msg = crate::protocol::ServerMessage::MediaE2eeRequired {
            server_id: server_id.to_string(),
            require_media_e2ee: stored,
        };
        if state.send_to_user(user as i64, msg) {
            reached += 1;
        }
    }
    reached
}

// --- Server Nickname Handlers ---

#[derive(Deserialize)]
pub struct SetNicknameRequest {
    pub nickname: Option<String>, // None or empty to clear
}

#[derive(Serialize)]
pub struct NicknameResponse {
    pub nickname: Option<String>,
}

/// Set or clear user's nickname for a server
pub async fn set_nickname(
    State(state): State<Arc<AppState>>,
    Path(server_id): Path<String>,
    Extension(claims): Extension<Claims>,
    Json(payload): Json<SetNicknameRequest>,
) -> impl IntoResponse {
    // Verify member
    let is_member: Option<(i32,)> =
        sqlx::query_as("SELECT 1 FROM server_members WHERE server_id = $1 AND user_id = $2")
            .bind(&server_id)
            .bind(claims.sub as i32)
            .fetch_optional(&state.pool)
            .await
            .unwrap_or(None);

    if is_member.is_none() {
        return (StatusCode::FORBIDDEN, "Not a member").into_response();
    }

    // Clean and validate nickname
    let nickname = payload
        .nickname
        .as_ref()
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty() && n.len() <= 32);

    if let Some(nick) = &nickname {
        // Insert or update nickname
        let result = sqlx::query(
            "INSERT INTO server_nicknames (server_id, user_id, nickname, set_at)
             VALUES ($1, $2, $3, NOW())
             ON CONFLICT (server_id, user_id) 
             DO UPDATE SET nickname = $3, set_at = NOW()",
        )
        .bind(&server_id)
        .bind(claims.sub as i32)
        .bind(nick)
        .execute(&state.pool)
        .await;

        if result.is_err() {
            return (StatusCode::INTERNAL_SERVER_ERROR, "Failed to set nickname").into_response();
        }

        tracing::info!(
            "[set_nickname] User {} set nickname to '{}' in server {}",
            claims.sub,
            nick,
            server_id
        );
    } else {
        // Clear nickname
        let _ = sqlx::query("DELETE FROM server_nicknames WHERE server_id = $1 AND user_id = $2")
            .bind(&server_id)
            .bind(claims.sub as i32)
            .execute(&state.pool)
            .await;

        tracing::info!(
            "[set_nickname] User {} cleared nickname in server {}",
            claims.sub,
            server_id
        );
    }

    Json(NicknameResponse { nickname }).into_response()
}

// --- Edit History ---

// --- User Status/Bio ---

#[allow(dead_code)]
#[derive(Deserialize)]
pub struct UpdateProfileRequest {
    pub status: Option<String>,
    pub custom_status: Option<String>,
    pub bio: Option<String>,
}

#[allow(dead_code)]
#[derive(Serialize)]
pub struct ProfileResponse {
    pub id: i64,
    pub username: String,
    pub status: Option<String>,
    pub custom_status: Option<String>,
    pub bio: Option<String>,
    pub avatar_file_id: Option<String>,
}

/// Update user profile (status, custom_status, bio)
#[allow(dead_code)]
pub async fn update_profile(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(payload): Json<UpdateProfileRequest>,
) -> impl IntoResponse {
    // Build dynamic update query
    let mut updates = Vec::new();
    let mut binds: Vec<String> = Vec::new();
    let mut param_idx = 1;

    if let Some(ref status) = payload.status {
        updates.push(format!("status = ${param_idx}"));
        binds.push(status.clone());
        param_idx += 1;
    }
    if let Some(ref custom_status) = payload.custom_status {
        updates.push(format!("custom_status = ${param_idx}"));
        binds.push(custom_status.clone());
        param_idx += 1;
    }
    if let Some(ref bio) = payload.bio {
        updates.push(format!("bio = ${param_idx}"));
        binds.push(bio.clone());
        param_idx += 1;
    }

    if updates.is_empty() {
        return StatusCode::OK.into_response();
    }

    let query = format!("UPDATE users SET {} WHERE id = ${param_idx}", updates.join(", "));
    let mut q = sqlx::query(&query);
    for b in &binds {
        q = q.bind(b);
    }
    q = q.bind(claims.sub);

    match q.execute(&state.pool).await {
        Ok(_) => StatusCode::OK.into_response(),
        Err(e) => {
            tracing::error!("Failed to update profile: {:?}", e);
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to update profile",
            )
                .into_response()
        }
    }
}

// --- Read Position / Unread Counts ---

#[derive(Serialize)]
pub struct UnreadCountResponse {
    pub channel_id: i64,
    pub unread_count: i64,
}

#[derive(Serialize)]
pub struct ServerUnreadResponse {
    pub channels: Vec<UnreadCountResponse>,
}

#[derive(Serialize)]
pub struct ServerAggregateUnread {
    pub server_id: String,
    pub unread_count: i64,
    /// The VIEW-permitted per-channel rows behind the total. The query has
    /// always computed these and summed them away; surfacing them lets the
    /// client's reconnect catch-up honour per-CHANNEL mutes the way the live
    /// path does (isChannelMuted is client-local state, so the filter cannot
    /// live here). Additive: old clients ignore it.
    pub channels: Vec<UnreadCountResponse>,
}

#[derive(Serialize)]
pub struct AllUnreadResponse {
    pub servers: Vec<ServerAggregateUnread>,
}

/// Mark a channel as read (update read position to current timestamp)
pub async fn mark_channel_read(
    State(state): State<Arc<AppState>>,
    Path(channel_id): Path<i64>,
    Extension(claims): Extension<Claims>,
) -> impl IntoResponse {
    // Access control: the VIEW gate. This used to check server membership
    // only, so a member VIEW-denied on a channel got 200 here and 403 for a
    // nonexistent id — an existence oracle over hidden channels, which are
    // trivially enumerable because channel ids are sequential. Every refusal is
    // the SAME 404, including a non-member's: the read routes keep 403 for
    // non-members so a client can say "not a member", but nothing needs that
    // distinction on a write of read-state, and 403-vs-404 would confirm to an
    // outsider which channel ids exist.
    // A lookup that FAILED is a 503 to retry, not that 404.
    match crate::permissions::try_user_channel_permissions(&state.pool, channel_id, claims.sub)
        .await
    {
        Ok(crate::permissions::ChannelPermAccess::Allowed { perms, .. })
            if perms.has(crate::permissions::Permissions::VIEW_CHANNEL) => {}
        Ok(_) => return (StatusCode::NOT_FOUND, "Channel not found").into_response(),
        Err(e) => return e.into_response(),
    }

    // Use channel_read_state table which tracks last_read_at timestamp
    let result = sqlx::query(
        "INSERT INTO channel_read_state (user_id, channel_id, last_read_at) 
         VALUES ($1, $2, CURRENT_TIMESTAMP)
         ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_at = CURRENT_TIMESTAMP",
    )
    .bind(claims.sub as i32)
    .bind(channel_id)
    .execute(&state.pool)
    .await;

    match result {
        Ok(_) => StatusCode::OK.into_response(),
        Err(e) => {
            tracing::error!("Failed to mark channel read: {:?}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "Failed to mark read").into_response()
        }
    }
}

/// The 503 of src/try_again.rs, for a lookup that failed.
fn could_not_check() -> axum::response::Response {
    crate::try_again::try_again_shortly(crate::try_again::COULD_NOT_CHECK)
}

/// Is `user_id` a member of `server_id`? A lookup that fails is `Err` (logged), never
/// "not a member": the routes below answered that with the 403 of a real "no".
async fn is_server_member(
    pool: &sqlx::PgPool,
    server_id: &str,
    user_id: i64,
) -> Result<bool, crate::permissions::LookupFailed> {
    match sqlx::query_as::<_, (i32,)>("SELECT 1 FROM server_members WHERE server_id = $1 AND user_id = $2")
        .bind(server_id)
        .bind(user_id as i32)
        .fetch_optional(pool)
        .await
    {
        Ok(row) => Ok(row.is_some()),
        Err(e) => {
            tracing::error!("membership lookup failed for server {} user {}: {:?}", server_id, user_id, e);
            Err(crate::permissions::LookupFailed)
        }
    }
}

/// Get unread counts for all channels in a server
pub async fn get_unread_counts(
    State(state): State<Arc<AppState>>,
    Path(server_id): Path<String>,
    Extension(claims): Extension<Claims>,
) -> impl IntoResponse {
    // Access control: only members may read a server's channel/unread structure.
    // Every lookup here that FAILS is the 503 of src/try_again.rs: as "not a member" it
    // was a 403, and as an empty count list a 200 saying nothing is unread.
    match is_server_member(&state.pool, &server_id, claims.sub).await {
        Ok(true) => {}
        Ok(false) => return (StatusCode::FORBIDDEN, "Not a member of this server").into_response(),
        Err(e) => return e.into_response(),
    }

    // Get all channels in the server and count unread messages for each.
    // Read the last-read timestamp from channel_read_state — the SAME table
    // mark_channel_read/mark_server_read write to (an earlier version queried a
    // never-created `read_positions` table, so counts always came back empty).
    // c.id is INT4; cast to bigint so it decodes into the i64 response field.
    // Don't count the caller's own messages as unread.
    // Single grouped join instead of a per-channel correlated COUNT subquery:
    // the read-state is joined once per channel and messages counted via one
    // LEFT JOIN the planner can serve from the messages(channel_id, created_at)
    // index — O(channels + matched messages) rather than O(channels × messages).
    let counts: Vec<(i64, i64)> = match sqlx::query_as(
        "SELECT c.id::bigint, COUNT(m.id) AS unread_count
         FROM channels c
         LEFT JOIN channel_read_state rp ON rp.user_id = $1 AND rp.channel_id = c.id
         LEFT JOIN messages m ON m.channel_id = c.id
             AND m.user_id != $1
             AND m.created_at > COALESCE(rp.last_read_at, '1970-01-01 00:00:00')
         WHERE c.server_id = $2
         GROUP BY c.id",
    )
    .bind(claims.sub as i32)
    .bind(&server_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(e) => {
            tracing::error!(
                "get_unread_counts query failed for server {}: {:?}",
                server_id,
                e
            );
            return could_not_check();
        }
    };

    // Hide VIEW-denied channels: list_channels filters them and the read paths
    // 404 them, so leaking their ids (and live activity) here would undo the
    // hide-existence invariant. Fail closed on resolver errors.
    let ids: Vec<i64> = counts.iter().map(|&(id, _)| id).collect();
    let perms = match crate::permissions::get_user_channels_permissions(
        &state.pool,
        &server_id,
        claims.sub,
        &ids,
    )
    .await
    {
        Ok(map) => map,
        Err(e) => {
            tracing::error!(
                "get_unread_counts: permission resolve failed for server {}: {:?}",
                server_id,
                e
            );
            return could_not_check();
        }
    };

    let channels: Vec<UnreadCountResponse> = counts
        .into_iter()
        .filter(|(channel_id, _)| {
            perms.get(channel_id).map_or(false, |p| {
                p.has(crate::permissions::Permissions::VIEW_CHANNEL)
            })
        })
        .map(|(channel_id, unread_count)| UnreadCountResponse {
            channel_id,
            unread_count,
        })
        .collect();

    Json(ServerUnreadResponse { channels }).into_response()
}

/// Cross-server unread totals, one row per server — the rail bubbles.
///
/// Same rules as get_unread_counts: only servers the caller belongs to, own
/// messages never count, and VIEW-denied channels contribute NOTHING (their
/// live activity leaking through an aggregate would undo the hide-existence
/// invariant). The inner join on messages keeps the permission resolve small:
/// only channels that actually have unread rows are resolved, not every
/// channel of every server on every poll.
pub async fn get_all_unread_counts(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> impl IntoResponse {
    let rows: Vec<(String, i64, i64)> = match sqlx::query_as(
        "SELECT c.server_id, c.id::bigint, COUNT(m.id) AS unread_count
         FROM server_members sm
         JOIN channels c ON c.server_id = sm.server_id
         LEFT JOIN channel_read_state rp ON rp.user_id = $1 AND rp.channel_id = c.id
         JOIN messages m ON m.channel_id = c.id
             AND m.user_id != $1
             AND m.created_at > COALESCE(rp.last_read_at, '1970-01-01 00:00:00')
         WHERE sm.user_id = $1
         GROUP BY c.server_id, c.id",
    )
    .bind(claims.sub as i32)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(e) => {
            tracing::error!("get_all_unread_counts query failed: {:?}", e);
            return could_not_check();
        }
    };

    // Group by server, then permission-filter per server. Fail closed on a
    // resolver error with the 503 of src/try_again.rs: leaving that server out
    // was a 200 reading as "nothing unread there", its bubble taken off the rail.
    let mut by_server: std::collections::HashMap<String, Vec<(i64, i64)>> =
        std::collections::HashMap::new();
    for (server_id, channel_id, unread) in rows {
        by_server.entry(server_id).or_default().push((channel_id, unread));
    }
    // A channel the mode that is on hides is left out of the rail's bubble: nothing
    // in that server's list could clear it (docs/SERVER_MODES.md). Its row stays, so
    // the reconnect catch-up, which diffs rows, does not read an old unread as new
    // when a mode comes on during a gap. A failed read keeps it in the total, as a
    // badge too many beats losing one.
    let hidden = crate::mode_handlers::channels_hidden_from(&state.pool, claims.sub).await.unwrap_or_default();
    let mut servers: Vec<ServerAggregateUnread> = Vec::with_capacity(by_server.len());
    for (server_id, channels) in by_server {
        let ids: Vec<i64> = channels.iter().map(|&(id, _)| id).collect();
        let perms = match crate::permissions::get_user_channels_permissions(
            &state.pool,
            &server_id,
            claims.sub,
            &ids,
        )
        .await
        {
            Ok(map) => map,
            Err(e) => {
                tracing::error!(
                    "get_all_unread_counts: permission resolve failed for server {}: {:?}",
                    server_id,
                    e
                );
                return could_not_check();
            }
        };
        let permitted: Vec<UnreadCountResponse> = channels
            .into_iter()
            .filter(|(channel_id, _)| {
                perms.get(channel_id).map_or(false, |p| {
                    p.has(crate::permissions::Permissions::VIEW_CHANNEL)
                })
            })
            .map(|(channel_id, unread)| UnreadCountResponse {
                channel_id,
                unread_count: unread,
            })
            .collect();
        let total: i64 = permitted.iter().filter(|c| !hidden.contains(&c.channel_id)).map(|c| c.unread_count).sum();
        if !permitted.is_empty() {
            servers.push(ServerAggregateUnread {
                server_id,
                unread_count: total,
                channels: permitted,
            });
        }
    }

    Json(AllUnreadResponse { servers }).into_response()
}

/// Mark all channels in a server as read
pub async fn mark_server_read(
    State(state): State<Arc<AppState>>,
    Path(server_id): Path<String>,
    Extension(claims): Extension<Claims>,
) -> impl IntoResponse {
    // A lookup that FAILS is the 503 of src/try_again.rs: as "not a member" it was a 403,
    // and as "sees no channel" a 200 that had marked nothing read.
    match is_server_member(&state.pool, &server_id, claims.sub).await {
        Ok(true) => {}
        Ok(false) => return (StatusCode::FORBIDDEN, "Not a member of this server").into_response(),
        Err(e) => return e.into_response(),
    }

    // Only channels the caller can VIEW — the same gate mark_channel_read
    // applies per channel. The old INSERT ... SELECT wrote a read-state row for
    // EVERY channel of the server, hidden ones included (C34): a write the
    // caller is not entitled to make, and one that silently marked as read
    // whatever was posted while the channel was hidden if VIEW is restored
    // later. The response stays a bare 200 either way (no channel ids in it),
    // so nothing here discloses which channels were skipped. Fail closed: a
    // channel list or resolver error refuses rather than writing everything.
    let channel_ids: Vec<i64> = match sqlx::query_scalar("SELECT id::bigint FROM channels WHERE server_id = $1")
        .bind(&server_id)
        .fetch_all(&state.pool)
        .await
    {
        Ok(ids) => ids,
        Err(e) => {
            tracing::error!("mark_server_read: channel list failed for server {}: {:?}", server_id, e);
            return could_not_check();
        }
    };
    let perms = match crate::permissions::get_user_channels_permissions(
        &state.pool,
        &server_id,
        claims.sub,
        &channel_ids,
    )
    .await
    {
        Ok(map) => map,
        Err(e) => {
            tracing::error!("mark_server_read: permission resolve failed for server {}: {:?}", server_id, e);
            return could_not_check();
        }
    };
    let viewable: Vec<i64> = channel_ids
        .into_iter()
        .filter(|cid| {
            perms.get(cid).map_or(false, |p| {
                p.has(crate::permissions::Permissions::VIEW_CHANNEL)
            })
        })
        .collect();
    if viewable.is_empty() {
        // Nothing the caller may mark; a member of a server whose every
        // channel is hidden from them gets the same 200 as before.
        return StatusCode::OK.into_response();
    }

    // c.server_id is kept in the predicate so a stale id list can never write
    // outside this server; c.id (INT4) = ANY(int8[]) compares via the int48
    // operator, no cast needed.
    let result = sqlx::query(
        "INSERT INTO channel_read_state (user_id, channel_id, last_read_at)
         SELECT $1, c.id, CURRENT_TIMESTAMP
         FROM channels c
         WHERE c.server_id = $2 AND c.id = ANY($3)
         ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_at = CURRENT_TIMESTAMP",
    )
    .bind(claims.sub as i32)
    .bind(&server_id)
    .bind(&viewable)
    .execute(&state.pool)
    .await;

    match result {
        Ok(_) => {
            // The account's other devices take this server's notifications
            // away (src/read_elsewhere.rs). After the write, so a device that
            // re-reads its unread counts on the frame finds them read.
            crate::read_elsewhere::server_read(&state, claims.sub, &claims.sid, &server_id, viewable);
            StatusCode::OK.into_response()
        }
        Err(e) => {
            tracing::error!("Failed to mark server read: {:?}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "Failed to mark read").into_response()
        }
    }
}

// --- Voice Users State ---

#[derive(Serialize)]
pub struct VoiceUserInfo {
    pub room_id: String,
    pub user_id: i64,
    pub username: String,
}

#[derive(Serialize)]
pub struct VoiceUsersResponse {
    pub voice_users: Vec<VoiceUserInfo>,
}

/// Get all active voice users in this server's voice channels
/// This is called when a user loads a server to populate the sidebar with current voice users
pub async fn get_voice_users(
    State(state): State<Arc<AppState>>,
    Path(server_id): Path<String>,
    Extension(claims): Extension<Claims>,
) -> impl IntoResponse {
    // Verify user is a member of the server (i32: server_members.user_id is INT4) —
    // otherwise any authenticated user could see who is in voice on any server.
    // A lookup that FAILS is the 503 of src/try_again.rs: as "not a member" it was a
    // 403, and as an empty channel list a 200 saying nobody is in voice.
    match is_server_member(&state.pool, &server_id, claims.sub).await {
        Ok(true) => {}
        Ok(false) => return (StatusCode::FORBIDDEN, "Not a member of this server").into_response(),
        Err(e) => return e.into_response(),
    }

    // Voice rooms are keyed per-channel as `voice_<channelId>` and ONLY that
    // (ws.rs join_target mints no other shape). This used to also accept the
    // channel's bare NAME as a legacy room key, which let any account name a
    // channel in a server they own `voice_<N>` and read the live roster of
    // channel N on any server — channel ids are a shared sequential counter.
    // channels.id is SERIAL (INT4) — decode as i32, not i64 (an INT4→i64 decode
    // fails at runtime and unwrap_or_default would silently blank voice presence).
    let channels: Vec<(i32, String)> =
        match sqlx::query_as("SELECT id, name FROM channels WHERE server_id = $1")
            .bind(&server_id)
            .fetch_all(&state.pool)
            .await
        {
            Ok(rows) => rows,
            Err(e) => {
                tracing::error!("get_voice_users: channel list failed for server {}: {:?}", server_id, e);
                return could_not_check();
            }
        };

    // Only surface voice presence for channels the caller can VIEW — a hidden
    // channel's occupants would otherwise leak through the sidebar roster.
    let ids: Vec<i64> = channels.iter().map(|&(id, _)| id as i64).collect();
    let perms = match crate::permissions::get_user_channels_permissions(
        &state.pool,
        &server_id,
        claims.sub,
        &ids,
    )
    .await
    {
        Ok(map) => map,
        Err(e) => {
            tracing::error!(
                "get_voice_users: permission resolve failed for server {}: {:?}",
                server_id,
                e
            );
            return could_not_check();
        }
    };
    let accepted_rooms: std::collections::HashSet<String> = channels
        .into_iter()
        .filter(|(id, _)| {
            perms.get(&(*id as i64)).map_or(false, |p| {
                p.has(crate::permissions::Permissions::VIEW_CHANNEL)
            })
        })
        .map(|(id, _name)| format!("voice_{}", id))
        .collect();

    let mut voice_users = Vec::new();
    for room in state.rooms.iter() {
        if !accepted_rooms.contains(&room.id) {
            continue;
        }
        // Get streamers (users who are in voice)
        for &streamer_id in &room.streamers {
            if let Some(username) = state.get_username(streamer_id) {
                voice_users.push(VoiceUserInfo {
                    room_id: room.id.clone(),
                    user_id: streamer_id,
                    username,
                });
            }
        }
    }

    tracing::debug!(
        "Returning {} voice users for server {}",
        voice_users.len(),
        server_id
    );

    Json(VoiceUsersResponse { voice_users }).into_response()
}

// --- WebRTC ICE Configuration ---


/// The TURN URLs to hand clients, from a `TURN_SERVER` value.
///
/// Splits the comma-separated list and DROPS EMPTY ENTRIES. That last part is
/// the whole point: a trailing comma, a doubled comma or a whitespace-only entry
/// otherwise puts `""` into `iceServers[].urls`, and an empty ICE URL makes
/// `new RTCPeerConnection()` throw exactly as a malformed one does — the same
/// Critical that the STUN derivation below was fixed for, at its sibling site in
/// the same function. Fixing one half of a pair and leaving the other is this
/// repository's documented failure mode; this is that other half.
///
/// The entries themselves are passed through unchanged: TURN needs its scheme
/// and its `?transport=` parameter, unlike the STUN URLs derived from them.
fn turn_urls_from_env(turn_server: &str) -> Vec<String> {
    turn_server
        .split(',')
        .map(str::trim)
        .filter(|u| !u.is_empty())
        .filter_map(|u| {
            // VALIDATE, do not merely trim. Filtering empty entries is not
            // enough: `turn:` and `turn::` are non-empty and still make
            // RTCPeerConnection throw ("Invalid transport parameter in ICE URI",
            // "Invalid hostname format"), which kills every call surface exactly
            // as the malformed STUN URL did. So must the scheme-less form
            // `host:3478`. An entry that cannot possibly work is dropped with a
            // warning; ONE bad entry must never take the whole config down.
            //
            // Found by e2e/ice-url-real-browser.mjs on its first run — the Rust
            // tests, vitest, tsc and eslint all passed with these shapes live,
            // because nothing else in this repo ever builds a real peer
            // connection.
            let (scheme, rest) = u.split_once(':')?;
            let scheme_lower = scheme.to_ascii_lowercase();
            if scheme_lower != "turn" && scheme_lower != "turns" {
                tracing::warn!("TURN_SERVER entry {u:?} has no turn:/turns: scheme; ignoring it");
                return None;
            }
            // The host is whatever precedes the port or the query, and it has to
            // be there.
            let host = rest.split('?').next().unwrap_or(rest);
            if host.split(':').next().unwrap_or("").is_empty() {
                tracing::warn!("TURN_SERVER entry {u:?} names no host; ignoring it");
                return None;
            }
            Some(u)
        })
        .map(|u| {
            // Canonicalise the SCHEME to lowercase, keeping the host as typed.
            //
            // `stun_urls_from_turn` was made case-insensitive so an operator who
            // writes `TURN:` still gets STUN — but this helper forwarded the
            // scheme verbatim, so that same value produced a working TURN entry
            // that two case-SENSITIVE consumers then failed to recognise:
            // `withRelayOnlyIfRequested`'s hasTurn check, which silently left
            // "Hide my IP" doing nothing, and the remote-desktop agent's ICE
            // parser, which never allocated a relay. Browsers accept any case
            // and normalise internally, so nothing downstream sees a change —
            // but our own matchers run BEFORE the browser does.
            //
            // Splitting on the first ':' and lowercasing only the left side
            // leaves a hostname untouched (hostnames are case-insensitive for
            // DNS, but an IDN/punycode host must not be mangled), and an entry
            // with no ':' is passed through for the browser to reject as before.
            match u.split_once(':') {
                Some((scheme, rest)) => format!("{}:{}", scheme.to_ascii_lowercase(), rest),
                None => u.to_string(),
            }
        })
        .collect()
}

/// Plain-STUN URLs derived from a `TURN_SERVER` value.
///
/// `TURN_SERVER` is NOT a single bare URL. This project's own provisioner writes
/// a comma-separated pair with query parameters:
///
///   TURN_SERVER=turn:turn.example.com:3479?transport=udp,turn:turn.example.com:3479?transport=tcp
///
/// A first cut simply swapped the scheme on the whole string, producing one
/// malformed `stun:host:port?transport=udp,turn:host:port?transport=tcp`. That is
/// not a degraded ICE server — `new RTCPeerConnection()` REJECTS a malformed URL
/// with a SyntaxError, and every path that opens a peer connection (mesh voice,
/// screen share, both My Devices session paths, peer-to-peer file transfer)
/// constructs it bare. So the default configuration this repo provisions would
/// have taken out four product surfaces at once, for every user of that server,
/// including two peers on the same LAN who need no STUN at all. The `?` alone is
/// enough; the comma is not required.
///
/// Rules: split on `,`; keep only `turn:` entries, because `turns:` is the TLS
/// port and coturn does not answer plain STUN there — deriving from it yields a
/// STUN server that never replies and merely delays ICE; strip the scheme and
/// anything from `?` onward; de-duplicate, since the udp/tcp pair collapses to
/// one host:port.
fn stun_urls_from_turn(turn_server: &str) -> Vec<String> {
    let mut seen = std::collections::BTreeSet::new();
    for entry in turn_server.split(',') {
        let entry = entry.trim();
        // Only plain TURN. A `turns:` entry, or anything with no recognised
        // scheme, is skipped rather than guessed at.
        //
        // Case-INSENSITIVE: URI schemes are case-insensitive per RFC 3986 and
        // browsers accept `TURN:`, so a lowercase-only match would silently drop
        // a legitimate operator value and leave the deployment with no STUN and
        // no warning.
        let lower = entry.to_ascii_lowercase();
        let Some(rest) = lower.strip_prefix("turn:") else {
            continue;
        };
        let host = rest.split('?').next().unwrap_or(&rest).trim();
        // Must actually NAME a host. `turn::` leaves ":" here, which yields
        // `stun::` — rejected by the browser exactly like a malformed URL, so a
        // non-empty check alone is not enough. The hostname is whatever precedes
        // the port separator (and for a bracketed IPv6 literal, the bracket
        // makes the first segment non-empty, which is the behaviour we want).
        if host.is_empty() || host.split(':').next().unwrap_or("").is_empty() {
            continue;
        }
        seen.insert(format!("stun:{host}"));
    }
    seen.into_iter().collect()
}

/// Get ICE configuration for WebRTC peer connections.
///
/// No third-party relay: media only ever traverses a server we control. Every
/// caller gets Google STUN (address discovery only — never carries media);
/// callers presenting a valid JWT additionally get time-limited credentials for
/// our self-hosted TURN relay when TURN_SERVER/TURN_SECRET are configured
/// (standard TURN REST mechanism, gated behind auth so strangers can't farm the
/// relay). Symmetric-NAT peers with no reachable TURN simply won't connect —
/// the correct privacy-preserving default, vs. silently relaying through a
/// stranger's server. (Self-hosted TURN was verified end-to-end 2026-07-21, so
/// the former OpenRelay fallback was removed.)
pub async fn get_ice_config(
    State(state): State<Arc<AppState>>,
    headers: axum::http::HeaderMap,
) -> impl IntoResponse {
    // Address-discovery STUN. Operator-controlled via STUN_SERVERS (comma
    // separated), which REPLACES the list rather than adding to it, and can be
    // set empty to use none at all.
    //
    // The Google servers below were hardcoded in both branches of the match
    // further down, so even a deployment with its own fully-configured coturn
    // still had every participant's client contact Google on every ICE gather —
    // disclosing their IP address and the timing of every call to a third party,
    // on a product whose entire premise is self-hosting. They remain the DEFAULT
    // (STUN is what makes P2P work behind NAT, and most self-hosters have no
    // alternative to hand), but they are now a default an operator can change.
    let stun_urls: Vec<String> = match std::env::var("STUN_SERVERS") {
        // An explicit operator choice always wins. May be set empty to use none.
        Ok(v) => v
            .split(',')
            .map(|u| u.trim().to_string())
            .filter(|u| !u.is_empty())
            .collect(),
        Err(_) => {
            // Nothing set. If this deployment runs its OWN TURN server, use it
            // for address discovery too — coturn answers STUN on the same host
            // and port, so this costs nothing and keeps the lookup inside
            // infrastructure the operator already controls.
            //
            // A STUN server necessarily learns the client's public IP and port
            // (that is precisely what it is asked for) and the timing of every
            // call setup. It sees no media and not who is being called. But on a
            // self-hosted privacy product, handing that to Google on every ICE
            // gather — including for operators who HAD configured their own
            // relay, because the Google entry sat in both arms of the match
            // below — was the wrong default. Google is now the last resort only:
            // a deployment with no TURN of its own, where without STUN
            // peer-to-peer calls simply fail behind NAT.
            let configured = std::env::var("TURN_SERVER")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            match configured {
                // A TURN server is configured, so this operator has their own
                // relay: use it for STUN and never fall back to Google, even if
                // no plain-STUN URL can be derived (a TLS-only deployment).
                Some(turn) => stun_urls_from_turn(&turn),
                None => vec![
                    "stun:stun.l.google.com:19302".to_string(),
                    "stun:stun1.l.google.com:19302".to_string(),
                    "stun:stun2.l.google.com:19302".to_string(),
                    "stun:stun3.l.google.com:19302".to_string(),
                ],
            }
        }
    };
    let google_stun = IceServer {
        urls: stun_urls,
        username: None,
        credential: None,
    };

    // Optional auth: a valid Bearer token unlocks self-hosted TURN credentials.
    // This route sits OUTSIDE jwt_auth_middleware, so the M1 revocation check
    // has to be repeated here — validate_token covers only signature and exp.
    // Without it a token revoked by logout / password change / recovery reset /
    // account deletion kept minting 4-hour relay credentials.
    let claims = match headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .and_then(|t| crate::auth::validate_token(t, &state.jwt_secret).ok())
    {
        // The same acceptance rule as the middleware and the WS upgrade —
        // token_version AND the per-session revocation (0.9.0). This was the
        // third validate_token site and the one that kept the old check alone,
        // so a session revoked from the Devices tab kept minting relay
        // credentials for the rest of the token's life.
        Some(c) => match crate::auth::token_session_live(&state.pool, &c).await {
            Ok(true) => Some(c),
            // Fail closed: unknown user, revoked token or session, or a failed
            // lookup falls back to the public STUN-only response below.
            _ => None,
        },
        None => None,
    };

    let self_hosted_turn = claims.as_ref().and_then(|claims| {
        // Reject a set-but-empty/whitespace secret: an empty HMAC key would mint
        // credentials any stranger could forge offline, defeating the auth gate.
        let turn_server = std::env::var("TURN_SERVER")
            .ok()
            .filter(|s| !s.trim().is_empty())?;
        let turn_secret = std::env::var("TURN_SECRET")
            .ok()
            .filter(|s| !s.trim().is_empty())?;

        // Time-limited credentials (TURN REST API mechanism, RFC-draft):
        // username = "<expiry>:<user id>", credential = base64(HMAC-SHA1(secret, username)).
        // The user id in the username lets relay abuse be traced to an account.
        // 4h validity: long enough to outlast any realistic call (incl. long
        // AFK-gaming/screen-share sessions) and the 2h client cache (TURN-TTL
        // step 2 — step 1 shrunk the client cache 6h->2h), short enough to
        // bound abuse from a leaked credential. A pre-epoch clock yields 0,
        // producing an already-expired username (coturn rejects) rather than a
        // panic — media just stays non-relayed instead of crashing the request.
        let now_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let timestamp = now_secs + 14400; // 4h
        let username = format!("{}:{}", timestamp, claims.sub);

        use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
        use hmac::{Hmac, Mac};
        use sha1::Sha1;
        type HmacSha1 = Hmac<Sha1>;

        let mut mac = HmacSha1::new_from_slice(turn_secret.as_bytes()).ok()?;
        mac.update(username.as_bytes());
        let credential = BASE64.encode(mac.finalize().into_bytes());

        // An IceServer with an EMPTY urls[] is rejected by the browser exactly
        // like a malformed one — the same failure class as the round-4 Critical.
        // The STUN side has had this guard since that fix; the TURN side did not,
        // and filtering empty ENTRIES created the way for the LIST to be empty
        // (a TURN_SERVER of "," or "   "). Emit no TURN server rather than a
        // broken one; the caller's match arms already handle None.
        let urls = turn_urls_from_env(&turn_server);
        if urls.is_empty() {
            tracing::warn!(
                "TURN_SERVER is set but contains no usable URL; serving ICE without a relay"
            );
            return None;
        }

        Some(IceServer {
            // TURN_SERVER may hold several comma-separated URLs
            // (e.g. "turn:host:3479?transport=udp,turn:host:3479?transport=tcp").
            urls,
            username: Some(username),
            credential: Some(credential),
        })
    });

    // An empty STUN list (STUN_SERVERS="") must not produce an IceServer with no
    // urls — some stacks reject that outright.
    let stun = if google_stun.urls.is_empty() { None } else { Some(google_stun) };
    let ice_servers: Vec<IceServer> = match (self_hosted_turn, stun) {
        // Authenticated + self-hosted TURN configured: list our relay FIRST — it's
        // LAN-local, so ICE prefers its (lower-latency) relay candidate. STUN is
        // address discovery only (never carries media).
        (Some(turn), Some(stun)) => vec![turn, stun],
        (Some(turn), None) => vec![turn],
        // Anonymous, or TURN not configured: STUN-only (address discovery). No
        // third-party relay — media never traverses a server we don't control.
        (None, Some(stun)) => vec![stun],
        (None, None) => vec![],
    };

    let config = IceConfiguration {
        ice_servers,
        ice_transport_policy: "all".to_string(), // Try P2P first, then relay
    };

    Json(config).into_response()
}

#[cfg(test)]
mod stun_derivation_tests {
    use super::{stun_urls_from_turn, turn_urls_from_env};

    /// THE REGRESSION THIS EXISTS FOR. deploy/migrate/provision.sh writes a
    /// comma-separated pair with `?transport=` query parameters. Swapping the
    /// scheme on the whole string produced ONE malformed URL, and a malformed
    /// ICE URL makes `new RTCPeerConnection()` throw SyntaxError — taking out
    /// mesh voice, screen share, both remote-desktop paths and peer-to-peer file
    /// transfer for every user of that server, including two peers on the same
    /// LAN who need no STUN at all.
    #[test]
    fn the_provisioners_own_turn_server_yields_one_clean_url() {
        let provisioned =
            "turn:turn.example.com:3479?transport=udp,turn:turn.example.com:3479?transport=tcp";
        assert_eq!(
            stun_urls_from_turn(provisioned),
            vec!["stun:turn.example.com:3479".to_string()],
            "the udp/tcp pair must collapse to one query-free host:port"
        );
    }

    /// A single query-bearing URL is enough to throw; the comma is not required.
    #[test]
    fn a_query_string_alone_is_stripped() {
        assert_eq!(
            stun_urls_from_turn("turn:turn.example.com:3478?transport=udp"),
            vec!["stun:turn.example.com:3478".to_string()]
        );
    }

    #[test]
    fn the_plain_documented_form_still_works() {
        assert_eq!(
            stun_urls_from_turn("turn:turn.example.com:3478"),
            vec!["stun:turn.example.com:3478".to_string()]
        );
    }

    /// `turns:` is the TLS port; coturn does not answer plain STUN there, so
    /// deriving from it would produce a server that never replies and only
    /// delays ICE. Skipped rather than guessed at — and because TURN_SERVER is
    /// set, the caller does NOT fall back to Google.
    #[test]
    fn tls_only_turn_yields_no_stun_rather_than_a_dead_one() {
        assert!(stun_urls_from_turn("turns:turn.example.com:5349").is_empty());
        assert_eq!(
            stun_urls_from_turn("turns:turn.example.com:5349,turn:turn.example.com:3478"),
            vec!["stun:turn.example.com:3478".to_string()],
            "a mixed list still yields the usable plain entry"
        );
    }

    /// An ICE URL a browser will actually accept — asserted properly.
    ///
    /// A first cut of this test only checked for ',' and '?' and called itself
    /// "cannot be malformed", which is a weaker claim than its name: it passed
    /// on shapes Chrome rejects. Assert the grammar we actually emit.
    fn assert_usable_stun_url(url: &str) {
        let host = url
            .strip_prefix("stun:")
            .unwrap_or_else(|| panic!("{url} must be a stun: URL"));
        assert!(!host.is_empty(), "{url} must name a host");
        for bad in [',', '?', ' ', '\t', '#', '/', '@'] {
            assert!(!url.contains(bad), "{url} must not contain {bad:?}");
        }
        // A bare scheme, or a host that is only a port separator, is rejected by
        // the browser just as a malformed one is.
        assert!(host != ":", "{url} must name a host, not just a separator");
        assert!(!host.starts_with(':'), "{url} must not start with a port");
    }

    #[test]
    fn no_emitted_url_can_be_malformed() {
        for input in [
            "turn:a.example:3478?transport=udp,turn:b.example:3478?transport=tcp",
            "  turn:c.example:3478  ,  ",
            "turn:c.example:3478,,turn:c.example:3478",
            ",turn:c.example:3478,",
            "TURN:UPPER.example:3478?transport=udp",
            "turn:",
            "turn::",
            "",
            ",",
            "   ",
            "garbage",
            "turns:d.example:5349",
        ] {
            for url in stun_urls_from_turn(input) {
                assert_usable_stun_url(&url);
            }
        }
    }

    /// The scheme is case-insensitive per RFC 3986 and browsers accept it, so a
    /// lowercase-only match would silently drop a legitimate value and leave the
    /// deployment with no STUN and no warning.
    #[test]
    fn scheme_matching_is_case_insensitive() {
        assert_eq!(
            stun_urls_from_turn("TURN:turn.example.com:3478?transport=udp"),
            vec!["stun:turn.example.com:3478".to_string()]
        );
    }

    /// A non-empty entry is not automatically a USABLE one.
    ///
    /// Found by e2e/ice-url-real-browser.mjs on its first run: `turn:` and
    /// `turn::` survived the empty-filter and made a real Chromium
    /// RTCPeerConnection throw ("Invalid transport parameter in ICE URI" and
    /// "Invalid hostname format"), which kills every call surface exactly as the
    /// round-4 malformed STUN URL did. Every Rust test, vitest, tsc and eslint
    /// passed with those shapes live, because nothing else in this repo builds a
    /// real peer connection.
    #[test]
    fn turn_urls_drop_entries_a_browser_would_reject() {
        for bad in ["turn:", "turn::", "turns:", ",", "   ", "garbage", "turn.example.com:3478", "https://h:1"] {
            assert!(
                turn_urls_from_env(bad).is_empty(),
                "{bad:?} cannot work and must be dropped, not forwarded"
            );
        }
        // One bad entry must never take the usable ones down with it.
        assert_eq!(
            turn_urls_from_env("turn:,turn:good.example:3478,turn::"),
            vec!["turn:good.example:3478".to_string()]
        );
    }

    /// The scheme must leave the server in ONE canonical form, because two
    /// case-SENSITIVE consumers match on it before any browser normalises it:
    /// the relay-only privacy check and the remote-desktop agent's ICE parser.
    #[test]
    fn turn_urls_canonicalise_the_scheme_but_not_the_host() {
        assert_eq!(
            turn_urls_from_env("TURN:Turn.Example.COM:3478?transport=udp"),
            vec!["turn:Turn.Example.COM:3478?transport=udp".to_string()],
            "scheme lowercased, host left exactly as the operator typed it"
        );
        assert_eq!(
            turn_urls_from_env("TuRnS:h:5349"),
            vec!["turns:h:5349".to_string()]
        );
        // A scheme-less entry is now DROPPED rather than forwarded. It could
        // never work — a real browser rejects "host:3478" with "is not a valid
        // stun or turn URL" — and forwarding it took the whole configuration
        // down with it rather than just that entry.
        assert!(turn_urls_from_env("no-scheme-here").is_empty());
    }

    /// The SIBLING branch. The round-4 Critical was a malformed STUN URL; the
    /// TURN list beside it split on ',' with no empty filter, so a trailing or
    /// doubled comma put "" into iceServers[].urls — and an EMPTY ICE URL makes
    /// RTCPeerConnection throw exactly as a malformed one does.
    #[test]
    fn turn_urls_never_contain_an_empty_entry() {
        for input in [
            "turn:a.example:3478,",
            ",turn:a.example:3478",
            "turn:a.example:3478,,turn:b.example:3478",
            "  turn:a.example:3478  ,   ,  turn:b.example:3478 ",
            ",",
            "   ",
        ] {
            for url in turn_urls_from_env(input) {
                assert!(!url.is_empty(), "an empty ICE URL is rejected by the browser");
                assert!(!url.contains(','), "{url} must be one URL, not a list");
                assert_eq!(url.trim(), url, "{url} must be trimmed");
            }
        }
        assert_eq!(
            turn_urls_from_env("turn:a.example:3478?transport=udp,turn:a.example:3478?transport=tcp"),
            vec![
                "turn:a.example:3478?transport=udp".to_string(),
                "turn:a.example:3478?transport=tcp".to_string(),
            ],
            "the real pair must survive intact, scheme and query included"
        );
    }
}

#[cfg(test)]
mod afk_timeout_tests {
    use super::afk_timeout_valid;

    /// The five Discord options pass; everything else — including the
    /// plausible-looking neighbours an off-by-one or a "just allow any
    /// minute count" refactor would let through — is refused.
    #[test]
    fn only_discords_five_options_are_valid() {
        for ok in [1, 5, 15, 30, 60] {
            assert!(afk_timeout_valid(ok), "{ok} must be a valid AFK timeout");
        }
        for bad in [0, -1, 2, 10, 14, 16, 20, 45, 59, 61, 120, i32::MAX, i32::MIN] {
            assert!(!afk_timeout_valid(bad), "{bad} must be refused");
        }
    }
}

/// Leaving and disbanding, through the real handlers with real sessions and rooms
/// (TEST_DATABASE_URL; skips without it).
#[cfg(test)]
mod server_gone_tests {
    use super::{delete_server, leave_server};
    use crate::auth::Claims;
    use crate::permissions::Permissions;
    use crate::protocol::{ServerGoneReason, ServerMessage};
    use crate::state::{AppState, UserId};
    use axum::{
        extract::{Path, State},
        http::StatusCode,
        response::IntoResponse,
        Extension,
    };
    use std::sync::Arc;
    use tokio::sync::mpsc;

    struct Sock {
        rx: mpsc::Receiver<ServerMessage>,
        conn: u64,
        user: UserId,
    }

    impl Sock {
        fn open(state: &Arc<AppState>, user: i32) -> Sock {
            let (tx, rx) = mpsc::channel::<ServerMessage>(256);
            let (conn, _, _) = state.register_session(user as i64, format!("u{user}"), tx, false, None, format!("s{user}"));
            Sock { rx, conn, user: user as i64 }
        }
        fn in_room(state: &Arc<AppState>, user: i32, room: &str) -> Sock {
            let s = Self::open(state, user);
            state.join_room(room, s.user, s.conn);
            s
        }
        /// What this socket was told about servers going and rooms it left, in order.
        fn story(&mut self) -> Vec<String> {
            let mut out = Vec::new();
            while let Ok(m) = self.rx.try_recv() {
                match m {
                    ServerMessage::RemovedFromServer { server_id, reason } => out.push(format!("gone:{server_id}:{reason:?}")),
                    ServerMessage::RoomLeft { room_id, reason, by, by_form } => {
                        assert_eq!((reason, by, by_form), (None, None, None), "a plain RoomLeft, which every client handles");
                        out.push(format!("left:{room_id}"));
                    }
                    ServerMessage::ChannelPermsChanged { server_id } => out.push(format!("perms:{server_id}")),
                    _ => {}
                }
            }
            out
        }
    }

    fn claims(user: i32) -> Extension<Claims> {
        Extension(Claims {
            sub: user as i64,
            username: format!("u{user}"),
            exp: chrono::Utc::now().timestamp() + 3600,
            tv: 0,
            sst: 0,
            sid: String::new(),
            ls: false,
        })
    }

    async fn users(pool: &sqlx::PgPool, n: usize) -> Vec<i32> {
        let tag = uuid::Uuid::new_v4().simple().to_string();
        let mut ids = Vec::new();
        for i in 0..n {
            let (id,): (i32,) = sqlx::query_as("INSERT INTO users (username, salt, verifier) VALUES ($1, $2, $3) RETURNING id")
                .bind(format!("gone_{i}_{}", &tag[..12]))
                .bind(b"s".as_ref())
                .bind(b"v".as_ref())
                .fetch_one(pool)
                .await
                .expect("user");
            ids.push(id);
        }
        ids
    }

    struct Srv {
        id: String,
        text: String,
        voice: String,
        voice_id: i32,
    }

    async fn server(pool: &sqlx::PgPool, owner: i32, members: &[i32]) -> Srv {
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO servers (id, name, owner_id) VALUES ($1, $2, $3)")
            .bind(&id)
            .bind(format!("gone_{}", &id[..8]))
            .bind(owner)
            .execute(pool)
            .await
            .expect("server");
        for m in std::iter::once(&owner).chain(members) {
            sqlx::query("INSERT INTO server_members (server_id, user_id) VALUES ($1, $2)")
                .bind(&id)
                .bind(m)
                .execute(pool)
                .await
                .expect("member");
        }
        sqlx::query(
            "INSERT INTO server_roles (server_id, name, color, permissions, position, is_default) \
             VALUES ($1, '@everyone', '#99AAB5', $2, 0, true)",
        )
        .bind(&id)
        .bind((Permissions::VIEW_CHANNEL | Permissions::CONNECT | Permissions::SPEAK).bits() as i64)
        .execute(pool)
        .await
        .expect("@everyone");
        let (text,): (i32,) = sqlx::query_as("INSERT INTO channels (server_id, name, type) VALUES ($1, 'general', 0) RETURNING id")
            .bind(&id)
            .fetch_one(pool)
            .await
            .expect("text");
        let (voice,): (i32,) = sqlx::query_as("INSERT INTO channels (server_id, name, type, sfu_mode) VALUES ($1, 'Lounge', 1, false) RETURNING id")
            .bind(&id)
            .fetch_one(pool)
            .await
            .expect("voice");
        Srv { id, text: format!("channel_{text}"), voice: format!("voice_{voice}"), voice_id: voice }
    }

    async fn cleanup(pool: &sqlx::PgPool, servers: &[&Srv], ids: &[i32]) {
        for s in servers {
            let _ = sqlx::query("DELETE FROM servers WHERE id = $1").bind(&s.id).execute(pool).await;
        }
        let _ = sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(ids.to_vec()).execute(pool).await;
    }

    fn in_room(state: &AppState, room: &str, user: i32) -> bool {
        state.rooms.get(room).is_some_and(|r| r.members.contains(&(user as i64)))
    }

    #[tokio::test]
    async fn a_disband_reaches_every_member_empties_its_rooms_and_touches_nothing_else() {
        let Some(pool) = crate::migrator::test_pool(6).await else { return };
        let ids = users(&pool, 5).await;
        let (owner, in_call, in_both, outsider, offline) = (ids[0], ids[1], ids[2], ids[3], ids[4]);
        let doomed = server(&pool, owner, &[in_call, in_both, offline]).await;
        let other = server(&pool, outsider, &[in_both]).await;
        let state = AppState::new(pool.clone(), "test-secret".into(), None, Arc::new(crate::wake::NullWake));

        let mut pressed = Sock::open(&state, owner);
        let mut owners_phone = Sock::open(&state, owner);
        let mut caller = Sock::in_room(&state, in_call, &doomed.voice);
        state.join_room(&doomed.text, caller.user, caller.conn);
        // On the doomed server's list, in a call on the other server.
        let mut elsewhere = Sock::in_room(&state, in_both, &other.voice);
        let mut stranger = Sock::in_room(&state, outsider, &other.voice);
        state.join_room(&other.text, stranger.user, stranger.conn);

        let status = delete_server(State(Arc::clone(&state)), Path(doomed.id.clone()), claims(owner)).await.into_response().status();
        let rooms_gone = !state.rooms.contains_key(&doomed.voice) && !state.rooms.contains_key(&doomed.text);
        let stays = (in_room(&state, &other.voice, in_both), in_room(&state, &other.voice, outsider), in_room(&state, &other.text, outsider));
        let row_gone = sqlx::query_as::<_, (i32,)>("SELECT owner_id FROM servers WHERE id = $1").bind(&doomed.id).fetch_optional(&pool).await.unwrap().is_none();
        let gone = format!("gone:{}:{:?}", doomed.id, Some(ServerGoneReason::Disbanded));
        let (pressed_story, phone_story, caller_story, elsewhere_story, stranger_story) =
            (pressed.story(), owners_phone.story(), caller.story(), elsewhere.story(), stranger.story());
        cleanup(&pool, &[&doomed, &other], &ids).await;

        assert_eq!(status, StatusCode::NO_CONTENT);
        assert!(row_gone);
        assert_eq!(pressed_story, vec![gone.clone()], "the device that pressed hears it too, and goes by its own answer");
        assert_eq!(phone_story, vec![gone.clone()], "the owner's other device");
        assert_eq!(caller_story[0], gone, "first, so that a client knows why the RoomLeft that follows arrived");
        assert!(caller_story.contains(&format!("left:{}", doomed.voice)), "{caller_story:?}");
        assert!(caller_story.contains(&format!("left:{}", doomed.text)), "{caller_story:?}");
        assert!(rooms_gone, "nobody is left in a room of a channel that is gone");
        assert_eq!(elsewhere_story, vec![gone], "told of this server, and no RoomLeft for the call on the other");
        assert_eq!(stays, (true, true, true), "the other server's rooms keep everyone in them");
        assert_eq!(stranger_story, Vec::<String>::new(), "a member of a different server hears nothing");
    }

    #[tokio::test]
    async fn a_leave_reaches_all_of_that_account_and_nobody_else() {
        let Some(pool) = crate::migrator::test_pool(6).await else { return };
        let ids = users(&pool, 3).await;
        let (owner, leaver, outsider) = (ids[0], ids[1], ids[2]);
        let srv = server(&pool, owner, &[leaver]).await;
        let other = server(&pool, outsider, &[leaver]).await;
        let state = AppState::new(pool.clone(), "test-secret".into(), None, Arc::new(crate::wake::NullWake));

        let mut pressed = Sock::open(&state, leaver);
        let mut phone = Sock::in_room(&state, leaver, &srv.voice);
        let mut owners = Sock::in_room(&state, owner, &srv.voice);
        let mut stranger = Sock::in_room(&state, outsider, &other.voice);

        let status = leave_server(State(Arc::clone(&state)), Path(srv.id.clone()), claims(leaver)).await.into_response().status();
        let leaver_out = !in_room(&state, &srv.voice, leaver);
        let owner_stays = in_room(&state, &srv.voice, owner);
        let gone = format!("gone:{}:{:?}", srv.id, Some(ServerGoneReason::Left));
        let (pressed_story, phone_story, owners_story, stranger_story) = (pressed.story(), phone.story(), owners.story(), stranger.story());
        cleanup(&pool, &[&srv, &other], &ids).await;

        assert_eq!(status, StatusCode::OK);
        assert_eq!(pressed_story[0], gone, "the device that pressed");
        assert_eq!(phone_story[0], gone, "their other device, before the RoomLeft that follows");
        assert!(phone_story.contains(&format!("left:{}", srv.voice)), "{phone_story:?}");
        assert!(leaver_out);
        assert!(owner_stays, "control: the rest of the call stays");
        assert_eq!(owners_story, vec![format!("perms:{}", srv.id)], "control: told the channels may have changed, and not that the server went");
        assert_eq!(stranger_story, Vec::<String>::new(), "a member of a different server hears nothing");
    }

    /// A press the server refused has gone nowhere, so nobody is told it did.
    #[tokio::test]
    async fn a_refused_leave_or_disband_tells_nobody() {
        let Some(pool) = crate::migrator::test_pool(6).await else { return };
        let ids = users(&pool, 3).await;
        let (owner, member, stranger_id) = (ids[0], ids[1], ids[2]);
        let srv = server(&pool, owner, &[member]).await;
        let state = AppState::new(pool.clone(), "test-secret".into(), None, Arc::new(crate::wake::NullWake));
        let mut owners = Sock::in_room(&state, owner, &srv.voice);
        let mut members = Sock::in_room(&state, member, &srv.voice);
        let mut strangers = Sock::open(&state, stranger_id);

        let at = |r: axum::response::Response| r.status();
        let member_disbands = at(delete_server(State(Arc::clone(&state)), Path(srv.id.clone()), claims(member)).await.into_response());
        let owner_leaves = at(leave_server(State(Arc::clone(&state)), Path(srv.id.clone()), claims(owner)).await.into_response());
        let stranger_leaves = at(leave_server(State(Arc::clone(&state)), Path(srv.id.clone()), claims(stranger_id)).await.into_response());
        let row_stays = sqlx::query_as::<_, (i32,)>("SELECT owner_id FROM servers WHERE id = $1").bind(&srv.id).fetch_optional(&pool).await.unwrap().is_some();
        let call_stays = in_room(&state, &srv.voice, owner) && in_room(&state, &srv.voice, member);
        let stories = (owners.story(), members.story(), strangers.story());
        cleanup(&pool, &[&srv], &ids).await;

        assert_eq!(member_disbands, StatusCode::FORBIDDEN);
        assert_eq!(owner_leaves, StatusCode::BAD_REQUEST);
        assert_eq!(stranger_leaves, StatusCode::NOT_FOUND);
        assert!(row_stays && call_stays);
        assert_eq!(stories, (vec![], vec![], vec![]));
    }

    /// LiveKit has its own map of who is in a room, and a session whose socket died is
    /// in nothing else. Everyone there goes, and a removal LiveKit did not confirm is
    /// owed as a cut: for a channel that is gone the resync's join check reads a failed
    /// lookup and would keep the session.
    #[tokio::test]
    async fn a_disband_cuts_every_livekit_session_of_the_server_and_no_other() {
        use crate::sfu::resync_tests::{asked, livekit_stand_in, no_env_proxy};
        use crate::sfu::Recheck;
        let Some(pool) = crate::migrator::test_pool(6).await else { return };
        no_env_proxy();
        let ids = users(&pool, 3).await;
        let (owner, member, outsider) = (ids[0], ids[1], ids[2]);
        let doomed = server(&pool, owner, &[member]).await;
        let other = server(&pool, outsider, &[]).await;
        let state = AppState::new(pool.clone(), "test-secret".into(), None, Arc::new(crate::wake::NullWake));
        let room = crate::sfu::room_name_for_channel(doomed.voice_id as i64);
        let other_room = crate::sfu::room_name_for_channel(other.voice_id as i64);
        let (socketless, in_voice, unconfirmed, stranger) =
            (format!("u{member}#gone"), format!("u{owner}#here"), format!("u{}#soon", ids[2]), format!("u{outsider}#there"));
        {
            let mut usage = state.sfu_rooms.entry(room.clone()).or_default();
            usage.participants.insert(socketless.clone(), std::time::Instant::now());
            usage.participants.insert(in_voice.clone(), std::time::Instant::now());
            usage.reservations.insert(unconfirmed.clone(), std::time::Instant::now());
            // Let go of `room`'s shard before asking for `other_room`: a DashMap
            // guard holds its shard's lock, which is not reentrant, so asking for a
            // key in the same shard waited on itself forever. The shard comes from
            // a hash seeded per process, so it hung about one run in sixteen on a
            // 4-core CI runner (0.9.866: three hours, cancelled).
            drop(usage);
            state.sfu_rooms.entry(other_room.clone()).or_default().participants.insert(stranger.clone(), std::time::Instant::now());
        }
        let mut sock = Sock::in_room(&state, owner, &doomed.voice);
        let (base, srv) = livekit_stand_in(
            vec![
                ("/twirp/livekit.RoomService/RemoveParticipant", 500, "{}".to_string()),
                ("/twirp/livekit.RoomService/RemoveParticipant", 500, "{}".to_string()),
                ("/twirp/livekit.RoomService/RemoveParticipant", 500, "{}".to_string()),
            ],
            None,
        )
        .await;
        let status = crate::sfu::TEST_LIVEKIT
            .scope(base, async { delete_server(State(Arc::clone(&state)), Path(doomed.id.clone()), claims(owner)).await.into_response().status() })
            .await;
        let seen = asked(srv).await;
        let owed = |identity: &str| state.sfu_rooms.get(&room).and_then(|u| u.recheck.get(identity).map(|m| m.what));
        let (socketless_owes, in_voice_owes) = (owed(&socketless), owed(&in_voice));
        let stranger_there = state.sfu_rooms.get(&other_room).is_some_and(|u| u.participants.contains_key(&stranger));
        let story = sock.story();
        cleanup(&pool, &[&doomed, &other], &ids).await;

        assert_eq!(status, StatusCode::NO_CONTENT);
        let removed: Vec<String> = seen.iter().map(|s| s.body.clone()).collect();
        assert!(removed.iter().any(|b| b.contains(&socketless)), "the session with no room entry: {removed:?}");
        assert!(removed.iter().any(|b| b.contains(&in_voice)), "the one in the room: {removed:?}");
        assert!(!removed.iter().any(|b| b.contains(&stranger)), "control: another server's call: {removed:?}");
        assert_eq!(socketless_owes, Some(Recheck::Cut));
        assert_eq!(in_voice_owes, Some(Recheck::Cut));
        assert!(stranger_there, "control: another server's call is still in the map");
        assert!(story.contains(&format!("left:{}", doomed.voice)), "told before the cut: {story:?}");
    }
}
