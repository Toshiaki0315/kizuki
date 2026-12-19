mod menu;
mod python_bridge;
mod report;
mod samples;

use std::path::Path;

use python_bridge::{compare_args, BridgeConfig, Locations, PythonStatus};
use samples::SampleFile;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

/// Window title: only the app name and its version (from `tauri.conf.json`).
fn window_title(version: &str) -> String {
    format!("Kizuki v{version}")
}

#[tauri::command]
fn health_check() -> &'static str {
    "Kizuki backend ready"
}

/// Resolved on every call, so a Python environment created while the app runs is picked up.
fn bridge(locations: &Locations) -> BridgeConfig {
    locations.resolve(Path::is_file)
}

/// Run a Python module on a worker thread so the UI stays responsive.
async fn run_python(
    locations: &Locations,
    module: &'static str,
    args: Vec<String>,
) -> Result<Value, String> {
    let cfg = bridge(locations);
    tauri::async_runtime::spawn_blocking(move || cfg.run(module, &args))
        .await
        .map_err(|e| format!("Python task failed: {e}"))?
}

#[tauri::command]
async fn python_status(locations: State<'_, Locations>) -> Result<PythonStatus, String> {
    let cfg = bridge(&locations);
    let env_dir = locations.user_env_dir();
    tauri::async_runtime::spawn_blocking(move || cfg.status(env_dir.as_deref()))
        .await
        .map_err(|e| format!("Python check failed: {e}"))
}

#[tauri::command]
async fn list_methods(locations: State<'_, Locations>) -> Result<Value, String> {
    run_python(&locations, "run_method", vec!["--list".into()]).await
}

#[tauri::command]
fn list_samples(locations: State<'_, Locations>) -> Result<Vec<SampleFile>, String> {
    let dir = bridge(&locations).samples_dir();
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    samples::list_samples(&dir)
}

#[tauri::command]
async fn load_series(locations: State<'_, Locations>, path: String) -> Result<Value, String> {
    run_python(&locations, "data_loader", vec!["--csv".into(), path]).await
}

#[tauri::command]
async fn compare(
    locations: State<'_, Locations>,
    path: String,
    method_ids: Vec<String>,
    train_start: f64,
    train_ratio: f64,
    params: Value,
) -> Result<Value, String> {
    run_python(
        &locations,
        "compare",
        compare_args(&path, &method_ids, train_start, train_ratio, &params),
    )
    .await
}

#[tauri::command]
fn save_report(path: String, contents: String) -> Result<(), String> {
    report::save_report(Path::new(&path), &contents)
}

#[tauri::command]
fn set_export_menu_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    menu::set_export_enabled(&app, enabled).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .menu(menu::build)
        .on_menu_event(|app, event| {
            if let Some(action) = menu::action_for_id(event.id().as_ref()) {
                let _ = app.emit(menu::MENU_EVENT, action);
            }
        })
        .setup(|app| {
            let paths = app.path();
            app.manage(Locations::from_env(
                paths.resource_dir().ok(),
                paths.app_data_dir().ok(),
                paths.app_cache_dir().ok(),
            ));
            if let Some(window) = app.get_webview_window("main") {
                window.set_title(&window_title(&app.package_info().version.to_string()))?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            health_check,
            python_status,
            list_methods,
            list_samples,
            load_series,
            compare,
            save_report,
            set_export_menu_enabled
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kizuki");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_title_is_app_name_and_version() {
        assert_eq!(window_title("0.1.0"), "Kizuki v0.1.0");
    }

    #[test]
    fn health_check_reports_ready() {
        assert_eq!(health_check(), "Kizuki backend ready");
    }
}
