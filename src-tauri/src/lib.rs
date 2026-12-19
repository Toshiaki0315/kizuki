mod python_bridge;
mod report;
mod samples;

use python_bridge::{compare_args, BridgeConfig};
use samples::SampleFile;
use serde_json::Value;

#[tauri::command]
fn health_check() -> &'static str {
    "Kizuki backend ready"
}

/// Run a Python module on a worker thread so the UI stays responsive.
async fn run_python(module: &'static str, args: Vec<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || BridgeConfig::from_env().run(module, &args))
        .await
        .map_err(|e| format!("Python task failed: {e}"))?
}

#[tauri::command]
async fn list_methods() -> Result<Value, String> {
    run_python("run_method", vec!["--list".into()]).await
}

#[tauri::command]
fn list_samples() -> Result<Vec<SampleFile>, String> {
    samples::list_samples(&BridgeConfig::from_env().samples_dir())
}

#[tauri::command]
async fn load_series(path: String) -> Result<Value, String> {
    run_python("data_loader", vec!["--csv".into(), path]).await
}

#[tauri::command]
async fn compare(
    path: String,
    method_ids: Vec<String>,
    train_ratio: f64,
    params: Value,
) -> Result<Value, String> {
    run_python(
        "compare",
        compare_args(&path, &method_ids, train_ratio, &params),
    )
    .await
}

#[tauri::command]
fn save_report(path: String, contents: String) -> Result<(), String> {
    report::save_report(std::path::Path::new(&path), &contents)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            health_check,
            list_methods,
            list_samples,
            load_series,
            compare,
            save_report
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kizuki");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn health_check_reports_ready() {
        assert_eq!(health_check(), "Kizuki backend ready");
    }
}
