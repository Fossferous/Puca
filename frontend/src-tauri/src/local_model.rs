//! "Ask your local model" for Púca Notes (docs/NOTES.md, *Ask your local
//! model*; docs/SECURITY_MODEL.md, *Notes handed to a local model*).
//!
//! THE ONE PLACE A NOTE'S PLAINTEXT LEAVES THE PAGE ON PURPOSE. The person
//! picks notes and asks a question; the page builds the prompt and hands it
//! here, and this module posts it to an OpenAI-compatible
//! `/v1/chat/completions` endpoint (Ollama and LM Studio both serve one) and
//! streams the answer back over a Tauri channel. It runs in Rust, not in the
//! page, so there is no CORS to configure in the model server, no
//! `OLLAMA_ORIGINS` to widen and no browser local-network prompt.
//!
//! What keeps it to THIS PC:
//!
//!  - THE ENDPOINT GUARD (`check_endpoint`). Only `http`/`https`, no
//!    credentials, query or fragment in the address, and the host a LOOPBACK
//!    one (`127.0.0.0/8`, `::1`, `localhost`) unless the caller says the
//!    person confirmed, in the setting, that the notes will leave this PC
//!    unencrypted. `localhost` is never looked up: it is pinned to 127.0.0.1
//!    and ::1, so a hosts file or a DNS answer cannot point it elsewhere.
//!  - NO PROXY, NO REDIRECTS. The updater's reqwest is built with the
//!    system-proxy feature; a client that honoured it would hand a loopback
//!    request, notes and all, to whatever proxy Windows is configured with.
//!    And a 3xx from the endpoint is an answer, never a hop to another host.
//!  - NOTHING KEPT. The prompt and the answer live in this call's stack and
//!    nowhere else: no file, no log line carries a word of either (errors
//!    carry a status and the server's own short error message, never the
//!    request), and nothing is cached between calls.
//!  - BOUNDED. A connect that fails is "not running", at once; the first
//!    byte has `FIRST_BYTE` from the request's start (a model loading into
//!    memory is slow), an error reply's body `ERROR_BODY`, each
//!    later chunk `IDLE`, the whole answer `TOTAL`, and the answer stops at
//!    `MAX_ANSWER_BYTES`. A Stop from the page aborts the task.
//!
//! The answer is UNTRUSTED text: the page renders it as plain text and
//! writes nothing back into a note unless the person presses Copy or Add as
//! a note. Nothing here offers the model tools.
//!
//! The guard protects against a mistake in the address, not against a hostile
//! page: the page already holds the decrypted notes.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use url::{Host, Url};

const CONNECT: Duration = Duration::from_secs(5);
/// Headers and the first chunk. A model that is not yet in memory is loaded
/// by the first request, which can take a minute or more on a big one.
const FIRST_BYTE: Duration = Duration::from_secs(180);
/// Between two chunks once the answer is under way.
const IDLE: Duration = Duration::from_secs(90);
/// The whole answer.
const TOTAL: Duration = Duration::from_secs(15 * 60);
/// The Test button's whole look.
const TEST_TOTAL: Duration = Duration::from_secs(10);
/// Reading an error reply's body for its message: the status alone is
/// enough to show, so a server that trickles it is not waited on.
const ERROR_BODY: Duration = Duration::from_secs(5);

/// The time limits of one ask. One set in production (`LIMITS`); the tests
/// shrink them to see each one bite in seconds.
#[derive(Clone, Copy, Debug)]
struct Limits {
    /// From the moment the request starts to the first chunk of the answer,
    /// headers included: ONE deadline, not one for the headers and another
    /// for the first chunk.
    first_byte: Duration,
    idle: Duration,
    total: Duration,
    error_body: Duration,
}

const LIMITS: Limits = Limits { first_byte: FIRST_BYTE, idle: IDLE, total: TOTAL, error_body: ERROR_BODY };

pub const MAX_PROMPT_BYTES: usize = 512 * 1024;
pub const MAX_SYSTEM_BYTES: usize = 16 * 1024;
pub const MAX_ANSWER_BYTES: usize = 256 * 1024;
const MAX_MODEL_CHARS: usize = 200;
const MAX_ENDPOINT_CHARS: usize = 2048;
/// One SSE line. A server that sends a line longer than this is not one.
const MAX_LINE_BYTES: usize = 1024 * 1024;
/// A non-streamed JSON body, and the Test button's model list.
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_ERROR_CHARS: usize = 300;
const MAX_LISTED_MODELS: usize = 200;

// --- The guard ----------------------------------------------------------------

/// Why an address was refused. The page words each one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum GuardError {
    /// Not a URL at all, empty, or too long.
    Malformed,
    /// Not http or https.
    Scheme,
    /// `user:pass@` in the address.
    Credentials,
    /// A `?query` or `#fragment`.
    Extra,
    /// Not this PC, and the person has not confirmed that the notes may go
    /// to another machine unencrypted.
    NotLoopback,
}

impl GuardError {
    pub fn code(self) -> &'static str {
        match self {
            GuardError::Malformed => "malformed",
            GuardError::Scheme => "scheme",
            GuardError::Credentials => "credentials",
            GuardError::Extra => "extra",
            GuardError::NotLoopback => "not-loopback",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    /// `<base>/chat/completions`.
    pub chat: Url,
    /// `<base>/models`, for the Test button.
    pub models: Url,
    /// The host is this PC.
    pub loopback: bool,
    /// `localhost`: pinned to these addresses, never looked up.
    pub pin: Option<(String, Vec<SocketAddr>)>,
}

fn host_is_loopback(host: &Host<&str>) -> bool {
    match host {
        Host::Ipv4(a) => a.is_loopback(),
        Host::Ipv6(a) => a.is_loopback(),
        // The URL parser lowercases a domain and turns any spelling of an
        // IPv4 address (127.1, 0x7f000001) into Host::Ipv4 already.
        Host::Domain(d) => *d == "localhost",
    }
}

/// Check an endpoint the person typed and work out the two URLs to call.
/// `http://127.0.0.1:11434`, `.../v1`, `.../v1/` and
/// `.../v1/chat/completions` all mean the same endpoint.
pub fn check_endpoint(raw: &str, allow_remote: bool) -> Result<Endpoint, GuardError> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > MAX_ENDPOINT_CHARS {
        return Err(GuardError::Malformed);
    }
    let url = Url::parse(raw).map_err(|_| GuardError::Malformed)?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err(GuardError::Scheme);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(GuardError::Credentials);
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err(GuardError::Extra);
    }
    let host = url.host().ok_or(GuardError::Malformed)?;
    let loopback = host_is_loopback(&host);
    if !loopback && !allow_remote {
        return Err(GuardError::NotLoopback);
    }
    let port = url.port_or_known_default().ok_or(GuardError::Malformed)?;
    let pin = match host {
        Host::Domain("localhost") => Some((
            "localhost".to_string(),
            vec![
                SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port),
                SocketAddr::new(IpAddr::V6(Ipv6Addr::LOCALHOST), port),
            ],
        )),
        _ => None,
    };

    let mut path = url.path().trim_end_matches('/').to_string();
    if let Some(stripped) = path.strip_suffix("/chat/completions") {
        path = stripped.to_string();
    }
    if !path.ends_with("/v1") {
        path.push_str("/v1");
    }
    let mut chat = url.clone();
    chat.set_path(&format!("{path}/chat/completions"));
    let mut models = url;
    models.set_path(&format!("{path}/models"));
    Ok(Endpoint { chat, models, loopback, pin })
}

fn client_for(ep: &Endpoint) -> Result<reqwest::Client, String> {
    // reqwest is built with rustls and no crypto provider of its own
    // (tauri-plugin-updater's features): building a client with none
    // installed panics. The updater installs ring the same way.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let mut b = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(CONNECT)
        .user_agent("Puca-Notes");
    if let Some((domain, addrs)) = &ep.pin {
        b = b.resolve_to_addrs(domain, addrs);
    }
    b.build().map_err(|e| e.to_string())
}

// --- Asking -------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AskRequest {
    pub endpoint: String,
    pub model: String,
    #[serde(default)]
    pub allow_remote: bool,
    pub system: String,
    pub prompt: String,
}

/// How an ask ended. `code` names an error for the page to word; `detail` is
/// a status line or the server's own short error message, never the prompt.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AskOutcome {
    /// "done", "stopped" or "error".
    pub status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// The answer reached MAX_ANSWER_BYTES and was cut there.
    pub truncated: bool,
}

impl AskOutcome {
    fn done(truncated: bool) -> Self {
        AskOutcome { status: "done", code: None, detail: None, truncated }
    }
    fn stopped() -> Self {
        AskOutcome { status: "stopped", code: None, detail: None, truncated: false }
    }
    fn error(code: &'static str, detail: Option<String>) -> Self {
        AskOutcome { status: "error", code: Some(code), detail, truncated: false }
    }
}

/// A chunk of the answer, as the page receives it over the channel.
#[derive(Debug, Clone, Serialize)]
pub struct Delta {
    pub text: String,
}

fn valid_model(model: &str) -> bool {
    let m = model.trim();
    !m.is_empty() && m.chars().count() <= MAX_MODEL_CHARS && !m.chars().any(char::is_control)
}

/// The JSON body. No `tools`, no `functions`: the model is given words and
/// asked for words.
pub fn request_body(model: &str, system: &str, prompt: &str) -> serde_json::Value {
    serde_json::json!({
        "model": model.trim(),
        "stream": true,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": prompt },
        ],
    })
}

/// Printable, one line, short: what a server's own error message may show.
fn tidy(s: &str) -> String {
    let one: String = s
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if one.chars().count() > MAX_ERROR_CHARS {
        let mut cut: String = one.chars().take(MAX_ERROR_CHARS).collect();
        cut.push('…');
        cut
    } else {
        one
    }
}

/// `{"error": "..."}` or `{"error": {"message": "..."}}`, as OpenAI-compatible
/// servers send it.
fn error_message(v: &serde_json::Value) -> Option<String> {
    let e = v.get("error")?;
    let s = e.as_str().or_else(|| e.get("message").and_then(|m| m.as_str()))?;
    Some(tidy(s))
}

fn connect_error(e: &reqwest::Error) -> AskOutcome {
    if e.is_connect() {
        AskOutcome::error("not-running", None)
    } else if e.is_timeout() {
        AskOutcome::error("timeout", None)
    } else {
        // reqwest's Display names the URL, which is the person's own
        // endpoint and carries no note text.
        AskOutcome::error("network", Some(tidy(&e.to_string())))
    }
}

/// One step of the stream, decoded.
#[derive(Debug, PartialEq, Eq)]
enum Line {
    Text(String),
    Done,
    Error(String),
    Nothing,
}

fn decode_line(line: &[u8]) -> Result<Line, ()> {
    let line = std::str::from_utf8(line).map_err(|_| ())?;
    let line = line.trim_end_matches('\r');
    let Some(data) = line.strip_prefix("data:") else {
        // Blank lines, `event:`, `id:` and `: keep-alive` comments.
        return Ok(Line::Nothing);
    };
    let data = data.trim();
    if data == "[DONE]" {
        return Ok(Line::Done);
    }
    if data.is_empty() {
        return Ok(Line::Nothing);
    }
    let v: serde_json::Value = serde_json::from_str(data).map_err(|_| ())?;
    if let Some(msg) = error_message(&v) {
        return Ok(Line::Error(msg));
    }
    let choice = v.get("choices").and_then(|c| c.get(0));
    let text = choice
        .and_then(|c| c.get("delta"))
        .and_then(|d| d.get("content"))
        .and_then(|t| t.as_str())
        .unwrap_or("");
    // A last chunk can carry text and a finish_reason; the [DONE] after it
    // (or the end of the body) ends the answer.
    if text.is_empty() { Ok(Line::Nothing) } else { Ok(Line::Text(text.to_string())) }
}

/// Feed `text` to the sink within the answer's budget. True = the budget is
/// spent and the answer stops here.
fn emit_capped(text: &str, sent: &mut usize, sink: &mut (dyn FnMut(&str) + Send)) -> bool {
    let room = MAX_ANSWER_BYTES.saturating_sub(*sent);
    if text.len() <= room {
        *sent += text.len();
        sink(text);
        return false;
    }
    let mut cut = room;
    while cut > 0 && !text.is_char_boundary(cut) {
        cut -= 1;
    }
    if cut > 0 {
        *sent += cut;
        sink(&text[..cut]);
    }
    true
}

async fn next_chunk(
    resp: &mut reqwest::Response,
    started: Instant,
    first: bool,
    lim: Limits,
) -> Result<Option<Vec<u8>>, AskOutcome> {
    // The first chunk gets what is LEFT of the first-byte deadline, which
    // started with the request: the headers already spent some of it.
    let wait = if first { lim.first_byte.saturating_sub(started.elapsed()) } else { lim.idle };
    let left = lim.total.saturating_sub(started.elapsed());
    match tokio::time::timeout(wait.min(left), resp.chunk()).await {
        Err(_) => Err(AskOutcome::error("timeout", None)),
        Ok(Err(e)) => Err(connect_error(&e)),
        Ok(Ok(c)) => Ok(c.map(|b| b.to_vec())),
    }
}

/// Read a whole (capped) body, within the ask's time limits.
async fn read_body(resp: &mut reqwest::Response, started: Instant, lim: Limits) -> Result<Vec<u8>, AskOutcome> {
    let mut body = Vec::new();
    let mut first = true;
    while let Some(c) = next_chunk(resp, started, first, lim).await? {
        first = false;
        if body.len() + c.len() > MAX_BODY_BYTES {
            return Err(AskOutcome::error("bad-reply", Some("the reply was too large".into())));
        }
        body.extend_from_slice(&c);
    }
    Ok(body)
}

/// Read a short error body and pull out the server's message.
async fn http_error(resp: &mut reqwest::Response, budget: Duration) -> AskOutcome {
    let status = resp.status();
    let mut detail = format!("HTTP {}", status.as_u16());
    let mut body = Vec::new();
    // Best effort, small and quick: the status alone is enough to show. The
    // whole read has one budget, so a server that trickles its error body a
    // byte at a time cannot hold the ask open.
    let _ = tokio::time::timeout(budget, async {
        while body.len() < 8 * 1024 {
            match resp.chunk().await {
                Ok(Some(c)) => body.extend_from_slice(&c),
                _ => break,
            }
        }
    })
    .await;
    if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&body) {
        if let Some(msg) = error_message(&v) {
            detail = format!("{detail}: {msg}");
        }
    }
    let code = if status.is_redirection() { "redirect" } else { "http" };
    AskOutcome::error(code, Some(detail))
}

/// Ask, streaming each piece of the answer into `sink`. Every way out is an
/// AskOutcome; nothing here panics on what a server sends.
pub async fn run_ask(req: &AskRequest, sink: &mut (dyn FnMut(&str) + Send)) -> AskOutcome {
    run_ask_within(req, sink, LIMITS).await
}

async fn run_ask_within(req: &AskRequest, sink: &mut (dyn FnMut(&str) + Send), lim: Limits) -> AskOutcome {
    let ep = match check_endpoint(&req.endpoint, req.allow_remote) {
        Ok(ep) => ep,
        Err(g) => return AskOutcome::error("refused", Some(g.code().to_string())),
    };
    if !valid_model(&req.model) {
        return AskOutcome::error("model", None);
    }
    if req.prompt.len() > MAX_PROMPT_BYTES || req.system.len() > MAX_SYSTEM_BYTES {
        return AskOutcome::error("too-large", None);
    }
    let client = match client_for(&ep) {
        Ok(c) => c,
        Err(e) => return AskOutcome::error("network", Some(tidy(&e))),
    };
    let started = Instant::now();
    let send = client
        .post(ep.chat.clone())
        .header("accept", "text/event-stream, application/json")
        .json(&request_body(&req.model, &req.system, &req.prompt))
        .send();
    let mut resp = match tokio::time::timeout(lim.first_byte, send).await {
        Err(_) => return AskOutcome::error("timeout", None),
        Ok(Err(e)) => return connect_error(&e),
        Ok(Ok(r)) => r,
    };
    if !resp.status().is_success() {
        return http_error(&mut resp, lim.error_body).await;
    }
    let is_json = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.to_ascii_lowercase().starts_with("application/json"))
        .unwrap_or(false);
    let mut sent = 0usize;

    if is_json {
        // A server that ignored `stream: true` answers in one piece.
        let body = match read_body(&mut resp, started, lim).await {
            Ok(b) => b,
            Err(o) => return o,
        };
        let Ok(v) = serde_json::from_slice::<serde_json::Value>(&body) else {
            return AskOutcome::error("bad-reply", None);
        };
        if let Some(msg) = error_message(&v) {
            return AskOutcome::error("server", Some(msg));
        }
        let Some(text) = v
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(|t| t.as_str())
        else {
            return AskOutcome::error("bad-reply", None);
        };
        let truncated = emit_capped(text, &mut sent, sink);
        return AskOutcome::done(truncated);
    }

    let mut buf: Vec<u8> = Vec::new();
    let mut first = true;
    let mut any = false;
    loop {
        let chunk = match next_chunk(&mut resp, started, first, lim).await {
            Ok(c) => c,
            Err(o) => return o,
        };
        first = false;
        let ended = chunk.is_none();
        if let Some(c) = chunk {
            buf.extend_from_slice(&c);
        } else if !buf.is_empty() {
            // The last line, with no newline after it.
            buf.push(b'\n');
        }
        while let Some(nl) = buf.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = buf.drain(..=nl).collect();
            match decode_line(&line[..line.len() - 1]) {
                Err(()) => return AskOutcome::error("bad-reply", None),
                Ok(Line::Nothing) => {}
                Ok(Line::Done) => return AskOutcome::done(false),
                Ok(Line::Error(msg)) => return AskOutcome::error("server", Some(msg)),
                Ok(Line::Text(t)) => {
                    any = true;
                    if emit_capped(&t, &mut sent, sink) {
                        return AskOutcome::done(true);
                    }
                }
            }
        }
        if buf.len() > MAX_LINE_BYTES {
            return AskOutcome::error("bad-reply", None);
        }
        if ended {
            // No [DONE]: a server that just closes is finished, if it said
            // anything at all.
            return if any { AskOutcome::done(false) } else { AskOutcome::error("bad-reply", None) };
        }
    }
}

// --- Test ---------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestOutcome {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// What the server lists, at most MAX_LISTED_MODELS.
    pub models: Vec<String>,
    /// The model named in the setting is among them (None: none named).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_listed: Option<bool>,
    pub loopback: bool,
}

impl TestOutcome {
    fn fail(o: AskOutcome, loopback: bool) -> Self {
        TestOutcome { ok: false, code: o.code, detail: o.detail, models: vec![], model_listed: None, loopback }
    }
}

/// GET `<base>/models`: is something answering, and does it have the model?
/// Sends no note text.
pub async fn run_test(endpoint: &str, allow_remote: bool, model: &str) -> TestOutcome {
    let ep = match check_endpoint(endpoint, allow_remote) {
        Ok(ep) => ep,
        Err(g) => return TestOutcome::fail(AskOutcome::error("refused", Some(g.code().into())), false),
    };
    let loopback = ep.loopback;
    let client = match client_for(&ep) {
        Ok(c) => c,
        Err(e) => return TestOutcome::fail(AskOutcome::error("network", Some(tidy(&e))), loopback),
    };
    let started = Instant::now();
    let fut = async {
        let mut resp = client.get(ep.models.clone()).send().await.map_err(|e| connect_error(&e))?;
        if !resp.status().is_success() {
            return Err(http_error(&mut resp, ERROR_BODY).await);
        }
        read_body(&mut resp, started, LIMITS).await
    };
    let body = match tokio::time::timeout(TEST_TOTAL, fut).await {
        Err(_) => return TestOutcome::fail(AskOutcome::error("timeout", None), loopback),
        Ok(Err(o)) => return TestOutcome::fail(o, loopback),
        Ok(Ok(b)) => b,
    };
    let Ok(v) = serde_json::from_slice::<serde_json::Value>(&body) else {
        return TestOutcome::fail(AskOutcome::error("bad-reply", None), loopback);
    };
    let models: Vec<String> = v
        .get("data")
        .and_then(|d| d.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|m| m.get("id").and_then(|i| i.as_str()))
                .map(tidy)
                .take(MAX_LISTED_MODELS)
                .collect()
        })
        .unwrap_or_default();
    let named = model.trim();
    let model_listed = if named.is_empty() { None } else { Some(models.iter().any(|m| m == named)) };
    TestOutcome { ok: true, code: None, detail: None, models, model_listed, loopback }
}

// --- Commands -----------------------------------------------------------------

/// The asks under way, by the page's id, so Stop can abort one.
#[derive(Default)]
pub struct LocalModelState {
    running: Mutex<HashMap<u32, tokio::task::AbortHandle>>,
}

impl LocalModelState {
    /// Abort every ask under way. The page asks for it at sign-out, and the
    /// shell does it itself whenever the main page starts loading (lib.rs,
    /// `on_page_load`): a reload or a sign-out that reloads runs no React
    /// cleanup, and an ask left running would stream into a page that is gone
    /// until its own time limit.
    pub fn stop_all(&self) {
        if let Ok(running) = self.running.lock() {
            running.values().for_each(|h| h.abort());
        }
    }
}

#[tauri::command]
pub fn local_model_supported() -> bool {
    true
}

#[tauri::command]
pub async fn local_model_test(endpoint: String, allow_remote: bool, model: String) -> TestOutcome {
    run_test(&endpoint, allow_remote, &model).await
}

#[tauri::command]
pub async fn local_model_ask(
    state: tauri::State<'_, LocalModelState>,
    id: u32,
    request: AskRequest,
    on_delta: tauri::ipc::Channel<Delta>,
) -> Result<AskOutcome, String> {
    let task = tokio::spawn(async move {
        let mut sink = |t: &str| {
            let _ = on_delta.send(Delta { text: t.to_string() });
        };
        run_ask(&request, &mut sink).await
    });
    {
        let mut running = state.running.lock().map_err(|_| "busy".to_string())?;
        if let Some(old) = running.insert(id, task.abort_handle()) {
            old.abort();
        }
    }
    let result = task.await;
    if let Ok(mut running) = state.running.lock() {
        running.remove(&id);
    }
    match result {
        Ok(o) => Ok(o),
        Err(e) if e.is_cancelled() => Ok(AskOutcome::stopped()),
        Err(_) => Ok(AskOutcome::error("network", None)),
    }
}

/// Stop one ask, or every one (`id` omitted: the page is signing out).
#[tauri::command]
pub fn local_model_stop(state: tauri::State<'_, LocalModelState>, id: Option<u32>) {
    let Some(id) = id else {
        state.stop_all();
        return;
    };
    if let Ok(running) = state.running.lock() {
        if let Some(h) = running.get(&id) {
            h.abort();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::thread;

    fn ok(raw: &str) -> Endpoint {
        check_endpoint(raw, false).unwrap_or_else(|e| panic!("{raw} refused: {e:?}"))
    }

    #[test]
    fn loopback_addresses_are_accepted() {
        for raw in [
            "http://127.0.0.1:11434",
            "http://127.0.0.1:11434/",
            "http://localhost:1234/v1",
            "http://LOCALHOST:1234/v1/",
            "http://[::1]:8080",
            "http://127.0.0.2:9000",
            "http://127.1:11434",
            "http://0x7f000001:11434",
            "https://localhost:8443/v1",
            "  http://127.0.0.1:11434  ",
        ] {
            assert!(ok(raw).loopback, "{raw}");
        }
    }

    #[test]
    fn the_paths_mean_one_endpoint() {
        for raw in [
            "http://127.0.0.1:11434",
            "http://127.0.0.1:11434/",
            "http://127.0.0.1:11434/v1",
            "http://127.0.0.1:11434/v1/",
            "http://127.0.0.1:11434/v1/chat/completions",
        ] {
            let ep = ok(raw);
            assert_eq!(ep.chat.as_str(), "http://127.0.0.1:11434/v1/chat/completions", "{raw}");
            assert_eq!(ep.models.as_str(), "http://127.0.0.1:11434/v1/models", "{raw}");
        }
        assert_eq!(ok("http://localhost:1234/api/v1").chat.as_str(), "http://localhost:1234/api/v1/chat/completions");
        assert_eq!(ok("http://localhost:1234/api").chat.as_str(), "http://localhost:1234/api/v1/chat/completions");
    }

    #[test]
    fn localhost_is_pinned_and_never_looked_up() {
        let ep = ok("http://localhost:1234");
        let (domain, addrs) = ep.pin.expect("pinned");
        assert_eq!(domain, "localhost");
        assert_eq!(addrs, vec!["127.0.0.1:1234".parse().unwrap(), "[::1]:1234".parse().unwrap()]);
        assert!(ok("http://127.0.0.1:1234").pin.is_none());
        // The known default port when none is written.
        let (_, addrs) = ok("http://localhost").pin.unwrap();
        assert_eq!(addrs[0].port(), 80);
    }

    #[test]
    fn other_machines_are_refused_without_the_confirmation() {
        for raw in [
            "http://192.168.1.20:11434",
            "http://10.0.0.5:11434",
            "http://[fe80::1]:11434",
            "http://[::ffff:192.168.1.1]:11434",
            "http://0.0.0.0:11434",
            "http://example.com/v1",
            "https://api.openai.com/v1",
            "http://localhost.example.com:11434",
            "http://127.0.0.1.nip.io:11434",
            "http://mypc:11434",
        ] {
            assert_eq!(check_endpoint(raw, false), Err(GuardError::NotLoopback), "{raw}");
            let ep = check_endpoint(raw, true).unwrap_or_else(|e| panic!("{raw} refused even when confirmed: {e:?}"));
            assert!(!ep.loopback, "{raw}");
            assert!(ep.pin.is_none(), "{raw}");
        }
    }

    #[test]
    fn malformed_addresses_are_refused_even_when_confirmed() {
        for (raw, want) in [
            ("", GuardError::Malformed),
            ("   ", GuardError::Malformed),
            ("127.0.0.1:11434", GuardError::Malformed),
            ("localhost:11434", GuardError::Scheme),
            ("not a url", GuardError::Malformed),
            ("http://", GuardError::Malformed),
            ("http://[::1", GuardError::Malformed),
            ("ftp://127.0.0.1/", GuardError::Scheme),
            ("file:///C:/models", GuardError::Scheme),
            ("javascript:alert(1)", GuardError::Scheme),
            ("ws://127.0.0.1:11434", GuardError::Scheme),
            ("http://user:pw@127.0.0.1:11434", GuardError::Credentials),
            ("http://user@127.0.0.1:11434", GuardError::Credentials),
            ("http://127.0.0.1:11434/v1?x=1", GuardError::Extra),
            ("http://127.0.0.1:11434/#frag", GuardError::Extra),
        ] {
            assert_eq!(check_endpoint(raw, false), Err(want), "{raw:?}");
            assert_eq!(check_endpoint(raw, true), Err(want), "{raw:?} (confirmed)");
        }
        let long = format!("http://127.0.0.1/{}", "a".repeat(MAX_ENDPOINT_CHARS));
        assert_eq!(check_endpoint(&long, false), Err(GuardError::Malformed));
    }

    #[test]
    fn the_body_offers_no_tools() {
        let b = request_body(" llama3.1:8b ", "sys", "notes and question");
        assert_eq!(b["model"], "llama3.1:8b");
        assert_eq!(b["stream"], true);
        assert_eq!(b["messages"][0]["role"], "system");
        assert_eq!(b["messages"][0]["content"], "sys");
        assert_eq!(b["messages"][1]["role"], "user");
        assert_eq!(b["messages"][1]["content"], "notes and question");
        let keys: Vec<&String> = b.as_object().unwrap().keys().collect();
        assert_eq!(keys.len(), 3, "{keys:?}");
        assert!(b.get("tools").is_none() && b.get("functions").is_none() && b.get("tool_choice").is_none());
    }

    #[test]
    fn sse_lines_decode() {
        assert_eq!(decode_line(br#"data: {"choices":[{"delta":{"content":"Hi"}}]}"#), Ok(Line::Text("Hi".into())));
        assert_eq!(decode_line(b"data: [DONE]\r"), Ok(Line::Done));
        assert_eq!(decode_line(b": keep-alive"), Ok(Line::Nothing));
        assert_eq!(decode_line(b""), Ok(Line::Nothing));
        assert_eq!(decode_line(br#"data: {"choices":[{"delta":{"role":"assistant"}}]}"#), Ok(Line::Nothing));
        assert_eq!(decode_line(br#"data: {"error":{"message":"model 'x' not found"}}"#), Ok(Line::Error("model 'x' not found".into())));
        assert_eq!(decode_line(br#"data: {"error":"boom"}"#), Ok(Line::Error("boom".into())));
        assert_eq!(decode_line(b"data: {not json"), Err(()));
    }

    #[test]
    fn the_answer_is_cut_on_a_character() {
        let mut got = String::new();
        let mut sent = MAX_ANSWER_BYTES - 1;
        let mut sink = |t: &str| got.push_str(t);
        assert!(emit_capped("éa", &mut sent, &mut sink), "over the cap");
        assert_eq!(got, "", "é is two bytes and one is left: nothing is sent");
        let mut sent = 0;
        let mut got2 = String::new();
        let mut sink2 = |t: &str| got2.push_str(t);
        assert!(!emit_capped("hello", &mut sent, &mut sink2));
        assert_eq!((got2.as_str(), sent), ("hello", 5));
    }

    // --- A stand-in model server on 127.0.0.1 ---------------------------------

    struct Seen {
        head: String,
        body: String,
    }

    /// Serve ONE request with `reply` (a whole raw HTTP response, written in
    /// `pieces` with a pause between) and hand back what was asked.
    fn stand_in(pieces: Vec<Vec<u8>>, pause: Duration) -> (u16, mpsc::Receiver<Seen>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut raw = Vec::new();
            let mut b = [0u8; 4096];
            let (head, body) = loop {
                let n = s.read(&mut b).unwrap_or(0);
                if n == 0 {
                    break (String::from_utf8_lossy(&raw).to_string(), String::new());
                }
                raw.extend_from_slice(&b[..n]);
                let text = String::from_utf8_lossy(&raw).to_string();
                if let Some(at) = text.find("\r\n\r\n") {
                    let head = text[..at].to_string();
                    let len = head
                        .lines()
                        .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap()))
                        .unwrap_or(0);
                    if raw.len() >= at + 4 + len {
                        break (head, String::from_utf8_lossy(&raw[at + 4..at + 4 + len]).to_string());
                    }
                }
            };
            let _ = tx.send(Seen { head, body });
            for p in pieces {
                if s.write_all(&p).is_err() {
                    return;
                }
                let _ = s.flush();
                thread::sleep(pause);
            }
        });
        (port, rx)
    }

    fn sse(parts: &[&str]) -> Vec<Vec<u8>> {
        let mut out = vec![b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n".to_vec()];
        for p in parts {
            out.push(p.as_bytes().to_vec());
        }
        out
    }

    fn ask(port: u16, path: &str) -> (AskOutcome, Vec<String>) {
        let req = AskRequest {
            endpoint: format!("http://127.0.0.1:{port}{path}"),
            model: "stub-model".into(),
            allow_remote: false,
            system: "You answer about notes.".into(),
            prompt: "NOTE: buy milk\nQUESTION: what to buy?".into(),
        };
        let mut got = Vec::new();
        let out = tauri::async_runtime::block_on(async {
            let mut sink = |t: &str| got.push(t.to_string());
            run_ask(&req, &mut sink).await
        });
        (out, got)
    }

    #[test]
    fn a_stream_is_asked_for_and_read_piece_by_piece() {
        let (port, rx) = stand_in(
            sse(&[
                ": ping\n\n",
                "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"Buy \"}}]}\n\n",
                // A line split across two writes.
                "data: {\"choices\":[{\"delta\":{\"cont",
                "ent\":\"milk.\"}}]}\r\n\r\n",
                "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n",
                "data: [DONE]\n\n",
            ]),
            Duration::from_millis(20),
        );
        let (out, got) = ask(port, "/v1");
        assert_eq!(out, AskOutcome::done(false));
        assert_eq!(got, vec!["Buy ".to_string(), "milk.".to_string()]);
        let seen = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(seen.head.starts_with("POST /v1/chat/completions HTTP/1.1"), "{}", seen.head);
        let lower = seen.head.to_ascii_lowercase();
        assert!(lower.contains("content-type: application/json"), "{}", seen.head);
        assert!(!lower.contains("authorization"), "no credentials are sent: {}", seen.head);
        let body: serde_json::Value = serde_json::from_str(&seen.body).unwrap();
        assert_eq!(body, request_body("stub-model", "You answer about notes.", "NOTE: buy milk\nQUESTION: what to buy?"));
    }

    #[test]
    fn a_server_that_ignores_stream_answers_in_one_piece() {
        let body = r#"{"choices":[{"message":{"role":"assistant","content":"Milk."}}]}"#;
        let reply = format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        let (port, _rx) = stand_in(vec![reply.into_bytes()], Duration::ZERO);
        let (out, got) = ask(port, "");
        assert_eq!(out, AskOutcome::done(false));
        assert_eq!(got, vec!["Milk.".to_string()]);
    }

    #[test]
    fn a_missing_model_says_what_the_server_said() {
        let body = r#"{"error":{"message":"model \"stub-model\" not found, try pulling it first"}}"#;
        let reply = format!("HTTP/1.1 404 Not Found\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        let (port, _rx) = stand_in(vec![reply.into_bytes()], Duration::ZERO);
        let (out, got) = ask(port, "");
        assert!(got.is_empty());
        assert_eq!(out.code, Some("http"));
        assert_eq!(out.detail.as_deref(), Some("HTTP 404: model \"stub-model\" not found, try pulling it first"));
    }

    #[test]
    fn a_redirect_is_not_followed() {
        // The stand-in serves one request: a followed redirect would hang on
        // the second and then time out, or reach the other host.
        let reply = b"HTTP/1.1 307 Temporary Redirect\r\nlocation: http://192.0.2.1/v1/chat/completions\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_vec();
        let (port, _rx) = stand_in(vec![reply], Duration::ZERO);
        let (out, _) = ask(port, "");
        assert_eq!(out.code, Some("redirect"), "{out:?}");
    }

    #[test]
    fn a_configured_proxy_is_never_used() {
        // A "proxy" that records whether anything reached it.
        let proxy = TcpListener::bind("127.0.0.1:0").unwrap();
        let proxy_port = proxy.local_addr().unwrap().port();
        proxy.set_nonblocking(true).unwrap();
        let reached = || proxy.accept().is_ok();
        std::env::set_var("HTTP_PROXY", format!("http://127.0.0.1:{proxy_port}"));
        std::env::set_var("http_proxy", format!("http://127.0.0.1:{proxy_port}"));

        // CONTROL: a client that honours the system proxy (reqwest's default,
        // and the updater's) sends this loopback request to the proxy.
        let target = TcpListener::bind("127.0.0.1:0").unwrap();
        let target_port = target.local_addr().unwrap().port();
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        let honouring = reqwest::Client::builder().connect_timeout(Duration::from_secs(2)).build().unwrap();
        let _ = tauri::async_runtime::block_on(async {
            tokio::time::timeout(Duration::from_secs(2), honouring.get(format!("http://127.0.0.1:{target_port}/v1/models")).send()).await
        });
        thread::sleep(Duration::from_millis(100));
        assert!(reached(), "control: a proxy-honouring client must reach the proxy, or this test proves nothing");
        drop(target);

        let (port, rx) = stand_in(sse(&["data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}

", "data: [DONE]

"]), Duration::ZERO);
        let (out, got) = ask(port, "");
        std::env::remove_var("HTTP_PROXY");
        std::env::remove_var("http_proxy");
        assert_eq!(out, AskOutcome::done(false));
        assert_eq!(got, vec!["ok".to_string()]);
        assert!(rx.recv_timeout(Duration::from_secs(2)).is_ok(), "the model server itself was asked");
        thread::sleep(Duration::from_millis(100));
        assert!(!reached(), "the notes went to the proxy");
    }

    #[test]
    fn nothing_listening_is_not_running_at_once() {
        // Bind and drop: the port is closed now.
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let t = Instant::now();
        let (out, _) = ask(port, "");
        assert_eq!(out, AskOutcome::error("not-running", None));
        assert!(t.elapsed() < Duration::from_secs(6), "{:?}", t.elapsed());
    }

    #[test]
    fn a_remote_endpoint_is_refused_before_anything_is_sent() {
        let req = AskRequest {
            endpoint: "http://192.0.2.1:11434".into(),
            model: "m".into(),
            allow_remote: false,
            system: String::new(),
            prompt: "secret".into(),
        };
        let t = Instant::now();
        let out = tauri::async_runtime::block_on(async { run_ask(&req, &mut |_| {}).await });
        assert_eq!(out, AskOutcome::error("refused", Some("not-loopback".into())));
        assert!(t.elapsed() < Duration::from_secs(1), "no connection was tried");
    }

    #[test]
    fn a_bad_model_name_or_an_oversized_prompt_is_refused() {
        let mut req = AskRequest {
            endpoint: "http://127.0.0.1:9".into(),
            model: "".into(),
            allow_remote: false,
            system: String::new(),
            prompt: String::new(),
        };
        let run = |r: &AskRequest| tauri::async_runtime::block_on(async { run_ask(r, &mut |_| {}).await });
        assert_eq!(run(&req).code, Some("model"));
        req.model = "bad\nname".into();
        assert_eq!(run(&req).code, Some("model"));
        req.model = "ok".into();
        req.prompt = "x".repeat(MAX_PROMPT_BYTES + 1);
        assert_eq!(run(&req).code, Some("too-large"));
    }

    #[test]
    fn a_mid_stream_error_ends_the_answer() {
        let (port, _rx) = stand_in(
            sse(&[
                "data: {\"choices\":[{\"delta\":{\"content\":\"Par\"}}]}\n\n",
                "data: {\"error\":{\"message\":\"out of memory\"}}\n\n",
            ]),
            Duration::from_millis(10),
        );
        let (out, got) = ask(port, "");
        assert_eq!(got, vec!["Par".to_string()]);
        assert_eq!(out, AskOutcome::error("server", Some("out of memory".into())));
    }

    /// `ask` with the time limits shrunk, so each one is seen to bite.
    fn ask_within(port: u16, lim: Limits) -> (AskOutcome, Duration) {
        let req = AskRequest {
            endpoint: format!("http://127.0.0.1:{port}"),
            model: "stub-model".into(),
            allow_remote: false,
            system: "s".into(),
            prompt: "p".into(),
        };
        let t = Instant::now();
        let out = tauri::async_runtime::block_on(async { run_ask_within(&req, &mut |_| {}, lim).await });
        (out, t.elapsed())
    }

    const SHORT: Limits = Limits {
        first_byte: Duration::from_millis(2000),
        idle: Duration::from_secs(60),
        total: Duration::from_secs(60),
        error_body: Duration::from_millis(1500),
    };

    #[test]
    fn the_first_word_has_one_deadline_from_the_start() {
        // Headers after 1.2 s, then silence. The first-byte deadline (2 s)
        // runs from the request, so the ask ends near 2 s: not 1.2 s + 2 s.
        let (port, _rx) = stand_in(
            vec![
                Vec::new(),
                b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n".to_vec(),
                Vec::new(),
            ],
            Duration::from_millis(1200),
        );
        // stand_in pauses AFTER each piece: the empty first piece is the 1.2 s
        // before the headers; the server then holds the socket 2.4 s more.
        let (out, took) = ask_within(port, SHORT);
        assert_eq!(out, AskOutcome::error("timeout", None));
        assert!(took >= Duration::from_millis(1900), "ended before the deadline: {took:?}");
        assert!(took < Duration::from_millis(2900), "the first chunk got a deadline of its own: {took:?}");
    }

    #[test]
    fn an_error_body_that_trickles_is_not_waited_on() {
        // A 503 that promises 64 bytes and sends one every 400 ms (25 s in
        // all): the status is shown once the error-body budget is spent.
        let mut pieces = vec![b"HTTP/1.1 503 Service Unavailable\r\ncontent-type: application/json\r\ncontent-length: 64\r\n\r\n".to_vec()];
        pieces.extend(std::iter::repeat_n(b" ".to_vec(), 63));
        let (port, _rx) = stand_in(pieces, Duration::from_millis(400));
        let (out, took) = ask_within(port, SHORT);
        assert_eq!(out, AskOutcome::error("http", Some("HTTP 503".into())));
        assert!(took < Duration::from_millis(3000), "waited on the trickle: {took:?}");
    }

    #[test]
    fn stop_all_aborts_every_ask_under_way() {
        let state = LocalModelState::default();
        tauri::async_runtime::block_on(async {
            let a = tokio::spawn(tokio::time::sleep(Duration::from_secs(60)));
            let b = tokio::spawn(tokio::time::sleep(Duration::from_secs(60)));
            {
                let mut r = state.running.lock().unwrap();
                r.insert(1, a.abort_handle());
                r.insert(2, b.abort_handle());
            }
            state.stop_all();
            let (ra, rb) = (a.await, b.await);
            assert!(ra.unwrap_err().is_cancelled());
            assert!(rb.unwrap_err().is_cancelled());
        });
    }

    #[test]
    fn the_test_button_lists_models_and_finds_the_one_named() {
        let body = r#"{"object":"list","data":[{"id":"llama3.1:8b"},{"id":"stub-model"}]}"#;
        let reply = format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        let (port, rx) = stand_in(vec![reply.into_bytes()], Duration::ZERO);
        let out = tauri::async_runtime::block_on(run_test(&format!("http://localhost:{port}/v1/"), false, "stub-model"));
        assert!(out.ok, "{out:?}");
        assert_eq!(out.models, vec!["llama3.1:8b".to_string(), "stub-model".to_string()]);
        assert_eq!(out.model_listed, Some(true));
        assert!(out.loopback);
        let seen = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(seen.head.starts_with("GET /v1/models HTTP/1.1"), "{}", seen.head);
        assert!(seen.body.is_empty());
    }

    #[test]
    fn the_test_button_refuses_a_remote_endpoint() {
        let out = tauri::async_runtime::block_on(run_test("http://192.0.2.1:11434", false, "m"));
        assert!(!out.ok);
        assert_eq!(out.code, Some("refused"));
        assert_eq!(out.detail.as_deref(), Some("not-loopback"));
    }
}
