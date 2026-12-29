use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::net::{TcpListener, UdpSocket};
use tokio::sync::{oneshot, Mutex};
use tower_http::cors::{Any, CorsLayer};

pub const DISCOVERY_PORT: u16 = 4181;
const DISCOVERY_MAGIC: &str = "CLEARVIEW_HOST_DISCOVER_V1";
const HOST_LOCK_FILENAME: &str = "host.lock";
const HOST_IDENTITY_FILENAME: &str = "host_identity.json";

#[derive(Clone, Serialize, Deserialize)]
pub struct HostIdentity {
    pub host_id: String,
    pub host_name: String,
    pub created_at: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct DiscoveredHost {
    pub host_id: String,
    pub host_name: String,
    pub host_ip: String,
    pub port: u16,
    pub base_url: String,
    pub version: String,
    pub lock_active: bool,
}

#[derive(Clone, Serialize)]
pub struct HostGuardStatus {
    pub is_hosting: bool,
    pub host_id: String,
    pub host_name: String,
    pub host_ip: String,
    pub port: u16,
    pub lock_file_present: bool,
    pub db_journal_mode: String,
    pub single_writer_enforced: bool,
}

#[derive(Serialize)]
pub struct LanHealthResponse {
    pub status: String,
    pub app: String,
    pub version: String,
    pub host_id: String,
    pub host_name: String,
    pub host_ip: String,
    pub port: u16,
    pub db_mode: String,
    pub lock_active: bool,
}

#[derive(Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub pin: String,
}

#[derive(Serialize)]
pub struct StaffSession {
    pub user_id: String,
    pub username: String,
    pub full_name: String,
    pub role: String,
    pub token: String,
    pub host_id: String,
}

#[derive(Clone)]
pub struct LanState {
    pub db_path: PathBuf,
    pub app_dir: PathBuf,
    pub pairing_code: String,
    pub identity: HostIdentity,
    pub host_ip: String,
    pub port: u16,
}

pub struct ActiveHostHandle {
    pub state: LanState,
    pub shutdown_tx: Option<oneshot::Sender<()>>,
    pub discovery_shutdown_tx: Option<oneshot::Sender<()>>,
}

#[derive(Default)]
pub struct HostController {
    pub active: Mutex<Option<ActiveHostHandle>>,
}

fn detect_machine_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Clinic-Host-PC".to_string())
}

pub fn detect_lan_ip() -> String {
    local_ip_address::local_ip()
        .map(|ip| ip.to_string())
        .unwrap_or_else(|_| "127.0.0.1".to_string())
}

/// Loads or creates a persistent unique Host ID for this PC inside app data.
/// Used to distinguish this machine from any other PC on the clinic LAN.
pub fn load_or_create_host_identity(app_dir: &FsPath) -> Result<HostIdentity, String> {
    fs::create_dir_all(app_dir)
        .map_err(|e| format!("Failed to create app data directory: {}", e))?;
    let id_path = app_dir.join(HOST_IDENTITY_FILENAME);
    if id_path.exists() {
        let raw = fs::read_to_string(&id_path)
            .map_err(|e| format!("Failed to read host identity: {}", e))?;
        if let Ok(parsed) = serde_json::from_str::<HostIdentity>(&raw) {
            return Ok(parsed);
        }
    }

    let mut hasher = Sha256::new();
    hasher.update(format!(
        "{}:{}:{}",
        detect_machine_name(),
        detect_lan_ip(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    let digest = hex::encode(hasher.finalize());
    let identity = HostIdentity {
        host_id: format!("HOST-{}", &digest[..10].to_uppercase()),
        host_name: detect_machine_name(),
        created_at: chrono::Utc::now().to_rfc3339(),
    };

    let json = serde_json::to_string_pretty(&identity)
        .map_err(|e| format!("Failed to serialize host identity: {}", e))?;
    fs::write(&id_path, json).map_err(|e| format!("Failed to save host identity: {}", e))?;
    Ok(identity)
}

/// Acquires an exclusive local lock file (`host.lock`) so two app instances on the
/// same PC can never simultaneously own and write to `clinic.db`.
fn acquire_local_host_lock(app_dir: &FsPath, identity: &HostIdentity, port: u16) -> Result<(), String> {
    fs::create_dir_all(app_dir)
        .map_err(|e| format!("Failed to create app data directory: {}", e))?;
    let lock_path = app_dir.join(HOST_LOCK_FILENAME);
    let pid = std::process::id();

    let payload = serde_json::json!({
        "pid": pid,
        "host_id": identity.host_id,
        "host_name": identity.host_name,
        "port": port,
        "acquired_at": chrono::Utc::now().to_rfc3339(),
    })
    .to_string();

    match OpenOptions::new().write(true).create_new(true).open(&lock_path) {
        Ok(mut f) => {
            f.write_all(payload.as_bytes())
                .map_err(|e| format!("Failed to write host lock: {}", e))?;
            Ok(())
        }
        Err(_) => {
            // Check if the lock already belongs to this exact process (safe re-entry).
            if let Ok(existing) = fs::read_to_string(&lock_path) {
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(&existing) {
                    let lock_pid = json.get("pid").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                    if lock_pid == pid {
                        return Ok(());
                    }
                    return Err(format!(
                        "Another ClearView Eye Clinic instance (PID {}) already holds the local database lock on this PC. Close the other window before hosting.",
                        lock_pid
                    ));
                }
            }
            Err("A local host.lock file already exists on this PC. Confirm no other ClearView instance is running before releasing the lock.".to_string())
        }
    }
}

pub fn release_local_host_lock(app_dir: &FsPath) {
    let lock_path = app_dir.join(HOST_LOCK_FILENAME);
    if lock_path.exists() {
        let _ = fs::remove_file(lock_path);
    }
}

/// Applies strict SQLite durability & single-writer pragmas on the Host PC's clinic.db.
pub fn enforce_sqlite_single_writer_pragmas(db_path: &FsPath) -> Result<String, String> {
    if !db_path.exists() {
        return Ok("PENDING_INIT".to_string());
    }
    let conn = Connection::open(db_path)
        .map_err(|e| format!("Failed to open clinic.db for safety check: {}", e))?;
    let journal_mode: String = conn
        .query_row("PRAGMA journal_mode = WAL;", [], |r| r.get(0))
        .map_err(|e| format!("Failed to enable WAL mode: {}", e))?;
    conn.execute_batch(
        "PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;",
    )
    .map_err(|e| format!("Failed to enforce SQLite durability pragmas: {}", e))?;
    Ok(journal_mode.to_uppercase())
}

/// Broadcasts a UDP probe on the clinic LAN (port 4181) to detect any active Host PC.
/// Used both by Client PCs to auto-find the Host and by the Single-Host Guard to
/// refuse starting a second Host server on the same network.
pub async fn discover_lan_hosts(timeout_ms: u64) -> Vec<DiscoveredHost> {
    let socket = match UdpSocket::bind(SocketAddr::from(([0, 0, 0, 0], 0))).await {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };
    let _ = socket.set_broadcast(true);

    let broadcast_addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), DISCOVERY_PORT);
    let _ = socket.send_to(DISCOVERY_MAGIC.as_bytes(), broadcast_addr).await;

    let mut hosts: Vec<DiscoveredHost> = Vec::new();
    let mut buf = [0u8; 2048];
    let deadline = tokio::time::Instant::now() + Duration::from_millis(timeout_ms);

    loop {
        let now = tokio::time::Instant::now();
        if now >= deadline {
            break;
        }
        let remaining = deadline - now;
        match tokio::time::timeout(remaining, socket.recv_from(&mut buf)).await {
            Ok(Ok((len, _addr))) => {
                if let Ok(parsed) = serde_json::from_slice::<DiscoveredHost>(&buf[..len]) {
                    if !hosts.iter().any(|h| h.host_id == parsed.host_id) {
                        hosts.push(parsed);
                    }
                }
            }
            _ => break,
        }
    }

    hosts
}

fn hash_pin(pin: &str, salt: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(format!("{}:{}", salt, pin));
    hex::encode(hasher.finalize())
}

fn authorized_with_pairing(headers: &HeaderMap, expected: &str) -> bool {
    headers
        .get("x-facility-key")
        .and_then(|v| v.to_str().ok())
        .map(|v| v == expected)
        .unwrap_or(false)
}

async fn health_handler(State(state): State<LanState>) -> Json<LanHealthResponse> {
    Json(LanHealthResponse {
        status: "ok".to_string(),
        app: "ClearView Eye Clinic Host".to_string(),
        version: "1.0.0".to_string(),
        host_id: state.identity.host_id,
        host_name: state.identity.host_name,
        host_ip: state.host_ip,
        port: state.port,
        db_mode: "single_owner_wal".to_string(),
        lock_active: true,
    })
}

async fn login_handler(
    State(state): State<LanState>,
    headers: HeaderMap,
    Json(req): Json<LoginRequest>,
) -> Result<Json<StaffSession>, StatusCode> {
    if !authorized_with_pairing(&headers, &state.pairing_code) {
        return Err(StatusCode::UNAUTHORIZED);
    }

    let conn = Connection::open(&state.db_path).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let _ = conn.busy_timeout(Duration::from_secs(5));
    let mut stmt = conn
        .prepare("SELECT id, username, full_name, role, pin_hash, salt FROM users WHERE lower(username) = lower(?1) AND active = 1")
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    let row = stmt
        .query_row(params![req.username], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
            ))
        })
        .map_err(|_| StatusCode::UNAUTHORIZED)?;

    let computed = hash_pin(&req.pin, &row.5);
    if computed != row.4 {
        return Err(StatusCode::UNAUTHORIZED);
    }

    let token = hash_pin(
        &format!("{}:{}:{}", row.0, state.identity.host_id, chrono::Utc::now().timestamp()),
        &state.pairing_code,
    );
    let _ = conn.execute(
        "UPDATE users SET last_login_at = datetime('now') WHERE id = ?1",
        params![row.0],
    );

    Ok(Json(StaffSession {
        user_id: row.0,
        username: row.1,
        full_name: row.2,
        role: row.3,
        token,
        host_id: state.identity.host_id,
    }))
}

async fn list_table_handler(
    State(state): State<LanState>,
    headers: HeaderMap,
    Path(table): Path<String>,
) -> Result<Json<Vec<serde_json::Value>>, StatusCode> {
    if !authorized_with_pairing(&headers, &state.pairing_code) {
        return Err(StatusCode::UNAUTHORIZED);
    }

    // Strict allow-list prevents SQL identifier injection.
    let allowed = match table.as_str() {
        "patients"
        | "queue_entries"
        | "visits"
        | "prescriptions"
        | "services"
        | "inventory_items"
        | "invoices" => table.as_str(),
        _ => return Err(StatusCode::BAD_REQUEST),
    };

    let conn = Connection::open(&state.db_path).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let _ = conn.busy_timeout(Duration::from_secs(5));
    let sql = format!("SELECT * FROM {}", allowed);
    let mut stmt = conn.prepare(&sql).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let col_names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();

    let rows = stmt
        .query_map([], |row| {
            let mut obj = serde_json::Map::new();
            for (idx, name) in col_names.iter().enumerate() {
                let val = match row.get_ref(idx)? {
                    rusqlite::types::ValueRef::Null => serde_json::Value::Null,
                    rusqlite::types::ValueRef::Integer(i) => serde_json::json!(i),
                    rusqlite::types::ValueRef::Real(f) => serde_json::json!(f),
                    rusqlite::types::ValueRef::Text(t) => {
                        serde_json::json!(String::from_utf8_lossy(t).to_string())
                    }
                    rusqlite::types::ValueRef::Blob(_) => serde_json::Value::Null,
                };
                obj.insert(name.clone(), val);
            }
            Ok(serde_json::Value::Object(obj))
        })
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .filter_map(Result::ok)
        .collect();

    Ok(Json(rows))
}

/// Strictly starts the embedded Host PC LAN server only after verifying:
/// 1. No OTHER PC on the clinic LAN is already acting as Host (UDP probe on port 4181).
/// 2. No other process on this PC holds `host.lock`.
/// 3. The chosen HTTP port is unbound and exclusive.
/// 4. SQLite `clinic.db` is configured with `WAL` + `synchronous=FULL` + `busy_timeout=5000`.
pub async fn start_guarded_lan_server(
    controller: &HostController,
    app_dir: PathBuf,
    db_path: PathBuf,
    port: u16,
    pairing_code: String,
) -> Result<HostGuardStatus, String> {
    let identity = load_or_create_host_identity(&app_dir)?;
    let host_ip = detect_lan_ip();

    // If this exact process is already hosting, return current healthy status.
    {
        let active = controller.active.lock().await;
        if let Some(handle) = active.as_ref() {
            return Ok(HostGuardStatus {
                is_hosting: true,
                host_id: handle.state.identity.host_id.clone(),
                host_name: handle.state.identity.host_name.clone(),
                host_ip: handle.state.host_ip.clone(),
                port: handle.state.port,
                lock_file_present: app_dir.join(HOST_LOCK_FILENAME).exists(),
                db_journal_mode: "WAL".to_string(),
                single_writer_enforced: true,
            });
        }
    }

    // GUARD 1: Probe the clinic LAN to refuse duplicate Host servers.
    let discovered = discover_lan_hosts(900).await;
    if let Some(conflict) = discovered.into_iter().find(|h| h.host_id != identity.host_id) {
        return Err(format!(
            "HOST_CONFLICT: Another PC is already hosting the clinic database ({} at {}, ID {}). Connect this workstation as a Client PC instead to prevent data corruption.",
            conflict.host_name, conflict.base_url, conflict.host_id
        ));
    }

    // GUARD 2: Exclusive local `host.lock` file prevents two instances on one PC.
    acquire_local_host_lock(&app_dir, &identity, port)?;

    // GUARD 3: Enforce SQLite single-writer durability pragmas.
    let journal_mode = match enforce_sqlite_single_writer_pragmas(&db_path) {
        Ok(mode) => mode,
        Err(e) => {
            release_local_host_lock(&app_dir);
            return Err(e);
        }
    };

    // GUARD 4: Exclusively bind TCP port (fails immediately if port already occupied).
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = match TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(e) => {
            release_local_host_lock(&app_dir);
            return Err(format!(
                "Port {} is already in use on this PC ({}). Stop the conflicting service or choose another port.",
                port, e
            ));
        }
    };

    let state = LanState {
        db_path,
        app_dir: app_dir.clone(),
        pairing_code,
        identity: identity.clone(),
        host_ip: host_ip.clone(),
        port,
    };

    // Spawn HTTP API server with graceful shutdown.
    let (http_tx, http_rx) = oneshot::channel::<()>();
    let router_state = state.clone();
    tauri::async_runtime::spawn(async move {
        let cors = CorsLayer::new()
            .allow_origin(Any)
            .allow_methods(Any)
            .allow_headers(Any);

        let app = Router::new()
            .route("/api/health", get(health_handler))
            .route("/api/auth/login", post(login_handler))
            .route("/api/tables/{table}", get(list_table_handler))
            .layer(cors)
            .with_state(router_state);

        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = http_rx.await;
            })
            .await;
    });

    // Spawn UDP single-host beacon responder on port 4181 so other PCs detect this Host immediately.
    let (udp_tx, mut udp_rx) = oneshot::channel::<()>();
    let beacon = DiscoveredHost {
        host_id: identity.host_id.clone(),
        host_name: identity.host_name.clone(),
        host_ip: host_ip.clone(),
        port,
        base_url: format!("http://{}:{}", host_ip, port),
        version: "1.0.0".to_string(),
        lock_active: true,
    };
    tauri::async_runtime::spawn(async move {
        if let Ok(sock) = UdpSocket::bind(SocketAddr::from(([0, 0, 0, 0], DISCOVERY_PORT))).await {
            let reply = serde_json::to_vec(&beacon).unwrap_or_default();
            let mut buf = [0u8; 512];
            loop {
                tokio::select! {
                    _ = &mut udp_rx => break,
                    res = sock.recv_from(&mut buf) => {
                        if let Ok((len, src)) = res {
                            if &buf[..len] == DISCOVERY_MAGIC.as_bytes() && !reply.is_empty() {
                                let _ = sock.send_to(&reply, src).await;
                            }
                        }
                    }
                }
            }
        }
    });

    {
        let mut active = controller.active.lock().await;
        *active = Some(ActiveHostHandle {
            state,
            shutdown_tx: Some(http_tx),
            discovery_shutdown_tx: Some(udp_tx),
        });
    }

    Ok(HostGuardStatus {
        is_hosting: true,
        host_id: identity.host_id,
        host_name: identity.host_name,
        host_ip,
        port,
        lock_file_present: true,
        db_journal_mode: journal_mode,
        single_writer_enforced: true,
    })
}

/// Gracefully stops the Host server, releases the UDP beacon, and deletes `host.lock`
/// so another designated PC can safely take over hosting if needed.
pub async fn release_guarded_lan_server(
    controller: &HostController,
    app_dir: &FsPath,
) -> Result<(), String> {
    let mut active = controller.active.lock().await;
    if let Some(mut handle) = active.take() {
        if let Some(tx) = handle.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(tx) = handle.discovery_shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
    release_local_host_lock(app_dir);
    Ok(())
}
