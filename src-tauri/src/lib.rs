mod db;
mod lan_server;

use base64::{engine::general_purpose, Engine as _};
use lan_server::{DiscoveredHost, HostController, HostGuardStatus};
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};

#[derive(Serialize)]
struct LanInfoResponse {
    host_ip: String,
    port: u16,
    base_url: String,
    mode: String,
    host_id: String,
    host_name: String,
}

#[tauri::command]
fn get_lan_info(app: AppHandle, port: u16) -> Result<LanInfoResponse, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    let identity = lan_server::load_or_create_host_identity(&app_dir)?;
    let ip = lan_server::detect_lan_ip();
    Ok(LanInfoResponse {
        base_url: format!("http://{}:{}", ip, port),
        host_ip: ip,
        port,
        mode: "host".to_string(),
        host_id: identity.host_id,
        host_name: identity.host_name,
    })
}

/// Scans the local clinic network (UDP port 4181) for any active Host PC.
#[tauri::command]
async fn discover_lan_hosts() -> Result<Vec<DiscoveredHost>, String> {
    Ok(lan_server::discover_lan_hosts(1000).await)
}

/// Returns the current machine's Single-Host Guard lock status.
#[tauri::command]
async fn get_host_guard_status(
    app: AppHandle,
    controller: State<'_, HostController>,
    port: u16,
) -> Result<HostGuardStatus, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    let identity = lan_server::load_or_create_host_identity(&app_dir)?;
    let active = controller.active.lock().await;
    if let Some(handle) = active.as_ref() {
        Ok(HostGuardStatus {
            is_hosting: true,
            host_id: handle.state.identity.host_id.clone(),
            host_name: handle.state.identity.host_name.clone(),
            host_ip: handle.state.host_ip.clone(),
            port: handle.state.port,
            lock_file_present: app_dir.join("host.lock").exists(),
            db_journal_mode: "WAL".to_string(),
            single_writer_enforced: true,
        })
    } else {
        Ok(HostGuardStatus {
            is_hosting: false,
            host_id: identity.host_id,
            host_name: identity.host_name,
            host_ip: lan_server::detect_lan_ip(),
            port,
            lock_file_present: app_dir.join("host.lock").exists(),
            db_journal_mode: "WAL".to_string(),
            single_writer_enforced: true,
        })
    }
}

/// Starts the embedded LAN server ONLY if no other PC on the LAN is already hosting
/// and no other local process holds `host.lock`.
#[tauri::command]
async fn start_lan_host(
    app: AppHandle,
    controller: State<'_, HostController>,
    port: u16,
    pairing_code: String,
) -> Result<HostGuardStatus, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    let db_path = app_dir.join("clinic.db");
    lan_server::start_guarded_lan_server(&controller, app_dir, db_path, port, pairing_code).await
}

/// Stops the LAN server and releases `host.lock` so another PC may safely take over hosting.
#[tauri::command]
async fn release_lan_host(
    app: AppHandle,
    controller: State<'_, HostController>,
) -> Result<(), String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    lan_server::release_guarded_lan_server(&controller, &app_dir).await
}

#[tauri::command]
fn save_clinic_logo(
    app: AppHandle,
    filename: String,
    base64_data: String,
) -> Result<String, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;

    let assets_dir = app_dir.join("branding");
    fs::create_dir_all(&assets_dir)
        .map_err(|e| format!("Failed to create branding directory: {}", e))?;

    let ext = PathBuf::from(&filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .filter(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg" | "webp" | "svg"))
        .unwrap_or_else(|| "png".to_string());

    let raw = base64_data.split(',').last().unwrap_or(&base64_data);

    let bytes = general_purpose::STANDARD
        .decode(raw)
        .map_err(|e| format!("Invalid image payload: {}", e))?;

    let target = assets_dir.join(format!("clinic_logo.{}", ext));
    fs::write(&target, bytes).map_err(|e| format!("Failed to write logo file: {}", e))?;

    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
fn backup_sqlite_db(app: AppHandle, destination_path: String) -> Result<String, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;

    let source = app_dir.join("clinic.db");
    if !source.exists() {
        return Err("SQLite database file clinic.db was not found.".to_string());
    }

    fs::copy(&source, &destination_path).map_err(|e| format!("Backup copy failed: {}", e))?;

    Ok(destination_path)
}

#[tauri::command]
fn get_db_path(app: AppHandle) -> Result<String, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;

    Ok(app_dir.join("clinic.db").to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(HostController::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:clinic.db", db::get_migrations())
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            get_lan_info,
            discover_lan_hosts,
            get_host_guard_status,
            start_lan_host,
            release_lan_host,
            save_clinic_logo,
            backup_sqlite_db,
            get_db_path
        ])
        .on_window_event(|window, event| {
            // Release host.lock cleanly when the primary window closes.
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                if let Ok(app_dir) = window.app_handle().path().app_data_dir() {
                    lan_server::release_local_host_lock(&app_dir);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running ClearView Eye Clinic desktop app");
}
