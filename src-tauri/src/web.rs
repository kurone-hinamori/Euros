//! 外出先のブラウザーから Euros を使うための Web サーバー(Notos の Web 版と同じ作り)。
//!
//! 画面のファイルを配り、ライブラリの読み書きと、ComfyUI・Ollama の一部への問い合わせを中継する。
//! 画像の生成は PC の画面(WebView)が行い、ここではブラウザーと PC の画面との間でメッセージを受け渡す
//! (ブラウザーを閉じても、生成は PC で続く)。
//! 待ち受けるのはこの PC の中(127.0.0.1)だけ。外からは Tailscale Serve を通して使う。

use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use axum::{
    body::{Body, Bytes},
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        DefaultBodyLimit, Path, Query, Request, State,
    },
    http::{header, HeaderMap, Method, StatusCode, Uri},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{any, get, post},
    Router,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, oneshot};

type Clients = Arc<Mutex<HashMap<u64, mpsc::Sender<String>>>>;
type Running = Option<(u16, oneshot::Sender<()>, tauri::async_runtime::JoinHandle<()>)>;

#[derive(Default)]
pub struct WebState {
    clients: Clients,
    next: AtomicU64,
    /// 動いているサーバー(ポートと、止めるための合図)
    running: tokio::sync::Mutex<Running>,
}

#[derive(Clone)]
struct Shared {
    app: AppHandle,
    http: reqwest::Client,
    /// 止めた後に、残っている接続から使われないようにする
    on: Arc<AtomicBool>,
}

/// 溜まったメッセージがこれを超えたら、つながっていないとみなして切る(つなぎ直すと、続きから送り直す)
const QUEUE: usize = 512;
/// 画像を含むので大きめにする
const MAX_BODY: usize = 64 * 1024 * 1024;

fn lock(clients: &Clients) -> std::sync::MutexGuard<'_, HashMap<u64, mpsc::Sender<String>>> {
    clients.lock().unwrap_or_else(|e| e.into_inner())
}

#[tauri::command]
pub async fn web_start(app: AppHandle, port: u16) -> Result<(), String> {
    let state = app.state::<WebState>();
    let mut running = state.running.lock().await;
    if running.as_ref().is_some_and(|(p, _, _)| *p == port) {
        return Ok(());
    }
    stop(&mut running).await;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|e| format!("ポート {port} を使えません({e})"))?;
    let shared = Shared {
        app: app.clone(),
        http: reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| e.to_string())?,
        on: Arc::new(AtomicBool::new(true)),
    };
    let on = shared.on.clone();
    let router = Router::new()
        .route("/api/ws", get(socket))
        .route("/api/info", get(info))
        .route("/api/invoke/{cmd}", post(invoke))
        .route("/api/file", get(read_file).put(write_file))
        .route("/api/proxy", any(proxy))
        .fallback(asset)
        .layer(DefaultBodyLimit::max(MAX_BODY))
        .layer(middleware::from_fn_with_state(shared.clone(), guard))
        .with_state(shared);
    let (tx, rx) = oneshot::channel::<()>();
    let clients = state.clients.clone();
    let task = tauri::async_runtime::spawn(async move {
        tokio::select! {
            _ = axum::serve(listener, router) => {}
            _ = rx => {}
        }
        on.store(false, Ordering::SeqCst);
        // 送り口を捨てると、つながっているブラウザーも切れる
        lock(&clients).clear();
    });
    *running = Some((port, tx, task));
    Ok(())
}

async fn stop(running: &mut Running) {
    if let Some((_, tx, task)) = running.take() {
        let _ = tx.send(());
        let _ = task.await;
    }
}

#[tauri::command]
pub async fn web_stop(app: AppHandle) {
    stop(&mut *app.state::<WebState>().running.lock().await).await;
}

/// ブラウザーへ送る。client を省くと、つながっているすべてに送る
#[tauri::command]
pub fn web_send(app: AppHandle, client: Option<u64>, text: String) {
    let state = app.state::<WebState>();
    lock(&state.clients).retain(|id, tx| {
        if client.is_some_and(|c| c != *id) {
            return true;
        }
        tx.try_send(text.clone()).is_ok()
    });
}

fn host_name(value: &str) -> &str {
    // [::1]:8721 のような形にも対応する
    if value.starts_with('[') {
        return value.split(']').next().unwrap_or("").trim_start_matches('[');
    }
    value.split(':').next().unwrap_or("")
}

/// 自分の端末からの正しいアクセスだけを通す(Notos と同じ)。
/// - ほかのサイトが、ブラウザーを経由してこの PC の Euros を操作することを防ぐ(Host と Origin を確かめる)
/// - Tailscale を通るときは、設定したアカウントだけにする(PC をほかの人と共有していても、その人は使えない。
///   Funnel で公開された場合は、アカウントの情報が付かない)
fn allowed(headers: &HeaderMap, user: &str) -> Result<(), String> {
    let text = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    let host = text("host").ok_or("接続先の名前がありません")?;
    let name = host_name(host).to_ascii_lowercase();
    let local = matches!(name.as_str(), "127.0.0.1" | "localhost" | "::1");
    if !local && !name.ends_with(".ts.net") {
        return Err("この名前では接続できません".into());
    }
    let tailscale = !local || headers.keys().any(|k| k.as_str().starts_with("tailscale-")) || headers.contains_key("x-forwarded-for");
    if tailscale {
        let login = text("tailscale-user-login").unwrap_or("").trim();
        if headers.contains_key("tailscale-funnel-request") || login.is_empty() {
            return Err("Tailscale にログインした端末からだけ使えます".into());
        }
        if !login.eq_ignore_ascii_case(user.trim()) {
            return Err(format!("このアカウント({login})は使えません。PC の Euros の「設定」→「外出先から使う(Web版)」で、使う Tailscale のアカウントを確認してください"));
        }
    }
    if let Some(origin) = text("origin") {
        if origin.split("://").nth(1) != Some(host) {
            return Err("ほかのサイトからは使えません".into());
        }
    }
    Ok(())
}

async fn guard(State(s): State<Shared>, req: Request, next: Next) -> Response {
    if !s.on.load(Ordering::SeqCst) {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    // 設定を読めないときは、外からの接続をすべて断る
    let settings = crate::read_settings(&s.app).unwrap_or_default();
    match allowed(req.headers(), settings["webUser"].as_str().unwrap_or("")) {
        Ok(()) => {
            let mut res = next.run(req).await;
            let h = res.headers_mut();
            h.insert("x-frame-options", header::HeaderValue::from_static("DENY"));
            h.insert("referrer-policy", header::HeaderValue::from_static("no-referrer"));
            h.insert("x-content-type-options", header::HeaderValue::from_static("nosniff"));
            res
        }
        Err(why) => (StatusCode::FORBIDDEN, why).into_response(),
    }
}

fn json_response(v: Value) -> Response {
    ([(header::CONTENT_TYPE, "application/json"), (header::CACHE_CONTROL, "no-store")], v.to_string()).into_response()
}

async fn info(State(s): State<Shared>) -> Response {
    json_response(json!({ "version": s.app.package_info().version.to_string() }))
}

/// ライブラリと設定の読み書き(PC の画面と同じ処理を呼ぶ)
async fn invoke(State(s): State<Shared>, Path(cmd): Path<String>, body: Bytes) -> Response {
    let args: Value = if body.is_empty() { json!({}) } else {
        match serde_json::from_slice(&body) {
            Ok(v) => v,
            Err(e) => return (StatusCode::BAD_REQUEST, e.to_string()).into_response(),
        }
    };
    let app = s.app.clone();
    let settings = cmd == "save_settings";
    match tauri::async_runtime::spawn_blocking(move || crate::web_invoke(&app, &cmd, args)).await {
        Ok(Ok(v)) => {
            // PC の画面にも、設定が変わったことを知らせる
            if settings {
                let _ = s.app.emit_to("main", "web-settings", ());
            }
            json_response(v)
        }
        Ok(Err(e)) => (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    }
}

#[derive(Deserialize)]
struct FileQuery {
    kind: String,
    id: String,
    file: String,
}

const MIME: [(&str, &str); 4] = [("png", "image/png"), ("jpg", "image/jpeg"), ("jpeg", "image/jpeg"), ("webp", "image/webp")];

async fn read_file(State(s): State<Shared>, Query(q): Query<FileQuery>) -> Response {
    let ext = q.file.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let mime = MIME.iter().find(|(e, _)| *e == ext).map(|(_, m)| *m).unwrap_or("application/octet-stream");
    match crate::read_library_file(&s.app, &q.kind, &q.id, &q.file) {
        // 画像は上書きしないで新しい名前で足すが、見本の画像などは同じ名前で替えることがあるので、毎回確かめる
        Ok(bytes) => ([(header::CONTENT_TYPE, mime), (header::CACHE_CONTROL, "no-cache")], bytes).into_response(),
        Err(e) => (StatusCode::NOT_FOUND, e).into_response(),
    }
}

async fn write_file(State(s): State<Shared>, Query(q): Query<FileQuery>, body: Bytes) -> Response {
    match crate::write_library_file(&s.app, &q.kind, &q.id, &q.file, &body) {
        Ok(()) => json_response(Value::Null),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
    }
}

/// 画面のファイル(アプリに埋め込んだもの)
async fn asset(State(s): State<Shared>, method: Method, uri: Uri) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let path = if uri.path() == "/" { "/index.html" } else { uri.path() };
    match s.app.asset_resolver().get(path.to_string()) {
        Some(a) => {
            let cache = if path.starts_with("/assets/") { "private, max-age=31536000, immutable" } else { "no-cache" };
            ([(header::CONTENT_TYPE, a.mime_type), (header::CACHE_CONTROL, cache.to_string())], a.bytes).into_response()
        }
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// ブラウザーから使える、ComfyUI と Ollama の機能。
/// 接続の確認・モデルの一覧・日本語から英語への書き直しだけ(画像の生成は PC の画面が行う)
fn proxy_allowed(service: Service, method: &Method, url: &reqwest::Url) -> bool {
    if url.query().is_some() || url.path().contains("..") {
        return false;
    }
    match service {
        Service::Ollama => (method == Method::GET && url.path() == "/api/tags") || (method == Method::POST && url.path() == "/api/chat"),
        Service::Comfy => {
            method == Method::GET
                && (url.path() == "/api/system_stats"
                    || url.path().strip_prefix("/api/object_info/").is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')))
        }
    }
}

#[derive(Clone, Copy)]
enum Service {
    Ollama,
    Comfy,
}

/// 頼まれた URL が、PC の設定にある ComfyUI か Ollama のものなら返す(ブラウザーからは、つなぎ先を変えられない)
fn proxy_target(app: &AppHandle, headers: &HeaderMap, method: &Method) -> Result<reqwest::Url, String> {
    let raw = headers.get("x-euros-url").and_then(|v| v.to_str().ok()).ok_or("missing url")?;
    let url = reqwest::Url::parse(raw).map_err(|e| e.to_string())?;
    let settings = crate::read_settings(app)?;
    let configured = |key: &str, fallback: &str| reqwest::Url::parse(settings[key].as_str().unwrap_or(fallback)).ok();
    let service = if configured("ollamaUrl", "http://127.0.0.1:11434").is_some_and(|u| u.origin() == url.origin()) {
        Service::Ollama
    } else if configured("comfyUrl", "http://127.0.0.1:8188").is_some_and(|u| u.origin() == url.origin()) {
        Service::Comfy
    } else {
        return Err("設定していない接続先です".into());
    };
    if !proxy_allowed(service, method, &url) {
        return Err("使えない機能です".into());
    }
    Ok(url)
}

async fn proxy(State(s): State<Shared>, method: Method, headers: HeaderMap, body: Bytes) -> Response {
    let url = match proxy_target(&s.app, &headers, &method) {
        Ok(u) => u,
        Err(e) => return (StatusCode::FORBIDDEN, e).into_response(),
    };
    let origin = url.origin().ascii_serialization();
    let mut req = s.http.request(method, url).header("origin", origin).body(body);
    if let Some(t) = headers.get(header::CONTENT_TYPE) {
        req = req.header(header::CONTENT_TYPE, t);
    }
    match req.send().await {
        Ok(r) => {
            let mut out = Response::builder().status(r.status()).header(header::CACHE_CONTROL, "no-store");
            if let Some(t) = r.headers().get(header::CONTENT_TYPE) {
                out = out.header(header::CONTENT_TYPE, t);
            }
            // 届いた分から順に流す。ブラウザーが切れると、Ollama への依頼も取り消される
            out.body(Body::from_stream(r.bytes_stream())).unwrap_or_else(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response())
        }
        Err(e) => (StatusCode::BAD_GATEWAY, e.to_string()).into_response(),
    }
}

async fn socket(State(s): State<Shared>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(MAX_BODY).max_frame_size(MAX_BODY).on_upgrade(move |socket| serve_socket(s.app, socket))
}

async fn serve_socket(app: AppHandle, socket: WebSocket) {
    let state = app.state::<WebState>();
    let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
    let (tx, mut rx) = mpsc::channel::<String>(QUEUE);
    lock(&state.clients).insert(id, tx);
    let (mut sink, mut stream) = socket.split();
    let mut ping = tokio::time::interval(Duration::from_secs(20));
    let mut heard = Instant::now();
    loop {
        tokio::select! {
            out = rx.recv() => {
                let Some(text) = out else { break };
                // 電波が切れた端末に送り続けて止まらないようにする
                match tokio::time::timeout(Duration::from_secs(150), sink.send(Message::Text(text.into()))).await {
                    Ok(Ok(())) => {}
                    _ => break,
                }
            }
            msg = stream.next() => {
                let Some(Ok(msg)) = msg else { break };
                heard = Instant::now();
                match msg {
                    Message::Text(text) => {
                        let _ = app.emit_to("main", "web-message", json!({ "client": id, "text": text.as_str() }));
                    }
                    Message::Close(_) => break,
                    _ => {}
                }
            }
            _ = ping.tick() => {
                if heard.elapsed() > Duration::from_secs(240) { break }
                match tokio::time::timeout(Duration::from_secs(60), sink.send(Message::Ping(Bytes::new()))).await {
                    Ok(Ok(())) => {}
                    _ => break,
                }
            }
        }
    }
    lock(&state.clients).remove(&id);
    let _ = app.emit_to("main", "web-closed", json!({ "client": id }));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(list: &[(&'static str, &str)]) -> bool {
        check_as(list, "Me@example.com")
    }

    fn check_as(list: &[(&'static str, &str)], user: &str) -> bool {
        let mut h = HeaderMap::new();
        for (k, v) in list {
            h.insert(*k, v.parse().unwrap());
        }
        allowed(&h, user).is_ok()
    }

    #[test]
    fn proxy_only_for_lists_and_chat() {
        let ok = |s: Service, m: Method, p: &str| proxy_allowed(s, &m, &reqwest::Url::parse(&format!("http://127.0.0.1:1{p}")).unwrap());
        assert!(ok(Service::Ollama, Method::GET, "/api/tags"));
        assert!(ok(Service::Ollama, Method::POST, "/api/chat"));
        assert!(!ok(Service::Ollama, Method::DELETE, "/api/delete"));
        assert!(!ok(Service::Ollama, Method::POST, "/api/pull"));
        assert!(ok(Service::Comfy, Method::GET, "/api/system_stats"));
        assert!(ok(Service::Comfy, Method::GET, "/api/object_info/UNETLoader"));
        assert!(!ok(Service::Comfy, Method::GET, "/api/object_info/"));
        assert!(!ok(Service::Comfy, Method::POST, "/api/prompt"));
        assert!(!ok(Service::Comfy, Method::POST, "/api/free"));
        assert!(!ok(Service::Comfy, Method::GET, "/api/view?filename=a.png"));
        assert!(!ok(Service::Ollama, Method::GET, "/api/tags?x=1"));
    }

    #[test]
    fn only_own_devices() {
        assert!(check(&[("host", "127.0.0.1:8721")]));
        assert!(check(&[("host", "localhost:8721"), ("origin", "http://localhost:8721")]));
        // ほかのサイトからの操作、名前を偽った接続
        assert!(!check(&[("host", "127.0.0.1:8721"), ("origin", "https://evil.example")]));
        assert!(!check(&[("host", "evil.example:8721")]));
        assert!(!check(&[("host", "127.0.0.1.evil.example")]));
        assert!(!check(&[("host", "evilts.net")]));
        assert!(!check(&[]));
        // Tailscale は、ログインした利用者だけ
        let ts = ("host", "pc.tail1234.ts.net:8443");
        assert!(check(&[ts, ("tailscale-user-login", "me@example.com"), ("origin", "https://pc.tail1234.ts.net:8443")]));
        assert!(!check(&[ts]));
        // 共有などでつながるほかの人と、アカウントを設定していないときは断る
        assert!(!check(&[ts, ("tailscale-user-login", "other@example.com")]));
        assert!(!check_as(&[ts, ("tailscale-user-login", "me@example.com")], ""));
        assert!(check_as(&[("host", "localhost:8721")], ""));
        assert!(!check(&[ts, ("tailscale-user-login", "me@example.com"), ("tailscale-funnel-request", "?1")]));
        assert!(!check(&[("host", "127.0.0.1:8721"), ("x-forwarded-for", "203.0.113.5")]));
    }
}
