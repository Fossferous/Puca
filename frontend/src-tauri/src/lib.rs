// RC ("remote-control" feature) = My Devices screen-share/input-control,
// Wake-on-LAN + presence, and the remote file browser/transfer. Everything
// below is unreachable in a build without that feature: no commands
// registered, so these modules compile to nothing and pull in none of their
// dependencies (puca-ua, puca-service, the device-identity keypair crates).
#[cfg(feature = "remote-control")]
mod agent_ipc;
// Audio Hub control for My Devices (the owner's phone asks this PC to hand a
// headset over). Rides the device session, so it is remote-control only.
#[cfg(feature = "remote-control")]
mod audio_hub;
mod audio_capture;
mod capture_bar;
mod clip_audio_wire;
mod clip_capture;
mod clip_desktop_audio;
#[cfg(feature = "remote-control")]
mod display_power;
#[cfg(feature = "remote-control")]
mod display_topology;
// NOT gated: device attestation needs ensure()/sign() in every build. The
// remote-control-only halves (dh, forget) are gated inside the module.
mod device_key;
// NOT gated: `puca://invite/...` links from outside the app (the web invite
// page's "Open in the Púca app", registered by the installer in both builds).
mod deep_link;
// NOT gated: Discord's own web app in a window of its own (docs/DISCORD.md),
// run as a second process of this executable with no Tauri and nothing of Púca
// in it (both builds). Public for tests/discord_acl.rs, which needs its name.
pub mod discord_window;
// That process on Windows: a plain Win32 window hosting WebView2 directly.
#[cfg(windows)]
mod discord_host;
// A PC set up for remote control updating ITSELF (the page decides when):
// quiet install, hidden relaunch, its records on disk. Hosts are RC-only.
#[cfg(feature = "remote-control")]
mod host_update;
mod file_transfer;
// HEIC photo -> JPEG through WIC, for the page (frontend/src/api/heif.ts).
mod heif;
// Detection + removal of remote-control machinery a previous FULL install left
// on this machine (the SovereignRemote LocalSystem service and its secrets).
// NOT gated: the LITE build is the one that needs it, because removing remote
// control from the artifact does not remove it from the host.
mod rc_leftovers;
mod hotkeys;
mod ll_hook;
// NOT gated: toasts.rs (message notifications, both variants) runs on it.
// The Lite build (--no-default-features) failed to compile while it was.
mod ordered_worker;
#[cfg(feature = "remote-control")]
mod lan;
mod local_model;
#[cfg(feature = "remote-control")]
mod privacy_screen;
#[cfg(feature = "remote-control")]
mod power;
#[cfg(feature = "remote-control")]
mod remote_control;
// NOT gated: Save As serves received files, attachments and exports in both variants.
mod save_dialog;
mod session_events;
// NOT gated: the one lookup for the agent sidecar beside the app, plus whether
// THIS build is supposed to ship one. Lite (no sidecar by design) and dev runs
// answer "not expected"; a Full release build answers "expected", which is
// what turns a missing sidecar from an INFO line into an actionable error.
mod sidecar;
// NOT gated: VoicePanel raises the capture/encode processes' priority whenever
// a VOICE screen share is live (holdStreamBoost('voice-share')), which is a
// preserved feature. Gating it made the share collapse under a fullscreen game
// on lite builds — silently, because streamBoost.ts swallows the rejected
// invoke as best-effort. stream_boost.rs depends on nothing gated.
mod stream_boost;
mod support_log;
mod mic_default_watch;
mod mic_levels;
// NOT gated: stream pop-out windows are a viewing feature, in Lite too.
mod popout;
mod sticky;
#[cfg(feature = "remote-control")]
mod tunnel;
#[cfg(feature = "remote-control")]
mod unattended_store;
#[cfg(feature = "remote-control")]
mod tunnel_pump;
#[cfg(feature = "remote-control")]
mod tunnel_cmd;
#[cfg(all(windows, feature = "remote-control"))]
mod lock_screen;
// Both conditions. The SCM/ProgramFiles helper is Windows-only AND RC-only: a
// duplicated #[cfg(windows)] once left it ungated (broke the Linux build), and
// the lite split then gated it on the feature alone, which breaks Linux with
// default features. Neither half is enough on its own.
#[cfg(all(windows, feature = "remote-control"))]
mod service_cmd;
#[cfg(all(windows, feature = "remote-control"))]
mod service_link;
#[cfg(feature = "remote-control")]
mod wol;
// Message notifications that replace one another per conversation instead of
// stacking one per message (Windows toasts with a Tag and a Group).
mod toasts;
// Keeps the owner's per-app GPU pin on the WebView2 runtime that does the
// share capture and encode — the pin is keyed by exe path and the runtime's
// path changes with every auto-update. Registry + loader + process APIs, so
// Windows-only; no-op on a machine where the app is not pinned.
#[cfg(windows)]
mod webview_gpu_pin;

use std::sync::Arc;
use tauri::Manager;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{TrayIconBuilder, TrayIconEvent};

#[cfg(windows)]
use audio_capture::windows_audio::{AudioApp, AudioCaptureState};
use clip_capture::ClipCaptureState;
use clip_desktop_audio::ClipDesktopAudioState;

/// Async + spawn_blocking: sysinfo's process enumeration takes hundreds of ms,
/// and a sync command runs on the main thread — it froze the whole window when
/// the share dialog opened.
#[cfg(windows)]
#[tauri::command]
async fn get_running_apps() -> Vec<AudioApp> {
    tauri::async_runtime::spawn_blocking(audio_capture::windows_audio::get_running_apps)
        .await
        .unwrap_or_default()
}

/// Async + spawn_blocking: start_capture now BLOCKS until WASAPI init succeeds
/// or fails (bounded ~4 s worst case: wind-down wait + ready timeout) so
/// failures reach the JS caller — that wait must not run on the main thread.
#[cfg(windows)]
#[tauri::command]
async fn start_app_audio_capture(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AudioCaptureState>>,
    pid: u32,
) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        audio_capture::windows_audio::start_capture(app_handle, pid, state)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Same blocking-init contract as `start_app_audio_capture`: this returns
/// only once DXGI duplication and the hardware encoder are actually running,
/// or with the real error — never a false "armed".
#[cfg(windows)]
#[tauri::command]
async fn start_clip_video_capture(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<ClipCaptureState>>,
    fps: u32,
    bitrate: u32,
    assumed_pixels: u64,
    gop_ms: u32,
    // JS: `onChunk` — each encoded access unit as one raw binary message
    // (clip_capture.rs chunk_frame), not a base64 JSON event.
    on_chunk: clip_capture::ChunkSink,
) -> Result<clip_capture::ClipCaptureTarget, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        clip_capture::start_video_capture(app_handle, on_chunk, state, fps, bitrate, assumed_pixels, gop_ms)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(not(windows))]
#[tauri::command]
async fn start_clip_video_capture(fps: u32, bitrate: u32, assumed_pixels: u64, gop_ms: u32) -> Result<clip_capture::ClipCaptureTarget, String> {
    let _ = (fps, bitrate, assumed_pixels, gop_ms);
    Err("native clip capture is only supported on Windows".into())
}

/// `generation` (JS: `generation`): stop only the capture the caller owns —
/// absent means "whatever is running" (a whole-session teardown). Same
/// contract as `stop_clip_desktop_audio`.
#[cfg(windows)]
#[tauri::command]
fn stop_clip_video_capture(state: tauri::State<'_, Arc<ClipCaptureState>>, generation: Option<u64>) {
    clip_capture::stop_video_capture(state.inner().clone(), generation);
}
#[cfg(not(windows))]
#[tauri::command]
fn stop_clip_video_capture(_generation: Option<u64>) {}

/// Which native clip captures are running right now, by generation (`null`
/// for none). The page's orphan reaper (replayBuffer.ts
/// `reapOrphanNativeCapture`) asks once a minute: a capture running while the
/// page owns no clip session is load nothing on screen admits to — a
/// picker-less DXGI + hardware encode and a WASAPI loopback — and until now
/// only `reset_capture_state` at the next page start would have ended it.
#[derive(serde::Serialize)]
struct ClipCaptureStatus {
    video: Option<u64>,
    audio: Option<u64>,
}
#[cfg(windows)]
#[tauri::command]
fn clip_capture_status(
    clip_video: tauri::State<'_, Arc<ClipCaptureState>>,
    clip_audio: tauri::State<'_, Arc<ClipDesktopAudioState>>,
) -> ClipCaptureStatus {
    use std::sync::atomic::Ordering::SeqCst;
    let running = |capturing: bool, stopping: bool, generation: u64| (capturing && !stopping).then_some(generation);
    ClipCaptureStatus {
        video: running(clip_video.is_capturing.load(SeqCst), clip_video.stop_signal.load(SeqCst), clip_video.generation.load(SeqCst)),
        audio: running(clip_audio.is_capturing.load(SeqCst), clip_audio.stop_signal.load(SeqCst), clip_audio.generation.load(SeqCst)),
    }
}
#[cfg(not(windows))]
#[tauri::command]
fn clip_capture_status() -> ClipCaptureStatus {
    ClipCaptureStatus { video: None, audio: None }
}

/// `device_name` (JS: `deviceName`): capture the loopback of the render
/// device whose friendly name best matches, instead of whatever the DEFAULT
/// output happens to be — the user who picked a headset in Settings hears the
/// game there, and a clip that recorded the (silent) speakers instead reads
/// as "clip audio is broken". Resolves with the friendly name actually
/// captured plus the capture GENERATION the caller now owns (see
/// clip_desktop_audio.rs — the state is a process singleton and ownership is
/// what stops a failed start's cleanup killing someone else's capture).
/// `on_audio` (JS: `onAudio`): the raw binary channel the PCM arrives on
/// (clip_audio_wire.rs); a start that is refused drops it at once, which
/// releases the page's end.
#[cfg(windows)]
#[tauri::command]
async fn start_clip_desktop_audio(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<ClipDesktopAudioState>>,
    device_name: Option<String>,
    on_audio: clip_desktop_audio::AudioSink,
) -> Result<clip_desktop_audio::ClipAudioStarted, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        clip_desktop_audio::start_capture(app_handle, on_audio, state, device_name)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(not(windows))]
#[tauri::command]
async fn start_clip_desktop_audio(
    _device_name: Option<String>,
) -> Result<clip_desktop_audio::ClipAudioStarted, String> {
    Err("native desktop audio capture is only supported on Windows".into())
}

/// `generation` (JS: `generation`): stop only the capture the caller owns —
/// absent means "whatever is running" (a whole-session teardown).
#[cfg(windows)]
#[tauri::command]
fn stop_clip_desktop_audio(
    state: tauri::State<'_, Arc<ClipDesktopAudioState>>,
    generation: Option<u64>,
) {
    clip_desktop_audio::stop_capture(state.inner().clone(), generation);
}
#[cfg(not(windows))]
#[tauri::command]
fn stop_clip_desktop_audio(_generation: Option<u64>) {}

// start_system_audio_capture ("all audio except Puca") is REMOVED, not
// broken: WASAPI's exclude-mode loopback only filters audio sessions created
// AFTER the client initialises, and Puca's own WebView2 render session
// always predates it (the voice call is running — that was the point of the
// mode). The voice chat therefore echoed straight back into every stream and
// no ordering on our side could prevent it. The desktop UI ships in the same
// installer as this binary, so no shipped frontend can invoke the old name;
// a stale caller would get the standard command-not-found rejection, which
// appAudio.ts already degrades to "streaming video only".

/// Capture EXACTLY the given apps' audio (multi-app mixer: one include-mode
/// process-loopback capture per pid, mixed natively into one stream). Returns
/// the pids that could not be started; Err only if nothing could be captured.
#[cfg(windows)]
#[tauri::command]
async fn start_multi_app_audio_capture(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AudioCaptureState>>,
    pids: Vec<u32>,
) -> Result<Vec<u32>, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        audio_capture::windows_audio::start_multi_capture(app_handle, pids, state)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Adjust one mixer source's volume mid-stream (linear gain, 0.0–2.0).
#[cfg(windows)]
#[tauri::command]
fn set_app_capture_gain(pid: u32, gain: f32) -> Result<(), String> {
    audio_capture::windows_audio::set_capture_gain(pid, gain)
}

/// Add one app to the stream audio while the stream is live (linear gain,
/// 0.0–2.0). Blocks, bounded, until it is capturing or has failed — hence
/// async + spawn_blocking, never the main thread.
#[cfg(windows)]
#[tauri::command]
async fn add_app_audio_source(pid: u32, gain: f32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        audio_capture::windows_audio::add_mix_source(pid, gain)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Drop one app from the live stream audio; the stream itself continues.
#[cfg(windows)]
#[tauri::command]
fn remove_app_audio_source(pid: u32) -> Result<(), String> {
    audio_capture::windows_audio::remove_mix_source(pid)
}

/// The capturable app that owns a window (the HWND in a window share's
/// track label), so a window share streams that app's audio unasked.
/// Async: it enumerates processes for the own-tree guard.
#[cfg(windows)]
#[tauri::command]
async fn window_owner(hwnd: i64) -> Option<audio_capture::windows_audio::WindowOwner> {
    tauri::async_runtime::spawn_blocking(move || audio_capture::windows_audio::window_owner(hwnd))
        .await
        .unwrap_or(None)
}

#[cfg(windows)]
#[tauri::command]
fn stop_app_audio_capture(state: tauri::State<'_, Arc<AudioCaptureState>>) -> Result<(), String> {
    audio_capture::windows_audio::stop_capture(state.inner().clone());
    Ok(())
}

// Non-Windows stubs
#[cfg(not(windows))]
#[tauri::command]
fn get_running_apps() -> Vec<audio_capture::windows_audio::AudioApp> {
    vec![]
}

#[cfg(not(windows))]
#[tauri::command]
fn start_app_audio_capture() -> Result<(), String> {
    Err("Per-app audio capture is only supported on Windows".to_string())
}

#[cfg(not(windows))]
#[tauri::command]
fn start_multi_app_audio_capture(_pids: Vec<u32>) -> Result<Vec<u32>, String> {
    Err("Per-app audio capture is only supported on Windows".to_string())
}

#[cfg(not(windows))]
#[tauri::command]
fn set_app_capture_gain(_pid: u32, _gain: f32) -> Result<(), String> {
    Err("Per-app audio capture is only supported on Windows".to_string())
}

#[cfg(not(windows))]
#[tauri::command]
fn add_app_audio_source(_pid: u32, _gain: f32) -> Result<(), String> {
    Err("Per-app audio capture is only supported on Windows".to_string())
}

#[cfg(not(windows))]
#[tauri::command]
fn remove_app_audio_source(_pid: u32) -> Result<(), String> {
    Err("Per-app audio capture is only supported on Windows".to_string())
}

#[cfg(not(windows))]
#[tauri::command]
fn window_owner(_hwnd: i64) -> Option<audio_capture::windows_audio::WindowOwner> {
    None
}

#[cfg(not(windows))]
#[tauri::command]
fn stop_app_audio_capture() -> Result<(), String> {
    Ok(())
}

/// Hide this app's own WebView2 "… is sharing a window and audio" bar, never
/// another app's or the Discord window's (see capture_bar.rs).
/// Returns how many bar windows were hidden (0 = none found yet — caller retries).
///
/// MUST stay async + spawn_blocking: the frontend polls this every 700ms for
/// the whole share, and EnumWindows over every top-level window (plus one
/// Toolhelp process snapshot, taken when some window passes the class and
/// title checks) on the MAIN thread ran ~1.4x/s in exactly the window where
/// live control input was also being injected there.
#[tauri::command]
async fn hide_screen_capture_bar() -> u32 {
    tauri::async_runtime::spawn_blocking(capture_bar::hide_capture_bar)
        .await
        .unwrap_or(0)
}

/// Inject one remote-control input event (host side; Windows only). The
/// frontend gates this behind an approved control session — see remoteControl.ts.
///
/// Handed to a DEDICATED single worker thread, for two reasons that must both
/// hold:
/// - OFF the main thread: as a sync command this ran SendInput on the webview
///   main thread once per event, so any main-thread work (a renegotiation, the
///   capture-bar sweep) head-of-line blocked live input.
/// - ORDERED: the frontend fires these without awaiting, so ordering rests
///   entirely on this side. A threadpool (`async` + spawn_blocking) can run
///   two events out of order — a `down` overtaking the move that placed it
///   clicks the wrong thing on the host. One thread + one FIFO channel keeps
///   the order the events arrived in.
///
/// Which is why this stays a SYNC command even though sync commands run on
/// the main thread: all it does there is append to an unbounded channel (no
/// lock, no wait — `ordered_worker.rs`). A sync command keeps the order in
/// which the IPC layer DELIVERS invokes; an `async` one would spawn a task per
/// invoke and add task-pool reordering on top. Delivery order is not issue
/// order, though: two separate invokes are not guaranteed to arrive in the
/// order JS sent them, which is why dependent events go through
/// `inject_input_batch` below.
#[cfg(feature = "remote-control")]
#[tauri::command]
fn inject_input(event: remote_control::ControlInput) -> Result<(), String> {
    remote_control::inject_queued(event)
}

/// Inject several events in ONE IPC round trip, in order.
///
/// The frontend coalesces pending motion and the state event that depends on
/// it (a positioning move, then the click) into one batch. As two separate
/// invokes they were two requests to the IPC protocol with no ordering
/// guarantee between them — the worker's FIFO can only keep an order it was
/// given. Each event is queued exactly as `inject_input` would queue it. The
/// bound is defensive: a batch is at most a few events by construction.
#[cfg(feature = "remote-control")]
#[tauri::command]
fn inject_input_batch(events: Vec<remote_control::ControlInput>) -> Result<(), String> {
    if events.len() > 64 {
        return Err("control batch too large".to_string());
    }
    for event in events {
        remote_control::inject_queued(event)?;
    }
    Ok(())
}

/// This device's public identity, creating the keypair on first call.
/// The private halves stay in device_key.rs and are never returned to JS.
///
/// NOT gated on remote control: this is what device ATTESTATION enrols with,
/// and Android native push delivery addresses frames to the resulting id.
/// Gating it left a lite desktop build unable to attest at all — the JS has no
/// fallback under isTauri(), so the invoke simply rejected.
#[tauri::command]
fn device_key_ensure() -> Result<device_key::DevicePublicIdentity, String> {
    device_key::ensure()
}

/// Seal a remembered unattended-control seed under the OS user's data
/// protection (Windows DPAPI, user scope) so the WebView's storage never holds
/// it in the clear. In: base64 seed; out: base64 sealed blob. On non-Windows
/// the primitive is the identity and the file mode is the protection (see
/// device_key.rs) — the JS side stores the result the same way either way.
/// The blob only opens for the same Windows account on the same machine,
/// which is exactly the boundary a "remember this device" seed should have.
#[tauri::command]
fn ua_seed_protect(seed_b64: String) -> Result<String, String> {
    use base64::Engine as _;
    let plain = base64::engine::general_purpose::STANDARD
        .decode(seed_b64.as_bytes())
        .map_err(|e| format!("bad seed encoding: {e}"))?;
    if plain.len() != 32 {
        return Err("a seed is 32 bytes".to_string());
    }
    let sealed = device_key::protect(&plain)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(sealed))
}

/// The inverse of `ua_seed_protect`. A blob sealed by another account or
/// machine, or tampered with, fails here and the caller asks for the passphrase.
#[tauri::command]
fn ua_seed_unprotect(blob_b64: String) -> Result<String, String> {
    use base64::Engine as _;
    let sealed = base64::engine::general_purpose::STANDARD
        .decode(blob_b64.as_bytes())
        .map_err(|e| format!("bad blob encoding: {e}"))?;
    let plain = device_key::unprotect(&sealed)?;
    if plain.len() != 32 {
        return Err("sealed data is not a seed".to_string());
    }
    Ok(base64::engine::general_purpose::STANDARD.encode(plain))
}

/// Sign a transcript with the device signing key (base64 signature).
///
/// The CALLER supplies the whole message, so there is exactly one definition of
/// what a device signature covers (see attestationMessage in the client). This
/// is the only way JS can exercise the key — it can never read it.
///
/// NOT gated, for the same reason as device_key_ensure: attestation signs the
/// server's per-connection challenge with it in every build.
#[tauri::command]
fn device_key_sign(message: String) -> Result<String, String> {
    device_key::sign(&message)
}

/// X25519 shared secret between this device and a peer device (base64).
///
/// Returns the SECRET, never the key: JS needs the static half to derive a
/// device-control session key, but must never hold the long-lived key. A leaked
/// shared secret costs one peer pairing; a leaked private key costs the
/// machine's identity permanently.
#[cfg(feature = "remote-control")]
#[tauri::command]
fn device_key_dh(peer_pub: String) -> Result<String, String> {
    device_key::dh(&peer_pub)
}

/// Read the clipboard as text.
///
/// Native rather than `navigator.clipboard.readText()`, which needs document
/// focus and a permission grant — unreliable for a HOST running in the
/// background, which is exactly when a device session wants it.
#[cfg(feature = "remote-control")]
#[tauri::command]
fn clipboard_read_text() -> Result<String, String> {
    #[cfg(windows)]
    { clipboard_win::get_clipboard_string().map_err(|e| format!("cannot read the clipboard: {e}")) }
    #[cfg(not(windows))]
    { Err("clipboard access is only implemented on Windows".to_string()) }
}

/// Write text to the clipboard.
#[cfg(feature = "remote-control")]
#[tauri::command]
fn clipboard_write_text(text: String) -> Result<(), String> {
    #[cfg(windows)]
    { clipboard_win::set_clipboard_string(&text).map_err(|e| format!("cannot write the clipboard: {e}")) }
    #[cfg(not(windows))]
    { let _ = text; Err("clipboard access is only implemented on Windows".to_string()) }
}

/// Append one line to the app's own log file, from the streaming diagnostic
/// sampler (frontend/src/api/streamDiag.ts).
///
/// Why this exists: `__pucaMeshDiag()`/`__pucaVoiceDiag()` need
/// DevTools focus to read, and the "share is laggy above 60fps" bug only
/// happens while a FULLSCREEN GAME holds focus — the one moment a human
/// cannot open DevTools to look. The sampler runs unattended for the
/// duration of any watched capture and calls this instead, so the samples
/// land in the same file `log::info!` already writes in release builds
/// (%LOCALAPPDATA%\com.sovereign.chat\logs\puca.log) and are readable
/// after the fact, no focus required at the moment that matters.
#[tauri::command]
fn log_stream_diag(line: String) {
    let line: String = line.chars().filter(|c| *c != '\n' && *c != '\r').take(2000).collect();
    log::info!("[stream-diag] {line}");
}

/// Whether the main window is fullscreen because the remote-control stage
/// asked (`stage_fullscreen`), so a page load can undo exactly that.
#[cfg(feature = "remote-control")]
static STAGE_FULLSCREEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Real fullscreen for the remote-control stage: the WINDOW, over the taskbar.
///
/// The Fullscreen API inside WebView2 fills the app's window, not the monitor
/// (elementFullscreen.ts), which is the right call for a video player and not
/// for driving another computer, where the local taskbar is in the way. Only
/// the stage asks, and leaving is the stage's job; a page load (a reload, any
/// navigation) undoes it in `on_page_load` below, so a page that went away
/// cannot strand the app fullscreen with nothing on screen to leave it.
#[cfg(feature = "remote-control")]
#[tauri::command]
fn stage_fullscreen(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("there is no main window")?;
    STAGE_FULLSCREEN.store(on, std::sync::atomic::Ordering::SeqCst);
    window.set_fullscreen(on).map_err(|e| e.to_string())
}

/// Is Puca set to start with the OS?
#[tauri::command]
fn autostart_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

/// Turn start-with-the-OS on or off.
///
/// Reports the error rather than swallowing it: on Windows this writes to the
/// registry, which security software does block, and a toggle that silently
/// snaps back is indistinguishable from a broken app.
#[tauri::command]
fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let launcher = app.autolaunch();
    if enabled {
        launcher.enable().map_err(|e| e.to_string())
    } else {
        launcher.disable().map_err(|e| e.to_string())
    }
}

/// The tray tooltip has TWO independent writers — the device-session
/// indicator and the clip-buffer indicator — and each used to be (or would
/// have been) able to clobber the other's line with its own idle text. The
/// parts live here and every writer re-composes the whole tooltip.
#[derive(Default)]
struct TrayTipState(std::sync::Mutex<TrayTipParts>);
#[derive(Default)]
struct TrayTipParts {
    device: Option<String>,
    clip: Option<String>,
    /// A voice/channel screen share running from this machine.
    share: Option<String>,
    /// Mirrored here rather than applied straight to the tray, because the tray
    /// ICON now has two writers — unread and capture — and whichever ran last
    /// would otherwise clobber the other.
    unread: bool,
}

/// Unread badge: red.
const BADGE_UNREAD: [u8; 3] = [0xF0, 0x3E, 0x3E];
/// Capture badge: amber. Deliberately a different hue from unread, because this
/// one means "this machine is being recorded or driven right now".
const BADGE_CAPTURE: [u8; 3] = [0xF5, 0xA6, 0x23];

/// Recompute the tray ICON from every state that should be visible in it.
///
/// Capture outranks unread: a red dot that might just mean "you have messages"
/// is not an acceptable way to signal that the screen is being recorded.
///
/// This exists because the tooltip was not enough. For a native clip arm and an
/// armed unattended host there is no OS-drawn indicator at all — DXGI Desktop
/// Duplication draws none — and the in-app pill is unreachable behind a
/// fullscreen game or when the window is closed to tray, which is exactly when
/// those run. A hover-gated tooltip is not an indicator; the icon is.
fn refresh_tray_icon(app: &tauri::AppHandle, state: &TrayTipState) {
    use tauri::tray::TrayIconId;
    let (capturing, unread) = {
        let p = state.0.lock().unwrap();
        (
            p.device.is_some() || p.clip.is_some() || p.share.is_some(),
            p.unread,
        )
    };
    let icon = if capturing {
        badged_tray_icon(app, BADGE_CAPTURE)
    } else if unread {
        badged_tray_icon(app, BADGE_UNREAD)
    } else {
        app.default_window_icon().cloned()
    };
    if let Some(tray) = app.tray_by_id(&TrayIconId::new("main-tray")) {
        let _ = tray.set_icon(icon);
    }
}

fn compose_tray_tip(app: &tauri::AppHandle, state: &TrayTipState) {
    use tauri::tray::TrayIconId;
    let parts = state.0.lock().unwrap();
    let lines: Vec<String> = [&parts.device, &parts.clip, &parts.share]
        .into_iter()
        .flatten()
        .cloned()
        .collect();
    let tip = if lines.is_empty() {
        "Puca".to_string()
    } else {
        lines.join("\n")
    };
    drop(parts);
    if let Some(tray) = app.tray_by_id(&TrayIconId::new("main-tray")) {
        let _ = tray.set_tooltip(Some(&tip));
    }
    refresh_tray_icon(app, state);
}

/// Called once by the webview as it loads, to clear state the page cannot own.
///
/// The tray parts and the native capture threads live in the PROCESS, but every
/// one of them is driven by JavaScript. A webview reload — F5, a crash recovery,
/// a dev reload — destroys the JS that owned them while the process keeps
/// running, which left two bad states:
///
///   * the tray badge and tooltip latched ON with nothing capturing, so the one
///     always-present indicator this app has became a light that is sometimes
///     just wrong. An indicator users learn to disbelieve is worse than none;
///   * the native clip capture kept running with no consumer — DXGI duplication
///     and the WASAPI loopback still recording the screen into a ring nobody
///     would ever read.
///
/// So stop the capture FIRST, then clear the indicators: after this returns,
/// "nothing is captured" and "nothing is shown" are both true and agree.
/// TWO cfg'd versions, not one with `#[cfg(windows)]` on its PARAMETERS.
///
/// `#[tauri::command]` generates a wrapper that resolves each parameter from
/// managed state by name. Attribute-cfg'ing individual parameters strips them
/// from the signature on non-Windows while the generated wrapper still reasons
/// about them, and the clip states are `app.manage`d only under `#[cfg(windows)]`
/// anyway — so the non-Windows build would ask for state that was never managed.
/// `stop_clip_video_capture` above already uses this two-version shape; follow it.
#[cfg(windows)]
#[tauri::command]
fn reset_capture_state(
    app: tauri::AppHandle,
    state: tauri::State<'_, TrayTipState>,
    clip_video: tauri::State<'_, Arc<ClipCaptureState>>,
    clip_audio: tauri::State<'_, Arc<ClipDesktopAudioState>>,
) {
    // generation None = "whatever is running": this IS the whole-session
    // teardown that argument exists for.
    clip_capture::stop_video_capture(clip_video.inner().clone(), None);
    clip_desktop_audio::stop_capture(clip_audio.inner().clone(), None);
    clear_tray_capture_parts(&app, &state);
}

/// No native clip capture off Windows, so there is nothing to stop — but the
/// tray parts are cross-platform and must still be cleared.
#[cfg(not(windows))]
#[tauri::command]
fn reset_capture_state(app: tauri::AppHandle, state: tauri::State<'_, TrayTipState>) {
    clear_tray_capture_parts(&app, &state);
}

fn clear_tray_capture_parts(app: &tauri::AppHandle, state: &tauri::State<'_, TrayTipState>) {
    {
        let mut p = state.0.lock().unwrap();
        // ONLY the parts the webview owns.
        //
        // `clip` and `share` are driven entirely by JavaScript, so a reload
        // definitively ends them — the native clip capture is stopped by the
        // caller just above, and a screen share cannot outlive the page that
        // held its MediaStream.
        //
        // `device` is NOT ours to clear. A My Devices session can be hosted by
        // the native agent, which keeps streaming across a webview reload and is
        // torn down only at RunEvent::Exit or by the server's detach grace. A
        // first cut cleared it here, which made the tray go DARK while the
        // screen was still being sent — trading a stale indicator for a MISSING
        // one during real capture. That is much the worse direction: a badge
        // that is occasionally late is a nuisance; a badge that is absent while
        // someone is watching your screen is the exact failure this indicator
        // exists to prevent. session.ts re-asserts it when the page comes back.
        p.clip = None;
        p.share = None;
    }
    compose_tray_tip(app, state);
}

/// Reflect a running screen share in the tray.
///
/// The voice screen share had no always-present local indicator: its stream tile
/// lives inside a window that may be minimised or closed to tray, and the app
/// hides WebView2's own sharing bar. Now it badges the tray like every other
/// capture path.
#[tauri::command]
fn set_screen_share_indicator(
    app: tauri::AppHandle,
    state: tauri::State<'_, TrayTipState>,
    sharing: bool,
) {
    state.0.lock().unwrap().share = sharing.then(|| "Puca — sharing your screen".to_string());
    compose_tray_tip(&app, &state);
}

/// Reflect the armed clip replay buffer in the tray.
///
/// For a native (auto) arm this is the ONLY always-present indicator that the
/// screen is being recorded: there is no OS picker, no WebView2 sharing bar
/// (native capture never had one), and the in-panel pill is invisible behind
/// a fullscreen game — which is precisely when auto-arm runs. Same reasoning
/// as the device-session indicator above: driven by the SESSION (the
/// replayBuffer controller's armed transitions), not by whether a UI is
/// mounted.
#[tauri::command]
fn set_clip_armed_indicator(
    app: tauri::AppHandle,
    state: tauri::State<'_, TrayTipState>,
    armed: bool,
    reason: Option<String>,
) {
    state.0.lock().unwrap().clip = if armed {
        // "fullscreen" is no longer reachable: the capture target is the
        // primary display, always (clip_capture::choose_target explains why the
        // follow-the-fullscreen-app rule was removed). The generic arm stays
        // for a reason string this build does not know.
        Some(match reason.as_deref() {
            Some("primary") => "Puca — clip buffer armed (recording your primary monitor)".to_string(),
            _ => "Puca — clip buffer armed (recording your screen)".to_string(),
        })
    } else {
        None
    };
    compose_tray_tip(&app, &state);
}

/// Reflect an active device session in the tray.
///
/// This is not decoration. Autostart + `--hidden` + close-to-tray means the app
/// can be resident from boot with no window ever shown; combined with remote
/// control that is, from the outside, indistinguishable from something
/// unwanted. The tooltip is the always-available answer to "is anything
/// controlling this machine right now?" — so it must be driven by the SESSION,
/// not by whether a UI happens to be mounted.
#[cfg(feature = "remote-control")]
#[tauri::command]
fn set_device_session_indicator(
    app: tauri::AppHandle,
    active: bool,
    peer: Option<String>,
    // How many connections the peer is currently forwarding THROUGH this
    // machine. Defaulted so an older frontend that omits it still works.
    #[allow(unused_variables)] forwarding: Option<usize>,
    // Whether the peer can currently reach this machine's FILES.
    //
    // Its own flag rather than folded into `active`, because a file session has
    // no picture: there is nothing on screen to notice, the consent dialog that
    // used to be the notification does not appear on an armed host, and so the
    // tray is not merely the best indicator here — it is the only one. Defaulted
    // so an older frontend that omits it still works.
    #[allow(unused_variables)] files: Option<bool>,
    state: tauri::State<'_, TrayTipState>,
) {
    state.0.lock().unwrap().device = if active {
        let browsing = files.unwrap_or(false);
        let who = match (peer, browsing) {
            (Some(name), true) => format!("Puca — {name} can read and write files on this device"),
            (Some(name), false) => format!("Puca — {name} is controlling this device"),
            (None, true) => "Puca — a device is browsing this machine's files".to_string(),
            (None, false) => "Puca — a device session is active".to_string(),
        };
        // Port forwarding is the one thing happening on a host that leaves
        // NO trace on screen: a remote party reaching services on this
        // machine looks like nothing at all. The tray is the host's only
        // always-present indicator, so if it does not say this, nothing
        // does.
        Some(match forwarding.unwrap_or(0) {
            0 => who,
            1 => format!("{who} (1 forwarded connection)"),
            n => format!("{who} ({n} forwarded connections)"),
        })
    } else {
        None
    };
    compose_tray_tip(&app, &state);
}

/// Broadcast a Wake-on-LAN magic packet. Returns how many sends succeeded —
/// which means only that packets LEFT this machine, never that the target woke.
/// Only the target reconnecting proves that.
///
/// Async + spawn_blocking: `wol::send` now enumerates network adapters to find
/// the physical card to bind to, and a sync command runs on the webview's main
/// thread (same hazard as `get_running_apps`).
#[cfg(feature = "remote-control")]
#[tauri::command]
async fn wol_send(mac: String, broadcast: Option<String>) -> Result<u32, String> {
    tauri::async_runtime::spawn_blocking(move || wol::send(&mac, broadcast.as_deref()))
        .await
        .unwrap_or_else(|e| Err(format!("wake task failed: {e}")))
}

/// Discard this device's identity, so a later enrolment is genuinely a NEW
/// device rather than a resurrection of a revoked one.
#[cfg(feature = "remote-control")]
#[tauri::command]
fn device_key_forget() -> Result<(), String> {
    device_key::forget()
}

/// Names of anti-cheat products currently running. The host refuses to grant
/// control while any are active (injected input is unreliable / ban-prone).
///
/// MUST stay async + spawn_blocking: this enumerates every process with paths
/// (hundreds of ms), and a SYNC Tauri command runs on the main thread — which
/// froze the whole window the moment "Allow" was clicked, so the click looked
/// ignored and users clicked again. Same hazard, same fix as get_running_apps.
#[cfg(feature = "remote-control")]
#[tauri::command]
async fn list_anticheat_processes() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(remote_control::detect_anticheat)
        .await
        .unwrap_or_default()
}

/// Bring the main window to the user's attention (a control request arrived).
/// The host is by definition sharing their screen — usually a fullscreen game —
/// so the prompt would otherwise be painted behind everything and a click aimed
/// at "Allow" would land on whatever app is actually in front.
///
/// Modes:
/// - `"flash"`   — taskbar flash only.
/// - `"surface"` — make the window visible ABOVE the game WITHOUT activating
///   it (SW_SHOWNOACTIVATE + TOPMOST/NOACTIVATE). The game keeps foreground,
///   keyboard focus and its cursor clip: a borderless-windowed game is NOT
///   tabbed out. Pair with `release_attention_topmost` once the prompt is
///   answered. This is the correct mode for anything triggered by an inbound
///   peer message before any consent.
/// - `"raise"`   — full unminimize/show/focus steal. Only for user-initiated
///   paths (clicking an OS notification); the always-on-top toggle exists to
///   defeat Windows' foreground lock and IS a focus steal by design.
///
/// Back-compat: callers still passing `raise: bool` (or nothing) map to
/// "raise"/"flash" as before; `mode` wins when present.
#[tauri::command]
fn attention_main_window(app: tauri::AppHandle, raise: Option<bool>, mode: Option<String>) {
    use tauri::Manager;
    let mode = mode.unwrap_or_else(|| {
        if raise.unwrap_or(true) { "raise" } else { "flash" }.to_string()
    });
    if let Some(w) = app.get_webview_window("main") {
        match mode.as_str() {
            "raise" => {
                let _ = w.unminimize();
                let _ = w.show();
                // Windows' foreground lock can refuse SetForegroundWindow outright.
                // The momentary always-on-top toggle is the standard workaround.
                let _ = w.set_always_on_top(true);
                let _ = w.set_focus();
                let _ = w.set_always_on_top(false);
            }
            "surface" => {
                #[cfg(windows)]
                {
                    use windows::Win32::Foundation::HWND;
                    use windows::Win32::UI::WindowsAndMessaging::{
                        SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE,
                        SWP_NOSIZE, SW_SHOWNOACTIVATE,
                    };
                    if let Ok(h) = w.hwnd() {
                        let hwnd = HWND(h.0 as _);
                        unsafe {
                            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                            let _ = SetWindowPos(
                                hwnd,
                                HWND_TOPMOST,
                                0,
                                0,
                                0,
                                0,
                                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
                            );
                        }
                    }
                    // Native safety net: the JS release path lives in webview
                    // memory, so a reload/crash mid-prompt would leave the
                    // window permanently above every game. The consent
                    // deadline is 45s; drop TOPMOST unconditionally after 60s
                    // (a re-drop after the JS release is a harmless no-op).
                    let app2 = app.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_secs(60));
                        release_attention_topmost(app2);
                    });
                }
                #[cfg(not(windows))]
                {
                    // No no-activate primitive here; visible-but-unfocused is
                    // the best available. Unminimize like the raise path, or a
                    // minimised window stays invisible.
                    let _ = w.unminimize();
                    let _ = w.show();
                }
            }
            _ => {} // "flash": the request_user_attention below is the whole job
        }
        // Always lands, even when raising is refused or skipped.
        let _ = w.request_user_attention(Some(tauri::UserAttentionType::Critical));
    }
}

/// Undo `attention_main_window("surface")`: drop the TOPMOST bit (without
/// activating anything) once the consent prompt has been answered — allow,
/// deny, auto-deny or revoke. Leaving the window permanently above the game
/// would be its own bug.
#[tauri::command]
fn release_attention_topmost(app: tauri::AppHandle) {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("main") {
        #[cfg(windows)]
        {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::{
                SetWindowPos, HWND_NOTOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            };
            if let Ok(h) = w.hwnd() {
                unsafe {
                    let _ = SetWindowPos(
                        HWND(h.0 as _),
                        HWND_NOTOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
                    );
                }
            }
        }
        #[cfg(not(windows))]
        {
            let _ = w.set_always_on_top(false);
        }
    }
}

/// Start the host-side kill switch. The custom hotkey (`kill_vk` + `kill_mods`
/// bitmask 1=Ctrl 2=Alt 4=Shift) always revokes, even while a controlled game
/// has focus, via a one-shot `host-killswitch-hotkey` event. When `any_input`
/// is true, ANY real host mouse/keyboard input also revokes (one-shot
/// `host-input-detected`).
///
/// SYNC ON PURPOSE, AND NON-BLOCKING. A sync command runs on the main (UI)
/// thread — the one the tray menu's modal loop also runs on — so this only
/// appends the request to the guard's own worker thread and returns; the
/// hook-thread lifecycle (which may wait for a predecessor to unwind) runs
/// there. It stays sync so start and stop run in the order the IPC layer
/// delivers them: an `async` command would add task-pool reordering, letting
/// a `stop_control_guard` delivered later overtake it. (Delivery order is
/// still not a promise that two separate invokes arrive in the order JS
/// issued them.) The frontend never awaits the outcome (it is best-effort;
/// the Stop button always works).
#[cfg(feature = "remote-control")]
#[tauri::command]
fn start_control_guard(app: tauri::AppHandle, any_input: bool, kill_vk: u32, kill_mods: u32) {
    remote_control::start_guard(app, any_input, kill_vk, kill_mods);
}

/// Stop the physical-input kill switch and release held input. Same shape as
/// `start_control_guard`: the release is queued behind every injected event
/// delivered before it, right here (its place in the injection FIFO is
/// unchanged), and everything that waits — the hook thread's unwind, the
/// release's acknowledgement and its inline fallback — runs on the guard's
/// worker, never on the UI thread. So the invoke resolves BEFORE the release
/// has run; no caller waits on it (teardown awaits `release_control_input`).
#[cfg(feature = "remote-control")]
#[tauri::command]
fn stop_control_guard() {
    remote_control::stop_guard();
}

/// Start the global hotkey listener: emits a `global-hotkey` event per key
/// TRANSITION of any watched virtual-key (with live modifier state), so
/// push-to-talk and the voice shortcuts work while a game has focus. `keys`
/// is the currently-bound VK codes — nothing else is ever forwarded, and OS
/// auto-repeat is collapsed on the Rust side. Calling again just swaps the
/// watch list (rebinds apply live).
/// Returns TRUE only when a hook is really watching — the frontend disables
/// its own stuck-key safety net based on this, so it must not be optimistic.
#[tauri::command]
fn start_hotkey_listener(app: tauri::AppHandle, keys: Vec<u32>) -> bool {
    hotkeys::start(app, keys)
}

/// Stop the global hotkey listener (leaving a voice call).
#[tauri::command]
fn stop_hotkey_listener() {
    hotkeys::stop();
}

/// Report what the native hotkey feed believes, for diagnosing "hotkeys don't
/// work when Puca isn't focused" WHILE IT IS HAPPENING.
///
/// Read it from DevTools. The frontend adds its own half (in-call state, the
/// bindings, the start/stop log with reasons) and this native half:
///   await __pucaHotkeysDebug.snapshot()
/// NOT window.__TAURI__ — withGlobalTauri is off on purpose, that global does
/// not exist. The native half alone, on any build:
///   await window.__TAURI_INTERNALS__.invoke('hotkey_diag')
///
/// `starts` / `stops` are lifetime call counts: active:false with both at
/// zero means nothing in this process ever asked for a hook.
///
/// How to read the answer:
///   hook_live false          -> the low-level hook is not installed; the feed
///                               is not running at all.
///   watching missing your VK -> your binding never reached the native side;
///                               the fault is in the frontend, not the hook.
///   events_seen stuck at 0   -> the hook is installed but receiving nothing.
///   events_seen rising       -> the hook sees your key and something further
///                               down (modifier match, action routing) drops
///                               it — a completely different bug.
#[tauri::command]
fn hotkey_diag() -> serde_json::Value {
    hotkeys::diag()
}

/// Enumerate monitors + the virtual desktop so the host can map the shared
/// surface onto the right screen (multi-monitor / negative coordinates).
#[cfg(feature = "remote-control")]
#[tauri::command]
fn list_monitors() -> remote_control::MonitorList {
    remote_control::list_monitors()
}

/// Set which monitor the injected absolute moves map onto (None = primary).
#[cfg(feature = "remote-control")]
#[tauri::command]
fn set_control_monitor(target: Option<remote_control::TargetMonitor>) {
    remote_control::set_target(target);
}

/// Release every key/button currently held (called on any control teardown).
/// Ordered behind the injection queue, so a queued `down` cannot re-stick a
/// key after this reports done.
#[cfg(feature = "remote-control")]
#[tauri::command]
fn release_control_input() {
    remote_control::release_all_ordered();
}

/// Open an external URL in the system browser / default handler (update
/// prompt, chat message links). Scheme-ALLOWLISTED so the webview can never
/// launch arbitrary programs (file:, javascript:, UNC paths, custom schemes).
/// http/https/mailto mirrors the chat parser's SAFE_URL_SCHEMES minus the
/// internal sovereign-enc scheme, which never reaches an anchor.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    let allowed = lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("mailto:");
    if !allowed {
        return Err("Only http(s) and mailto URLs can be opened".to_string());
    }
    opener::open(&url).map_err(|e| e.to_string())
}

/// Runtime-generated red disc (RGBA) for the unread badge — no asset files.
/// A plain filled disc with a ~1px soft edge: Windows renders taskbar
/// overlays at ~16px, where any glyph or count would be unreadable.
fn dot_rgba(size: u32, rgb: [u8; 3]) -> Vec<u8> {
    let mut buf = vec![0u8; (size * size * 4) as usize];
    let c = (size as f32 - 1.0) / 2.0;
    let r = size as f32 * 0.42;
    for y in 0..size {
        for x in 0..size {
            let dx = x as f32 - c;
            let dy = y as f32 - c;
            let a = ((r - (dx * dx + dy * dy).sqrt() + 0.5).clamp(0.0, 1.0) * 255.0) as u8;
            if a > 0 {
                let i = ((y * size + x) * 4) as usize;
                buf[i] = rgb[0];
                buf[i + 1] = rgb[1];
                buf[i + 2] = rgb[2];
                buf[i + 3] = a;
            }
        }
    }
    buf
}

/// The app icon with the red unread dot composed into the bottom-right
/// corner — used as the tray icon while there are unread messages.
fn badged_tray_icon(app: &tauri::AppHandle, rgb: [u8; 3]) -> Option<tauri::image::Image<'static>> {
    let base = app.default_window_icon()?;
    let (w, h) = (base.width(), base.height());
    // A base icon smaller than the minimum dot would underflow the offset
    // math below (w - dot on u32). No badge beats a panic.
    if w.min(h) < 8 {
        return None;
    }
    let mut rgba = base.rgba().to_vec();
    let dot = (w.min(h) / 2).max(8); // must stay legible at the 16px tray size
    let dot_rgba = dot_rgba(dot, rgb);
    let (ox, oy) = (w - dot, h - dot);
    for y in 0..dot {
        for x in 0..dot {
            let si = ((y * dot + x) * 4) as usize;
            let a = dot_rgba[si + 3] as u32;
            if a == 0 {
                continue;
            }
            let di = (((oy + y) * w + (ox + x)) * 4) as usize;
            // Source-over blend so the disc's soft edge composes cleanly.
            for ch in 0..3 {
                let s = dot_rgba[si + ch] as u32;
                let d = rgba[di + ch] as u32;
                rgba[di + ch] = ((s * a + d * (255 - a)) / 255) as u8;
            }
            rgba[di + 3] = rgba[di + 3].max(dot_rgba[si + 3]);
        }
    }
    Some(tauri::image::Image::new_owned(rgba, w, h))
}

/// Show/clear the unread indicator: a red-dot overlay on the Windows taskbar
/// button plus a badged tray icon. The frontend latches it on when a
/// notification-worthy message arrives while the window is unfocused, and
/// clears it on focus. All calls are best-effort — a missing window/tray
/// (shutdown races) must never error into the webview.
#[tauri::command]
fn set_unread_badge(app: tauri::AppHandle, state: tauri::State<'_, TrayTipState>, unread: bool) {
    #[cfg(windows)]
    if let Some(w) = app.get_webview_window("main") {
        let overlay = if unread {
            Some(tauri::image::Image::new_owned(
                dot_rgba(32, BADGE_UNREAD),
                32,
                32,
            ))
        } else {
            None
        };
        let _ = w.set_overlay_icon(overlay);
    }
    // Record the flag and let ONE function decide the icon. Setting it directly
    // here meant unread and capture fought over the tray: clearing unread reset
    // the icon to the plain app icon even while the screen was being recorded.
    state.0.lock().unwrap().unread = unread;
    refresh_tray_icon(&app, &state);
}

/// Seconds since the last SYSTEM-WIDE keyboard/mouse input (GetLastInputInfo).
/// Presence probe for the AFK auto-mover: someone deep in a game generates
/// constant input the app can never see as speech — they must not be moved.
/// This is a single idle-duration number, not an input hook; nothing about
/// WHAT was pressed is available.
///
/// Returns idle SECONDS, or **-1 for "no probe on this platform"**. The two
/// are deliberately distinct: 0 means "input just now, definitely present",
/// while -1 tells the client it has no presence signal at all so it should
/// fall back to the plain inactivity timer. Returning 0 in both cases (the
/// first cut) meant any non-Windows desktop build read as permanently active
/// and AFK auto-move silently never fired there.
///
/// A probe FAILURE on Windows still reports 0/"active" — wrongly moving a
/// present user is the worse outcome, and a failing API is not the same as an
/// absent one.
#[tauri::command]
fn get_idle_seconds() -> i64 {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::SystemInformation::GetTickCount;
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
        let mut lii = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if GetLastInputInfo(&mut lii).as_bool() {
            // Tick counts wrap every ~49.7 days; wrapping_sub stays correct
            // across the wrap.
            return (GetTickCount().wrapping_sub(lii.dwTime) / 1000) as i64;
        }
        return 0; // API failed — assume present.
    }
    #[cfg(not(windows))]
    -1 // no system idle probe here; caller uses the timer alone
}

#[tauri::command]
fn clear_webview_permissions() -> Result<String, String> {
    // WebView2 files are locked while running, so we schedule deletion for next startup
    #[cfg(windows)]
    {
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
            let app_data = std::path::Path::new(&local_app_data).join(env!("PUCA_IDENTIFIER"));
            let marker_file = app_data.join(".clear_permissions_on_start");

            // Create marker file to signal cleanup on next startup
            if let Err(e) = std::fs::create_dir_all(&app_data) {
                return Err(format!("Failed to create app data dir: {}", e));
            }

            if let Err(e) = std::fs::write(&marker_file, "1") {
                return Err(format!("Failed to create marker file: {}", e));
            }

            return Ok("Permissions will be reset on restart. The app will now close.".to_string());
        }
        Err("Could not find LOCALAPPDATA".to_string())
    }

    #[cfg(not(windows))]
    {
        Ok("Permission reset not needed on this platform".to_string())
    }
}

/// Check and clear WebView2 data on startup if marker file exists
fn check_and_clear_permissions_on_startup() {
    #[cfg(windows)]
    {
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
            let app_data = std::path::Path::new(&local_app_data).join(env!("PUCA_IDENTIFIER"));
            let marker_file = app_data.join(".clear_permissions_on_start");
            let webview_path = app_data.join("EBWebView");

            if marker_file.exists() {
                // Remove marker file first
                let _ = std::fs::remove_file(&marker_file);

                // Clear WebView2 data
                if webview_path.exists() {
                    if let Err(e) = std::fs::remove_dir_all(&webview_path) {
                        eprintln!("Failed to clear WebView data on startup: {}", e);
                    } else {
                        println!("WebView permissions cleared successfully on startup");
                    }
                }
            }
        }
    }
}

/// Whether closing the window hides to the tray instead of exiting.
///
/// Default ON, because that is what makes notifications arrive after you close
/// the window — the whole point of the tray. The frontend flips it from
/// Settings via `set_close_to_tray`, and a real Quit is always available from
/// the tray menu, so this can never trap someone in an unquittable app.
static CLOSE_TO_TRAY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

#[tauri::command]
fn set_close_to_tray(enabled: bool) {
    CLOSE_TO_TRAY.store(enabled, std::sync::atomic::Ordering::Relaxed);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// Bring the main window forward. Needed in two places that cannot share a
/// closure: the tray, and the single-instance callback (which fires before
/// `setup` has run).
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Launched by the OS (or with `--hidden`)? Then start in the tray instead of
/// popping a window on every boot — the thing that makes people turn autostart
/// straight back off. Not when the same command line carries a `puca://`
/// invite: opening it is why the app was launched (deep_link::starts_hidden).
fn started_hidden() -> bool {
    deep_link::starts_hidden(&std::env::args().collect::<Vec<_>>())
}

pub fn run() {
    // `Puca.exe --discord-window` is the Discord window's own process
    // (discord_window.rs, discord_host.rs): none of what follows, no Tauri, no
    // plugin, no command. Decided before anything here touches WebView2 or the disk.
    if discord_window::is_window_launch(std::env::args_os()) {
        discord_window::run_window_process();
        return;
    }

    // Check for scheduled permission reset BEFORE WebView2 initializes
    check_and_clear_permissions_on_startup();

    // Mirror the owner's per-app GPU pin onto the WebView2 runtime BEFORE the
    // webview exists: the GPU process reads the pin as it starts, and Tauri
    // creates the config window ahead of `setup`, so `setup` is already too
    // late for this launch. No-op on a machine where this exe is not pinned.
    // The one log line about it is written from `setup`, once the logger is
    // attached — see the module header.
    #[cfg(windows)]
    webview_gpu_pin::apply_before_webview();

    // A `puca://invite/...` link this launch was started with (a COLD start:
    // Windows runs `"<exe>" "<link>"`). Parked BEFORE the builder runs, not in
    // `setup`: the webview can be loading before `setup` finishes, and a page
    // that asked first would find nothing. The page takes it once it is up
    // (deep_link_take); the log line waits for the logger, attached in setup.
    let cold_link = deep_link::link_from_args(std::env::args());
    let cold_link_note = deep_link::describe(&cold_link);

    tauri::Builder::default()
        // State, not a plugin: the single-instance plugin below is still the
        // first PLUGIN, and its callback can already find this.
        .manage(deep_link::DeepLinkState::new(deep_link::invite(cold_link)))
        // FIRST, before every other plugin — that is this plugin's documented
        // requirement, and the failure mode without it is silent (see the
        // Cargo.toml note on WebView2's user-data lock).
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // A second launch should surface the window that already exists
            // rather than doing nothing. Without this, clicking the shortcut
            // while the app sits hidden in the tray looks like a broken app.
            // Not a HIDDEN launch, though (a sign-in autostart while Púca
            // already runs, any `--hidden`): that one leaves the window where
            // it is, as it would have started in the tray.
            if deep_link::second_launch_shows_window(&argv) {
                show_main_window(app);
            }
            // A WARM start: a `puca://` invite link clicked while the app runs
            // arrives as that second launch's argv. Only a link that parses
            // reaches the page, rebuilt from its parts (deep_link.rs).
            deep_link::forward_second_instance(app, &argv);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            // Launched by the OS => start in the tray. A window appearing on
            // every boot is what makes people disable autostart.
            Some(vec!["--hidden"]),
        ))
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        // No dialog plugin: its init script would replace window.confirm and
        // window.alert (save_dialog.rs says what that cost).
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Pop-out windows keep their OWN per-slot geometry (popout.rs): left to
        // this plugin too, two restorers would fight over the same window.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_filter(|label| !popout::is_popout_label(label) && !sticky::is_sticky_label(label))
                .build(),
        )
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // A sticky note's window closed by the person (Alt+F4): the
                // page takes the note off the desktop (sticky.rs).
                sticky::note_close_requested(window.app_handle(), window.label());
                // MAIN only: a pop-out's X must close the pop-out (popout.rs).
                if popout::close_hides_to_tray(
                    window.label(),
                    CLOSE_TO_TRAY.load(std::sync::atomic::Ordering::Relaxed),
                ) {
                    // Hide, don't exit. The WebSocket stays connected, so
                    // MessageNotification keeps arriving and the OS keeps
                    // showing notifications. Quit from the tray menu really
                    // does exit.
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            // The main window really going away (close-to-tray off) takes the
            // pop-outs with it: they have no opener left, and as open windows
            // they would keep the process alive with nothing to come back to.
            if let tauri::WindowEvent::Destroyed = event {
                if window.label() == "main" {
                    popout::close_all(window.app_handle());
                    sticky::close_all(window.app_handle());
                }
            }
        })
        .setup(move |app| {
            // The main window is built HERE rather than from the config at
            // startup ("create": false in tauri.conf.json): a new-window
            // handler can only be attached at build time, and it is what turns
            // the app's `window.open("about:blank#puca-pop-<n>")` into a stream
            // pop-out window (popout.rs). Everything else stays denied, as it
            // was. Same config entry, so size, args and drag-drop are unchanged.
            app.manage(popout::PopoutState::load(app.handle()));
            // Sticky notes ride the same new-window handler (sticky.rs).
            app.manage(sticky::StickyState::load(app.handle()));
            app.manage(local_model::LocalModelState::default());
            {
                let main_cfg = app
                    .config()
                    .app
                    .windows
                    .iter()
                    .find(|w| w.label == "main")
                    .cloned()
                    .ok_or("tauri.conf.json has no \"main\" window")?;
                let opener = app.handle().clone();
                let reloader = app.handle().clone();
                tauri::WebviewWindowBuilder::from_config(app.handle(), &main_cfg)?
                    .on_new_window(move |url, features| {
                        if sticky::requested_slot(url.as_str()).is_some() {
                            sticky::open_requested(&opener, &url, features)
                        } else {
                            popout::open_requested(&opener, &url, features)
                        }
                    })
                    // A reload (or any navigation) of the main page orphans
                    // every pop-out: nothing can fill or close them from the
                    // new page. Close them as it starts.
                    .on_page_load(move |_webview, payload| {
                        if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                            popout::close_all(&reloader);
                            // The page that loads next opens the notes again.
                            sticky::close_all(&reloader);
                            // An ask to the local model belongs to the page
                            // that made it (a reload or a sign-out that
                            // reloads runs none of its cleanup).
                            if let Some(asks) = reloader.try_state::<local_model::LocalModelState>() {
                                asks.stop_all();
                            }
                            // The stage that made the window fullscreen is gone
                            // with the page; leave it, or nothing on screen can.
                            #[cfg(feature = "remote-control")]
                            if STAGE_FULLSCREEN.swap(false, std::sync::atomic::Ordering::SeqCst) {
                                let _ = _webview.set_fullscreen(false);
                            }
                        }
                    })
                    .build()?;
            }

            // 0.9.0 renamed the executable (app.exe -> Puca.exe / Puca-Lite.exe).
            // The autostart Run value stores a PATH, so an entry written by an
            // older install points at a file that no longer exists while the
            // toggle still reads "enabled". enable() is an idempotent write of
            // the current executable's path: re-pin whenever the entry exists.
            {
                use tauri_plugin_autostart::ManagerExt;
                let launcher = app.autolaunch();
                if launcher.is_enabled().unwrap_or(false) {
                    if let Err(e) = launcher.enable() {
                        eprintln!("autostart: could not re-pin the Run entry to this executable: {e}");
                    }
                }
            }
            #[cfg(windows)]
            app.manage(Arc::new(AudioCaptureState::default()));
            app.manage(TrayTipState::default());
            #[cfg(windows)]
            app.manage(Arc::new(ClipCaptureState::default()));
            #[cfg(windows)]
            app.manage(Arc::new(ClipDesktopAudioState::default()));
            #[cfg(feature = "remote-control")]
            {
                app.manage(Arc::new(host_update::HostUpdateState::default()));
                app.manage(Arc::new(display_power::DisplayPower::default()));
                let topology = Arc::new(display_topology::DisplayTopology::default());
                app.manage(topology.clone());
                // A leftover detach marker means the last run died mid-detach:
                // put the displays back before anything else runs. Off-thread —
                // SetDisplayConfig can block, and this is the webview's setup.
                std::thread::Builder::new()
                    .name("display-topology-startup".into())
                    .spawn(move || topology.restore_if_marked())
                    .ok();
            }

            // Suspend / session-lock feed (session_events.rs): lets in-memory
            // features such as the clip replay buffer wipe themselves before a
            // hibernation writes RAM to disk. Best effort; the app is fine without it.
            session_events::windows_impl::start(app.handle().clone());

            // The Windows default microphone moving (mic_default_watch.rs):
            // logged, and told to the page, whose device watchdog follows it
            // mid-call. Listens only; best effort, like the feed above.
            mic_default_watch::start(app.handle().clone());

            // Tray icon. This is what makes a notification possible at all when
            // the window is closed: until now `close` ended the process, so
            // there was no socket, no MessageNotification, and nothing for the
            // OS to show. Hiding to the tray keeps the existing WebSocket alive,
            // which means desktop notifications need NO push service, no FCM,
            // no APNs and no third party — only the app still being here.
            let open_item = MenuItem::with_id(app, "open", "Open Puca", true, None::<&str>)?;
            // THE KILL SWITCH for file access, and it belongs here rather than in
            // the window.
            //
            // An armed host grants files without a dialog, and a file-only
            // session shows no picture — so the person at this machine may have
            // no window open and nothing on screen to click. The tray is the only
            // surface guaranteed to be present, which makes it the only place a
            // revoke can actually live. Always enabled: a menu item that greys
            // itself out would leak whether a grant is currently live to anyone
            // who can see the menu, and revoking nothing costs nothing.
            #[cfg(feature = "remote-control")]
            let stop_files_item =
                MenuItem::with_id(app, "stop-files", "Stop file access", true, None::<&str>)?;
            // Sticky notes (sticky.rs): the full app and Lite alike. "New"
            // asks the page, which owns the notes; Show and Hide act on the
            // windows directly, so they work while the page is busy.
            let sticky_new_item = MenuItem::with_id(app, "sticky-new", "New sticky note", true, None::<&str>)?;
            let sticky_show_item = MenuItem::with_id(app, "sticky-show", "Show sticky notes", true, None::<&str>)?;
            let sticky_hide_item = MenuItem::with_id(app, "sticky-hide", "Hide sticky notes", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            #[cfg(feature = "remote-control")]
            let tray_menu = Menu::with_items(app, &[&open_item, &sticky_new_item, &sticky_show_item, &sticky_hide_item, &stop_files_item, &quit_item])?;
            #[cfg(not(feature = "remote-control"))]
            let tray_menu = Menu::with_items(app, &[&open_item, &sticky_new_item, &sticky_show_item, &sticky_hide_item, &quit_item])?;

            let show_main = show_main_window;

            // Honour --hidden. The window is created visible (so an ordinary
            // launch has no flash), and only an OS-started instance hides it.
            // And a host update's relaunch, whose installer passes on only the
            // arguments the updated app had: one closed to the tray had none,
            // and must not come back on the screen (host_update.rs). Read
            // first, whatever the command line says: the marker is one-shot.
            #[cfg(feature = "remote-control")]
            let relaunched_hidden = host_update::take_relaunch_hidden(&app.package_info().version.to_string());
            #[cfg(not(feature = "remote-control"))]
            let relaunched_hidden = false;
            if started_hidden() || relaunched_hidden {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }

            TrayIconBuilder::with_id("main-tray")
                .icon(app.default_window_icon().cloned().ok_or("no window icon")?)
                .tooltip("Puca")
                .menu(&tray_menu)
                // Left-click should restore, not open the menu — the menu is
                // right-click, which is what people expect on Windows.
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                    }
                    // Revoke every file grant this machine is currently handing
                    // out. Done by asking the frontend rather than the agent
                    // directly: the frontend owns the session list, and the
                    // agent takes a session id per grant. It re-reads the scope
                    // on every request, so this takes effect on the next one
                    // with no reconnect.
                    #[cfg(feature = "remote-control")]
                    "stop-files" => {
                        use tauri::Emitter;
                        let _ = app.emit("sovereign://revoke-file-access", ());
                    }
                    "sticky-new" => {
                        use tauri::Emitter;
                        let _ = app.emit_to("main", sticky::EVENT_NEW_NOTE, ());
                    }
                    "sticky-show" => sticky::set_all_visible(app, true),
                    "sticky-hide" => sticky::set_all_visible(app, false),
                    // The ONLY way to actually exit once close-to-tray is on.
                    // Without this the app would be unquittable from the UI,
                    // which is worse than not having a tray at all.
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(move |tray, event| {
                    match event {
                        TrayIconEvent::Click { button: tauri::tray::MouseButton::Left, button_state: tauri::tray::MouseButtonState::Up, .. } => {
                            show_main(tray.app_handle());
                        }
                        // INSTRUMENTATION for the "right-clicking the tray
                        // freezes the remote mouse" report: the context menu
                        // that follows this event runs a modal message loop
                        // on the MAIN thread until it is dismissed, and that
                        // thread also dispatches every Tauri invoke (including
                        // the webview host's input injection). This stamp
                        // marks the window in agent.log; pair it with the
                        // host's [inject-slow] lines. RC-only (the stall it
                        // investigates can't happen without live input
                        // injection) — the native context menu itself still
                        // opens on right-click regardless, that's Tauri's
                        // default tray behaviour, not this handler.
                        //
                        // The write itself is handed OFF the main thread: a
                        // synchronous file append here ran on the very thread
                        // whose stalls this line exists to catch, right as the
                        // menu took input.
                        #[cfg(feature = "remote-control")]
                        TrayIconEvent::Click { button: tauri::tray::MouseButton::Right, button_state: tauri::tray::MouseButtonState::Up, .. } => {
                            drop(tauri::async_runtime::spawn_blocking(|| {
                                agent_ipc::agent_log(
                                    "[tray] context menu opening (its modal loop runs on the main thread until dismissed)".into(),
                                )
                            }));
                        }
                        _ => {}
                    }
                })
                .build(app)?;

            // Open partial files for in-flight peer-to-peer transfers.
            app.manage(file_transfer::TransferFiles::default());
            #[cfg(feature = "remote-control")]
            {
                app.manage(tunnel_cmd::Tunnels::default());
                app.manage(unattended_store::UaGateState::default());
            }

            // Logger: debug builds log to stdout + the webview console; release
            // builds log to a FILE only (no console spam) so field diagnostics
            // like get_running_apps' session enumeration are actually
            // recoverable. Previously the whole plugin was debug-only, so every
            // log::info!/warn! vanished in the installed app and users asked to
            // check for a diagnostic line correctly saw nothing.
            {
                use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};
                // Local-time stamps: users read this log to correlate with what
                // they just did; UTC lines an hour off caused real confusion.
                //
                // Rotation: the plugin's defaults are a 40 000-byte file and
                // KeepOne (delete-and-restart at the cap). The stream-diag
                // sampler (api/streamDiag.ts) writes a ~300-byte line every
                // second on BOTH ends of a remote-control session, so at the
                // defaults the log self-truncated within two minutes and a
                // reported slow session had no samples left to read. 2 MB per
                // file is about two hours of sampling; KeepSome(2) keeps two
                // dated archives beside the active file (the count excludes
                // the active one — see the plugin's remove_old_files), so a
                // whole control session survives in at most ~6 MB on disk.
                let builder = tauri_plugin_log::Builder::default()
                    .level(log::LevelFilter::Info)
                    .timezone_strategy(TimezoneStrategy::UseLocal)
                    .max_file_size(2 * 1024 * 1024)
                    .rotation_strategy(RotationStrategy::KeepSome(2));
                let builder = if cfg!(debug_assertions) {
                    builder
                        .target(Target::new(TargetKind::Stdout))
                        .target(Target::new(TargetKind::Webview))
                } else {
                    // Release: file only. Lands in the OS log dir for this app —
                    // on Windows: %LOCALAPPDATA%\com.sovereign.chat\logs\puca.log
                    builder
                        .clear_targets()
                        .target(Target::new(TargetKind::LogDir {
                            file_name: Some("puca".into()),
                        }))
                };
                app.handle().plugin(builder.build())?;
            }

            // Now that log lines have somewhere to go: what the GPU-pin mirror
            // did before the webview came up, and whether the runtime actually
            // running is the one it pinned (off-thread; silent when it is).
            #[cfg(windows)]
            {
                webview_gpu_pin::log_outcome();
                webview_gpu_pin::confirm_running_webview();
            }
            // Whether this launch carried a link — never the link's text.
            if let Some(line) = cold_link_note {
                log::info!("{line} (at launch)");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(all(windows, feature = "remote-control"))]
            service_cmd::service_state,
            #[cfg(all(windows, feature = "remote-control"))]
            lock_screen::lock_screen_state,
            #[cfg(feature = "remote-control")]
            host_update::host_update_offer,
            #[cfg(feature = "remote-control")]
            host_update::host_update_download,
            #[cfg(feature = "remote-control")]
            host_update::host_update_status,
            #[cfg(feature = "remote-control")]
            host_update::host_update_cancel,
            #[cfg(feature = "remote-control")]
            host_update::host_update_install,
            #[cfg(feature = "remote-control")]
            host_update::host_update_record,
            #[cfg(feature = "remote-control")]
            host_update::host_update_note_seen,
            #[cfg(feature = "remote-control")]
            host_update::host_presence,
            #[cfg(all(windows, feature = "remote-control"))]
            lock_screen::lock_screen_begin_enrol,
            #[cfg(all(windows, feature = "remote-control"))]
            lock_screen::lock_screen_finish_enrol,
            #[cfg(all(windows, feature = "remote-control"))]
            lock_screen::lock_screen_arm,
            #[cfg(all(windows, feature = "remote-control"))]
            lock_screen::lock_screen_disarm,
            #[cfg(all(windows, feature = "remote-control"))]
            lock_screen::lock_screen_unenrol,
            #[cfg(all(windows, feature = "remote-control"))]
            service_cmd::service_enable,
            #[cfg(all(windows, feature = "remote-control"))]
            service_cmd::service_disable,
            #[cfg(all(windows, feature = "remote-control"))]
            service_cmd::service_disable_and_forget,
            #[cfg(all(windows, feature = "remote-control"))]
            service_cmd::service_update,
            #[cfg(all(windows, feature = "remote-control"))]
            service_cmd::service_bundled_fingerprint,
            #[cfg(all(windows, feature = "remote-control"))]
            service_cmd::virtual_screen_state,
            #[cfg(all(windows, feature = "remote-control"))]
            service_cmd::virtual_screen_install,
            #[cfg(all(windows, feature = "remote-control"))]
            service_cmd::virtual_screen_remove,
            set_close_to_tray,
            get_running_apps,
            start_app_audio_capture,
            start_multi_app_audio_capture,
            set_app_capture_gain,
            add_app_audio_source,
            remove_app_audio_source,
            window_owner,
            stop_app_audio_capture,
            hide_screen_capture_bar,
            start_clip_video_capture,
            stop_clip_video_capture,
            clip_capture_status,
            start_clip_desktop_audio,
            stop_clip_desktop_audio,
            #[cfg(feature = "remote-control")]
            inject_input,
            #[cfg(feature = "remote-control")]
            inject_input_batch,
            #[cfg(feature = "remote-control")]
            stage_fullscreen,
            device_key_ensure,
            device_key_sign,
            ua_seed_protect,
            ua_seed_unprotect,
            #[cfg(feature = "remote-control")]
            device_key_dh,
            #[cfg(feature = "remote-control")]
            device_key_forget,
            #[cfg(feature = "remote-control")]
            wol_send,
            #[cfg(feature = "remote-control")]
            lan::lan_info,
            #[cfg(feature = "remote-control")]
            tunnel_cmd::tunnel_arm_host,
            #[cfg(feature = "remote-control")]
            tunnel_cmd::tunnel_open_listener,
            #[cfg(feature = "remote-control")]
            tunnel_cmd::tunnel_inbound,
            #[cfg(feature = "remote-control")]
            tunnel_cmd::tunnel_status,
            #[cfg(feature = "remote-control")]
            tunnel_cmd::tunnel_close,
            #[cfg(feature = "remote-control")]
            tunnel_cmd::tunnel_policy_get,
            #[cfg(feature = "remote-control")]
            tunnel_cmd::tunnel_policy_set,
            #[cfg(feature = "remote-control")]
            unattended_store::unattended_state,
            #[cfg(feature = "remote-control")]
            unattended_store::unattended_arm,
            #[cfg(feature = "remote-control")]
            unattended_store::unattended_disarm,
            #[cfg(feature = "remote-control")]
            unattended_store::unattended_challenge,
            #[cfg(feature = "remote-control")]
            unattended_store::unattended_verify,
            #[cfg(feature = "remote-control")]
            privacy_screen::privacy_screen_engage,
            #[cfg(feature = "remote-control")]
            privacy_screen::privacy_screen_release,
            #[cfg(feature = "remote-control")]
            privacy_screen::privacy_screen_supported,
            #[cfg(feature = "remote-control")]
            privacy_screen::privacy_screen_lock_would_blind,
            #[cfg(feature = "remote-control")]
            power::power_action,
            #[cfg(feature = "remote-control")]
            power::display_power_session_end,
            #[cfg(feature = "remote-control")]
            audio_hub::audio_hub_request,
            stream_boost::set_stream_boost,
            log_stream_diag,
            popout::popout_supported,
            popout::popout_pin,
            popout::popout_close,
            sticky::sticky_supported,
            local_model::local_model_supported,
            local_model::local_model_test,
            local_model::local_model_ask,
            local_model::local_model_stop,
            sticky::sticky_bind,
            sticky::sticky_rekey,
            sticky::sticky_close,
            sticky::sticky_pin,
            sticky::sticky_drag,
            sticky::sticky_raise,
            sticky::sticky_dock,
            sticky::sticky_dock_state,
            sticky::sticky_set_visible,
            sticky::sticky_show_main,
            sticky::sticky_forget,
            sticky::sticky_hotkey,
            support_log::read_support_log,
            mic_levels::log_mic_levels,
            #[cfg(feature = "remote-control")]
            agent_ipc::agent_probe,
            #[cfg(feature = "remote-control")]
            agent_ipc::agent_diagnose,
            #[cfg(feature = "remote-control")]
            agent_ipc::agent_log,
            #[cfg(feature = "remote-control")]
            agent_ipc::agent_request,
            #[cfg(feature = "remote-control")]
            agent_ipc::agent_stop,
            #[cfg(feature = "remote-control")]
            clipboard_read_text,
            #[cfg(feature = "remote-control")]
            clipboard_write_text,
            autostart_enabled,
            set_autostart,
            #[cfg(feature = "remote-control")]
            set_device_session_indicator,
            set_clip_armed_indicator,
            set_screen_share_indicator,
            reset_capture_state,
            #[cfg(feature = "remote-control")]
            list_anticheat_processes,
            attention_main_window,
            release_attention_topmost,
            toasts::toast_show,
            toasts::toast_clear,
            toasts::toast_clear_all,
            #[cfg(feature = "remote-control")]
            start_control_guard,
            #[cfg(feature = "remote-control")]
            stop_control_guard,
            start_hotkey_listener,
            stop_hotkey_listener,
            hotkey_diag,
            #[cfg(feature = "remote-control")]
            list_monitors,
            #[cfg(feature = "remote-control")]
            set_control_monitor,
            #[cfg(feature = "remote-control")]
            release_control_input,
            open_external,
            deep_link::deep_link_take,
            discord_window::discord_window_open,
            discord_window::discord_window_clear_data,
            set_unread_badge,
            get_idle_seconds,
            clear_webview_permissions,
            file_transfer::transfer_begin,
            file_transfer::transfer_write,
            heif::heif_to_jpeg,
            file_transfer::transfer_finish,
            file_transfer::transfer_abort,
            rc_leftovers::rc_leftovers_status,
            rc_leftovers::rc_leftovers_remove,
            file_transfer::attachment_save,
            save_dialog::choose_save_path,
            #[cfg(feature = "remote-control")]
            file_transfer::shareable_folders,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|handle, event| {
            // On exit, release any keys/buttons a control session left held so a
            // crash/quit mid-control can't strand input down in the target app.
            if let tauri::RunEvent::Exit = event {
                // Quitting (tray Quit, an update restart) ends the loop with no
                // per-window Destroyed: the open pop-outs' size and place for
                // this session are written out here or never.
                popout::save_on_exit(handle);
                sticky::save_on_exit(handle);
                // Unregister the default-microphone listener (bounded wait).
                mic_default_watch::stop();
                #[cfg(feature = "remote-control")]
                {
                    remote_control::release_all_ordered();
                    // The agent holds a screen capture and can inject input; it
                    // must not outlive the app that authorises it.
                    agent_ipc::agent_stop();
                    // Forwarded ports must not outlive the app either: an
                    // orphaned listener is a route into this machine's network
                    // with nothing left to authorise it.
                    if let Some(tunnels) = handle.try_state::<tunnel_cmd::Tunnels>() {
                        tunnel_cmd::close_all(&tunnels);
                    }
                    // A detached display topology must not outlive the app: the
                    // tray Quit path skips the JS teardown that normally restores
                    // it, and "come back when the session ends" has to stay true
                    // for the person at the machine. Quiet when nothing is
                    // detached; the startup marker covers a hard crash.
                    if let Some(dt) =
                        handle.try_state::<Arc<display_topology::DisplayTopology>>()
                    {
                        dt.on_session_end();
                    }
                }
            }
        });
}
