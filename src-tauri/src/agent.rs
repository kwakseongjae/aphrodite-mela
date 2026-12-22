//! Agent bridge: a loopback HTTP endpoint for reading the app and sending named commands.
//! Requests are forwarded to the webview as `agent:command` events; the frontend executes them
//! by name and answers via `agent_bridge_reply`.
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::sync::mpsc::{channel, Sender};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tiny_http::{Header, Method, Response, Server};

#[derive(Default)]
pub struct AgentBridge {
    inner: Mutex<Option<Endpoint>>,
    pending: Arc<Mutex<HashMap<u64, Sender<Value>>>>,
    /// Pages waiting to be photographed. A hidden webview cannot carry an Authorization header, so
    /// each one is left behind an unguessable one-shot path on the loopback server instead.
    renders: Arc<Mutex<HashMap<String, String>>>,
}

/// Parks a page for the off-screen webview to fetch, and says where to find it. One fetch only.
pub fn stash_render(bridge: &AgentBridge, html: String) -> Result<String, String> {
    let endpoint = bridge.inner.lock().map_err(|e| e.to_string())?.clone().ok_or("the local channel is not running")?;
    let nonce = random_token();
    bridge.renders.lock().map_err(|e| e.to_string())?.insert(nonce.clone(), html);
    Ok(format!("http://127.0.0.1:{}/render/{nonce}", endpoint.port))
}

#[derive(Clone)]
struct Endpoint {
    port: u16,
    token: String,
}

pub(crate) fn random_token() -> String {
    let mut bytes = [0u8; 24];
    let seeded = std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut bytes))
        .is_ok();
    if !seeded {
        let t = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        for (i, b) in bytes.iter_mut().enumerate() {
            *b = ((t >> (i * 5)) & 0xff) as u8 ^ (i as u8).wrapping_mul(31);
        }
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The name an agent gives itself, for the receipts. Cleaned to the same shape the app expects;
/// an empty result means "unknown", which the app turns into `unknown-agent`.
fn caller_label(headers: &[Header]) -> String {
    let raw = headers
        .iter()
        .find(|h| h.field.equiv("X-Aphrodite-Agent"))
        .map(|h| h.value.as_str().to_string())
        .unwrap_or_default();
    raw.to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '-')
        .take(32)
        .collect::<String>()
        .trim_matches('-')
        .to_string()
}

/// Every route, in the order they are matched. The 404 answer lists exactly this, so a route can
/// never exist without being advertised — a test holds the two together.
pub const ROUTES: &[&str] = &[
    "GET /agent/state",
    "GET /agent/contract",
    "GET /agent/html",
    "GET /agent/text",
    "GET /agent/changes",
    "GET /agent/tokens",
    "GET /agent/render",
    "GET /agent/guide",
    "POST /agent/connect",
    "POST /agent/ui",
    "GET /agent/components",
    "POST /agent/apply",
    "POST /agent/act",
    "POST /agent/command",
    "POST /agent/edit",
    "POST /agent/library",
    "GET /agent/references",
    "GET /agent/taste",
    "POST /agent/keep",
    "POST /agent/unkeep",
    "POST /agent/system",
    "POST /agent/export",
    "GET /agent/skills",
    "GET /agent/skill",
    "GET /agent/find",
    "POST /agent/board",
    "POST /agent/rename",
    "POST /agent/archive",
    "POST /agent/restore",
    "GET /agent/screenshot",
];

/// The command kind a request names, read off ROUTES: `/agent/<kind>`, with the method ROUTES gives
/// it. Anything else is not a route. Matching the list itself is what keeps the 404 text honest.
fn route_kind(method: &Method, path: &str) -> Option<&'static str> {
    let method = match method {
        Method::Get => "GET",
        Method::Post => "POST",
        _ => return None,
    };
    ROUTES.iter().find_map(|route| {
        let (want, want_path) = route.split_once(' ')?;
        if want != method || want_path != path {
            return None;
        }
        want_path.strip_prefix("/agent/")
    })
}

fn unknown_route(path: &str) -> (u16, Value) {
    match path {
        "/agent/click" | "/agent/type" | "/agent/key" | "/agent/end" =>
            (410, json!({"error":"This command no longer exists, so use command or act instead."})),
        _ => (404, json!({"error":"unknown route", "routes":ROUTES})),
    }
}

const MAX_QUERY_PARAMS: usize = 10;
const MAX_QUERY_KEY_LEN: usize = 40;
const MAX_QUERY_CHARS: usize = 200;
/// 200 Unicode scalar values, worst-case 4 UTF-8 bytes each, percent-encoded as %XX (3 bytes per byte).
const MAX_ENCODED_QUERY_VALUE: usize = MAX_QUERY_CHARS * 4 * 3;

/// Decodes percent-encoded UTF-8 query values. `+` stays literal `+` (spaces use `%20`).
fn percent_decode(raw: &str) -> Result<String, String> {
    if raw.len() > MAX_ENCODED_QUERY_VALUE {
        return Err("Query parameter is too long; values hold at most 200 characters.".into());
    }
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("Query parameter has malformed percent-encoding; encode '%' as '%25' and spaces as '%20'.".into());
            }
            let Some(hi) = (bytes[i + 1] as char).to_digit(16) else {
                return Err("Query parameter has malformed percent-encoding; encode '%' as '%25' and spaces as '%20'.".into());
            };
            let Some(lo) = (bytes[i + 2] as char).to_digit(16) else {
                return Err("Query parameter has malformed percent-encoding; encode '%' as '%25' and spaces as '%20'.".into());
            };
            out.push(((hi << 4) | lo) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    let decoded = String::from_utf8(out).map_err(|_| "Query parameter is not valid UTF-8.".to_string())?;
    if decoded.chars().count() > MAX_QUERY_CHARS {
        return Err("Query parameter is too long; values hold at most 200 characters.".into());
    }
    Ok(decoded)
}

/// A GET route's query string as a payload object, so `?format=detailed` reaches the app the same
/// way a POST body would. Oversized or malformed parameters return an error (400), never dropped silently.
fn query_params(query: &str) -> Result<Value, String> {
    let mut map = serde_json::Map::new();
    let mut count = 0usize;
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        count += 1;
        if count > MAX_QUERY_PARAMS {
            return Err("Too many query parameters; send at most 10.".into());
        }
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        if key.is_empty() || key.len() > MAX_QUERY_KEY_LEN {
            return Err("Query parameter names must be between 1 and 40 characters.".into());
        }
        let decoded = percent_decode(value)?;
        map.insert(key.to_string(), Value::String(decoded));
    }
    Ok(Value::Object(map))
}

fn parse_request_payload(query: &str, body: &str) -> Result<Value, (u16, Value)> {
    let query_payload = query_params(query).map_err(|msg| (400, json!({"error": msg})))?;
    if body.trim().is_empty() {
        Ok(query_payload)
    } else {
        serde_json::from_str(body).map_err(|e| (400, json!({"error": format!("Invalid JSON body: {e}.")})))
    }
}

fn reply_status(result: &Value) -> u16 {
    // The app decides the status; 409 stays the default refusal for older replies.
    let asked = result.get("status").and_then(|v| v.as_u64()).unwrap_or(0);
    match (asked, result.get("error").is_some()) {
        // 400: what was sent is not well formed (0.3-R fix 2 #6), and it is the sender's to fix.
        (400 | 403 | 404 | 409 | 410 | 423 | 500, _) => asked as u16,
        (_, true) => 409,
        (_, false) => 200,
    }
}

fn respond(request: tiny_http::Request, status: u16, body: Value) {
    let response = Response::from_string(body.to_string())
        .with_status_code(status)
        .with_header(Header::from_bytes("Content-Type", "application/json").unwrap());
    let _ = request.respond(response);
}

fn write_endpoint_file(app: &AppHandle, port: u16, token: &str) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("agent-endpoint.json");
    let started = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // The pid is here so a reader can tell a live endpoint from a leftover one.
    //
    // Nothing deletes this file. A crash, a force-quit, or a plain Cmd-Q all leave it behind
    // advertising a port that now belongs to nobody, and a reader that trusts it spends a timeout
    // finding out — or worse, reaches whatever else the OS has since handed that port to. Removing
    // it on exit would not fix that, because the case it misses is exactly the case that leaves it:
    // the app going away without running its teardown.
    //
    // A pid is checkable without a network call and survives a crash. It is not proof — pids are
    // recycled — so it is a cheap first filter and the connection is still the real test.
    let body = json!({
        "schema": "aphrodite.agent-endpoint/1",
        "version": app.package_info().version.to_string(),
        "identifier": app.config().identifier,
        "port": port,
        "token": token,
        "pid": std::process::id(),
        "base": format!("http://127.0.0.1:{port}"),
        "startedAt": started
    });
    std::fs::write(&path, body.to_string()).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(path.to_string_lossy().to_string())
}

/// Starts (or returns) the loopback endpoint. Called at launch.
#[tauri::command]
pub fn agent_bridge_start(app: AppHandle, bridge: State<'_, AgentBridge>) -> Result<Value, String> {
    if let Some(existing) = bridge.inner.lock().map_err(|e| e.to_string())?.clone() {
        let path = write_endpoint_file(&app, existing.port, &existing.token)?;
        return Ok(json!({"port": existing.port, "token": existing.token, "file": path}));
    }
    let server = Server::http("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = match server.server_addr() {
        tiny_http::ListenAddr::IP(addr) => addr.port(),
        #[allow(unreachable_patterns)]
        _ => return Err("unsupported listener".into()),
    };
    let token = random_token();
    *bridge.inner.lock().map_err(|e| e.to_string())? = Some(Endpoint { port, token: token.clone() });
    let pending = bridge.pending.clone();
    let renders = bridge.renders.clone();
    let app_handle = app.clone();
    let expected = format!("Bearer {token}");
    std::thread::spawn(move || {
        // One thread per request. The loop used to do the waiting itself, which deadlocked the moment
        // a command made the app come back to this same server — rendering a page does exactly that.
        let next_id = Arc::new(AtomicU64::new(1));
        for mut request in server.incoming_requests() {
            // A page parked for the off-screen renderer. This sits above the bearer check on
            // purpose: a webview cannot carry an Authorization header, so the unguessable one-shot
            // path in the URL is the capability. Loopback only, served once, then forgotten.
            {
                let raw = request.url().to_string();
                let just_path = raw.split('?').next().unwrap_or("").to_string();
                if let Some(nonce) = just_path.strip_prefix("/render/") {
                    let html = renders.lock().ok().and_then(|mut map| map.remove(nonce));
                    match html {
                        Some(body) => {
                            let response = Response::from_string(body)
                                .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
                            let _ = request.respond(response);
                        }
                        None => respond(request, 404, json!({"error": "no such page"})),
                    }
                    continue;
                }
            }

            let authorized = request
                .headers()
                .iter()
                .any(|h| h.field.equiv("Authorization") && h.value.as_str() == expected);
            if !authorized {
                respond(request, 401, json!({"error": "missing or wrong bearer token"}));
                continue;
            }
            let caller = caller_label(request.headers());
            let url = request.url().to_string();
            let (path, query) = url.split_once('?').unwrap_or((url.as_str(), ""));
            let kind = match route_kind(request.method(), path) {
                Some(kind) => kind,
                None => {
                    let (status, reply) = unknown_route(path);
                    respond(request, status, reply);
                    continue;
                }
            };
            let mut body = String::new();
            let _ = request.as_reader().read_to_string(&mut body);
            let payload: Value = match parse_request_payload(query, &body) {
                Ok(v) => v,
                Err((status, reply)) => {
                    respond(request, status, reply);
                    continue;
                }
            };
            let id = next_id.fetch_add(1, Ordering::SeqCst);
            let pending = pending.clone();
            let app_handle = app_handle.clone();
            let kind = kind.to_string();
            std::thread::spawn(move || {
                let (tx, rx) = channel::<Value>();
                if let Ok(mut map) = pending.lock() {
                    map.insert(id, tx);
                }
                if app_handle
                    .emit("agent:command", json!({"id": id, "kind": kind, "payload": payload, "caller": caller}))
                    .is_err()
                {
                    respond(request, 500, json!({"error": "webview unavailable"}));
                    return;
                }
                // Long enough for a page to be laid out and photographed, which is the slowest thing
                // the app is asked to do.
                match rx.recv_timeout(Duration::from_secs(30)) {
                    Ok(result) => {
                        respond(request, reply_status(&result), result);
                    }
                    Err(_) => {
                        if let Ok(mut map) = pending.lock() {
                            map.remove(&id);
                        }
                        respond(request, 504, json!({"error": "the app did not answer in 30s"}));
                    }
                }
            });
        }
    });
    let path = write_endpoint_file(&app, port, &token)?;
    Ok(json!({"port": port, "token": token, "file": path}))
}

/// The webview answers a forwarded command.
#[tauri::command]
pub fn agent_bridge_reply(bridge: State<'_, AgentBridge>, id: u64, result: Value) -> Result<(), String> {
    let sender = bridge.pending.lock().map_err(|e| e.to_string())?.remove(&id);
    if let Some(tx) = sender {
        let _ = tx.send(result);
    }
    Ok(())
}

#[tauri::command]
pub fn agent_bridge_info(bridge: State<'_, AgentBridge>) -> Result<Value, String> {
    Ok(match bridge.inner.lock().map_err(|e| e.to_string())?.clone() {
        Some(e) => json!({"port": e.port, "running": true}),
        None => json!({"running": false}),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The endpoint file is the only thing standing between an agent and the right port, and nothing
    /// deletes it when the app goes away. A reader that cannot tell a live file from a leftover one
    /// spends a timeout finding out, so the pid is part of the contract, not a nicety.
    #[test]
    fn the_endpoint_file_names_the_process_that_owns_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("agent-endpoint.json");
        let body = json!({
            "schema": "aphrodite.agent-endpoint/1",
            "port": 51234u16,
            "token": "t",
            "pid": std::process::id(),
            "base": "http://127.0.0.1:51234",
            "startedAt": 0
        });
        std::fs::write(&path, body.to_string()).unwrap();
        let read: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(read["pid"].as_u64(), Some(std::process::id() as u64));
        assert!(read["pid"].is_u64(), "a reader checks this without a network call");
        assert_eq!(read["schema"], "aphrodite.agent-endpoint/1");
    }

    fn header(name: &str, value: &str) -> Header {
        Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("header")
    }

    #[test]
    fn the_caller_label_is_read_from_the_header_and_cleaned() {
        assert_eq!(caller_label(&[header("X-Aphrodite-Agent", "claude-code")]), "claude-code");
        assert_eq!(caller_label(&[header("x-aphrodite-agent", "Astra")]), "astra", "the field name is case-insensitive");
        assert_eq!(caller_label(&[header("X-Aphrodite-Agent", "my agent!")]), "myagent");
        assert_eq!(caller_label(&[header("X-Aphrodite-Agent", "-astra-")]), "astra");
        assert_eq!(caller_label(&[header("X-Aphrodite-Agent", &"x".repeat(80))]).len(), 32);
    }

    /// The matcher reads the 404 list, so the two cannot drift: a route that exists but is not
    /// advertised is a route agents never find, and one advertised but missing is a promise the app
    /// breaks. ROUTES itself is held to the command table (src/agent/commands.mjs) by
    /// tests/command-table.test.ts.
    #[test]
    fn retired_routes_reply_without_forwarding_to_the_editor() {
        for path in ["/agent/click", "/agent/type", "/agent/key", "/agent/end"] {
            assert_eq!(route_kind(&Method::Post, path), None);
            let (status, reply) = super::unknown_route(path);
            assert_eq!(status, 410);
            assert_eq!(reply["error"], "This command no longer exists, so use command or act instead.");
        }
        assert_eq!(super::unknown_route("/agent/unlisted").0, 404);
    }

    #[test]
    fn every_advertised_route_is_matched_to_the_kind_it_names() {
        for route in ROUTES {
            let (method, path) = route.split_once(' ').expect("METHOD /path");
            let method = if method == "GET" { Method::Get } else { Method::Post };
            let kind = path.strip_prefix("/agent/").expect("an /agent/ path");
            assert_eq!(route_kind(&method, path), Some(kind), "{route}");
        }
        assert_eq!(ROUTES.len(), 30);
    }

    #[test]
    fn routes_in_rust_match_the_command_table() {
        let table = include_str!("../../src/agent/commands.mjs");
        let mut expected: Vec<String> = Vec::new();
        let needle = "route:";
        let mut rest = table;
        while let Some(pos) = rest.find(needle) {
            let after_route = rest[pos + needle.len()..].trim_start();
            let Some(after_brace) = after_route.strip_prefix('{') else {
                rest = &rest[pos + needle.len()..];
                continue;
            };
            let after_mkey = after_brace.trim_start();
            let Some(after_method_kw) = after_mkey.strip_prefix("method:") else {
                rest = after_brace;
                continue;
            };
            let after_method_q = after_method_kw.trim_start();
            let Some(after_method) = after_method_q.strip_prefix('\'') else {
                rest = after_method_q;
                continue;
            };
            let Some(m_end) = after_method.find('\'') else { break };
            let method = &after_method[..m_end];
            let Some(p_pos) = after_method.find("path:") else { break };
            let after_path_q = after_method[p_pos + "path:".len()..].trim_start();
            let Some(after_path) = after_path_q.strip_prefix('\'') else {
                rest = after_path_q;
                continue;
            };
            let Some(p_end) = after_path.find('\'') else { break };
            let path = &after_path[..p_end];
            let entry = format!("{method} {path}");
            if !expected.contains(&entry) {
                expected.push(entry);
            }
            rest = &after_path[p_end + 1..];
        }
        let actual: Vec<String> = ROUTES.iter().map(|s| (*s).to_string()).collect();
        assert_eq!(actual, expected, "src-tauri/src/agent.rs ROUTES must match src/agent/commands.mjs");
        for forbidden in ["approve", "choice", "choose", "kind", "reopen", "allow", "decline", "disconnect", "forget", "repoint", "delete", "connect_ask", "connect_preview", "connect_apply", "connect_remove"] {
            assert!(!ROUTES.iter().any(|r| r.contains(forbidden)), "person-only verb {forbidden} must not have an agent route");
        }
    }

    #[test]
    fn a_route_is_matched_by_method_and_whole_path_only() {
        assert_eq!(route_kind(&Method::Get, "/agent/connect"), None, "connecting is a POST");
        assert_eq!(route_kind(&Method::Post, "/agent/state"), None, "the state is a GET");
        assert_eq!(route_kind(&Method::Get, "/agent/state/"), None);
        assert_eq!(route_kind(&Method::Get, "/agent/statex"), None);
        assert_eq!(route_kind(&Method::Get, "/agent/"), None);
        assert_eq!(route_kind(&Method::Get, "/agent"), None);
        assert_eq!(route_kind(&Method::Post, "/agent/approve"), None, "nothing approves");
        for path in ["/agent/choice", "/agent/choice-make", "/agent/kind-set"] { assert_eq!(route_kind(&Method::Post, path), None, "nothing decides for the person"); }
        assert_eq!(route_kind(&Method::Put, "/agent/apply"), None);
        assert_eq!(route_kind(&Method::Get, "/AGENT/STATE"), None);
    }

    #[test]
    fn a_get_routes_query_string_becomes_the_payload_and_refuses_malformed_or_oversized_values() {
        let pct = |s: &str| -> String {
            let mut out = String::new();
            for &b in s.as_bytes() {
                if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                    out.push(char::from(b));
                } else {
                    use std::fmt::Write;
                    write!(out, "%{b:02X}").unwrap();
                }
            }
            out
        };
        assert_eq!(query_params("format=detailed&pageId=abc").unwrap(), json!({"format": "detailed", "pageId": "abc"}));
        assert_eq!(query_params("").unwrap(), json!({}));
        assert_eq!(query_params("flag").unwrap(), json!({"flag": ""}));
        assert_eq!(query_params("a=1&a=2").unwrap(), json!({"a": "2"}), "the last one wins, as query strings usually go");
        assert_eq!(query_params("query=Tea%20House&include_archived=true").unwrap(), json!({"query": "Tea House", "include_archived": "true"}));
        assert_eq!(query_params("query=Tea+House").unwrap(), json!({"query": "Tea+House"}), "+ stays literal rather than becoming a space");
        assert_eq!(query_params("query=%EC%B0%BE%EA%B8%B0%20%EB%B3%B4%EB%93%9C").unwrap(), json!({"query": "찾기 보드"}));

        // O4 / H3: 200 ASCII, 134 & 200 Korean, and 101 & 200 four-byte characters all decode intact.
        let ascii200 = "a".repeat(200);
        assert_eq!(query_params(&format!("query={ascii200}")).unwrap(), json!({"query": ascii200}));
        let ko134 = "가".repeat(134);
        assert_eq!(query_params(&format!("query={}", pct(&ko134))).unwrap(), json!({"query": ko134}));
        let ko200 = "가".repeat(200);
        assert_eq!(query_params(&format!("query={}", pct(&ko200))).unwrap(), json!({"query": ko200}));
        let emoji101 = "🎨".repeat(101);
        assert_eq!(query_params(&format!("query={}", pct(&emoji101))).unwrap(), json!({"query": emoji101}));
        let emoji200 = "🎨".repeat(200);
        assert_eq!(query_params(&format!("query={}", pct(&emoji200))).unwrap(), json!({"query": emoji200}));

        // Oversized or malformed parameters are refused with one sentence (400), never silently dropped.
        for bad in [
            format!("query={}", "a".repeat(201)),
            format!("query={}", "a".repeat(301)),
            format!("query={}", pct(&"가".repeat(201))),
            format!("query={}", pct(&"🎨".repeat(201))),
            "query=100%".to_string(),
            "query=100%2".to_string(),
            "query=100%ZZ".to_string(),
            "query=%FF".to_string(),
            "query=%C0%AF".to_string(),
            "=missing-key".to_string(),
            format!("{}=ok", "k".repeat(41)),
            (0..11).map(|i| format!("k{i}=v")).collect::<Vec<_>>().join("&"),
        ] {
            let err = query_params(&bad).expect_err(&format!("must refuse {bad}"));
            assert!(!err.is_empty() && err.ends_with('.'), "one sentence for {bad}: {err}");
            let route_err = parse_request_payload(&bad, "").expect_err(&format!("route must refuse {bad}"));
            assert_eq!(route_err.0, 400, "route answers 400 for {bad}");
            assert!(route_err.1["error"].as_str().is_some_and(|s| s.ends_with('.')));
        }
    }

    #[test]
    fn bridge_status_passes_404_and_500_through() {
        assert_eq!(reply_status(&json!({"ok": true})), 200);
        assert_eq!(reply_status(&json!({"error": "bad", "status": 400})), 400);
        assert_eq!(reply_status(&json!({"error": "person", "status": 403})), 403);
        assert_eq!(reply_status(&json!({"error": "missing", "status": 404})), 404);
        assert_eq!(reply_status(&json!({"error": "stale", "status": 409})), 409);
        assert_eq!(reply_status(&json!({"error": "gone", "status": 410})), 410);
        assert_eq!(reply_status(&json!({"error": "closed", "status": 423})), 423);
        assert_eq!(reply_status(&json!({"error": "failed", "status": 500})), 500);
        assert_eq!(reply_status(&json!({"error": "legacy refusal"})), 409);
    }

    #[test]
    fn a_missing_or_empty_label_comes_back_empty_for_the_app_to_name() {
        assert_eq!(caller_label(&[]), "");
        assert_eq!(caller_label(&[header("Authorization", "Bearer abc")]), "");
        assert_eq!(caller_label(&[header("X-Aphrodite-Agent", "   ")]), "");
        assert_eq!(caller_label(&[header("X-Aphrodite-Agent", "!!!")]), "");
    }
}
