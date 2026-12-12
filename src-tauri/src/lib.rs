// ComfGUI's native side: app settings, the resource folder, installing and running ComfyUI, tabs on disk.
// The interface (src/) does everything else and talks to ComfyUI through the http/websocket plugins.

mod assets;
mod comfy;
mod install;
mod proc;
mod resources;
mod tabs;
mod update;

use serde_json::Value;
use std::fs;
use std::sync::Arc;
use tauri::{AppHandle, Manager, RunEvent, WindowEvent};

pub fn now_iso() -> String {
    // seconds since the epoch are enough to tell installs apart; no date crate needed
    let s = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    format!("unix:{s}")
}

fn config_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("config.json"))
}

#[tauri::command]
fn config_load(app: AppHandle) -> Option<Value> {
    let s = fs::read_to_string(config_path(&app).ok()?).ok()?;
    serde_json::from_str(&s).ok()
}

#[tauri::command]
fn config_save(app: AppHandle, config: Value) -> Result<(), String> {
    let p = config_path(&app)?;
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    fs::write(p, serde_json::to_string_pretty(&config).unwrap()).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_websocket::init())
        .on_window_event(|window, event| {
            // closing the main window ends our ComfyUI, even if the event loop is cut short afterwards
            if let WindowEvent::Destroyed = event {
                comfy::stop(&window.state::<comfy::ComfyProcess>());
            }
        })
        .manage(comfy::ComfyProcess::default())
        .manage(Arc::new(install::Installer::default()))
        .manage(Arc::new(assets::Assets::default()))
        .invoke_handler(tauri::generate_handler![
            config_load,
            config_save,
            resources::resources_init,
            resources::resources_info,
            resources::default_resource_dir,
            resources::comfy_detect,
            comfy::comfy_start,
            comfy::comfy_stop,
            comfy::comfy_running,
            install::install_comfy,
            install::install_cancel,
            update::comfy_update_info,
            update::comfy_update,
            update::comfy_rollback,
            assets::nodes_install,
            assets::models_download,
            assets::assets_cancel,
            assets::licences_accept,
            tabs::tabs_list,
            tabs::tab_inspect,
            tabs::tab_install,
            tabs::tab_remove,
            tabs::tab_read_file,
        ])
        .build(tauri::generate_context!())
        .expect("error while building ComfGUI");

    app.run(|app, event| {
        // our ComfyUI goes when the app goes
        if let RunEvent::Exit = event {
            comfy::stop(&app.state::<comfy::ComfyProcess>());
        }
    });
}
