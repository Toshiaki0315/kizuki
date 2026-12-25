mod files;
mod leave;
mod menu;
mod project;
mod python_bridge;
mod recovery;
mod report;
mod samples;
mod stream;

use std::path::Path;
use std::sync::Arc;

use python_bridge::{compare_args, BridgeConfig, Locations, PythonStatus};
use samples::SampleFile;
use serde_json::{json, Value};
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

/// Like `compare`, but reports each method as it starts and finishes (`compare-progress` events)
/// and can be stopped with `cancel_compare`. Returns the summary, or `{"cancelled": true}`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn compare_stream(
    app: AppHandle,
    locations: State<'_, Locations>,
    job: State<'_, Arc<stream::Job>>,
    path: String,
    method_ids: Vec<String>,
    train_start: f64,
    train_ratio: f64,
    params: Value,
) -> Result<Value, String> {
    let mut args = compare_args(&path, &method_ids, train_start, train_ratio, &params);
    args.push("--stream".into());
    let cmd = bridge(&locations).command("compare", &args);
    let job = Arc::clone(job.inner());
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        job.run(cmd, |event| {
            let _ = app.emit(stream::PROGRESS_EVENT, event);
        })
    })
    .await
    .map_err(|e| format!("Python task failed: {e}"))??;
    Ok(match outcome {
        stream::Outcome::Done(summary) => summary,
        stream::Outcome::Cancelled => json!({ "cancelled": true }),
    })
}

/// Stop the comparison started by `compare_stream`; false when none is running.
#[tauri::command]
fn cancel_compare(job: State<'_, Arc<stream::Job>>) -> bool {
    job.cancel()
}

#[tauri::command]
fn save_report(path: String, contents: String) -> Result<(), String> {
    report::save_report(Path::new(&path), &contents)
}

/// Async, like `read_project`: a large project must not hold up the window while it is written.
#[tauri::command]
async fn save_project(path: String, contents: String) -> Result<(), String> {
    project::save_project(Path::new(&path), &contents)
}

#[tauri::command]
async fn read_project(path: String) -> Result<String, String> {
    project::read_project(Path::new(&path))
}

/// The page reports whether it has work that is not saved in a project (see leave.rs).
#[tauri::command]
fn set_unsaved(unsaved: State<'_, leave::Unsaved>, value: bool) {
    unsaved.set(value);
}

/// The recovery folder, in the app's data folder (see recovery.rs).
fn recovery_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(recovery::dir(
        &app.path().app_data_dir().map_err(|e| e.to_string())?,
    ))
}

/// Keep the settings of the unsaved work where the next launch can find them.
#[tauri::command]
async fn save_recovery_work(app: AppHandle, contents: String) -> Result<(), String> {
    recovery::write_work(&recovery_dir(&app)?, &contents)
}

/// Keep one method's result of the unsaved work.
#[tauri::command]
async fn save_recovery_result(
    app: AppHandle,
    method_id: String,
    contents: String,
) -> Result<(), String> {
    recovery::write_result(&recovery_dir(&app)?, &method_id, &contents)
}

#[tauri::command]
async fn remove_recovery_result(app: AppHandle, method_id: String) -> Result<(), String> {
    recovery::remove_result(&recovery_dir(&app)?, &method_id)
}

/// Work left unsaved by the last run, if any.
#[tauri::command]
async fn read_recovery(app: AppHandle) -> Result<Option<recovery::Recovered>, String> {
    recovery::read(&recovery_dir(&app)?)
}

#[tauri::command]
async fn clear_recovery(app: AppHandle) -> Result<(), String> {
    recovery::clear(&recovery_dir(&app)?)
}

/// The page has dealt with unsaved work: close the window or quit, as the user asked.
#[tauri::command]
fn leave(
    app: AppHandle,
    unsaved: State<'_, leave::Unsaved>,
    request: leave::Leave,
) -> Result<(), String> {
    match unsaved.confirm(request) {
        leave::Leave::Close => match app.get_webview_window("main") {
            Some(window) => window.destroy().map_err(|e| e.to_string()),
            None => Ok(()),
        },
        leave::Leave::Quit => {
            app.exit(0);
            Ok(())
        }
    }
}

/// Close the window or quit now, or ask the page first while work is unsaved.
fn request_leave<R: tauri::Runtime>(app: &AppHandle<R>, request: leave::Leave) -> bool {
    let held = app.state::<leave::Unsaved>().on_request(request);
    if let Some(request) = held {
        let _ = app.emit(leave::LEAVE_EVENT, request);
    }
    held.is_some()
}

/// Enable or disable a group of menu items: "export" (needs results) or "project" (needs data).
#[tauri::command]
fn set_menu_enabled(app: AppHandle, group: String, enabled: bool) -> Result<(), String> {
    let group = menu::Group::parse(&group).ok_or_else(|| format!("Unknown menu group: {group}"))?;
    menu::set_group_enabled(&app, group, enabled).map_err(|e| e.to_string())
}

/// The app is ending, however it was asked to (menu, Dock, last window, logging out): stop the
/// comparison that may be running. Python has a process group of its own and would go on alone.
fn on_run_event(job: &stream::Job, event: &tauri::RunEvent) {
    if matches!(event, tauri::RunEvent::Exit) {
        job.cancel();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Arc::new(stream::Job::default()))
        .manage(leave::Unsaved::default())
        .menu(menu::build)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if id == leave::QUIT_ID {
                if !request_leave(app, leave::Leave::Quit) {
                    app.exit(0);
                }
            } else if let Some(action) = menu::action_for_id(id) {
                let _ = app.emit(menu::MENU_EVENT, action);
            }
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if request_leave(window.app_handle(), leave::Leave::Close) {
                    api.prevent_close();
                }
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
            compare_stream,
            cancel_compare,
            save_report,
            save_project,
            read_project,
            set_menu_enabled,
            set_unsaved,
            leave,
            save_recovery_work,
            save_recovery_result,
            remove_recovery_result,
            read_recovery,
            clear_recovery
        ])
        .build(tauri::generate_context!())
        .expect("error while starting Kizuki")
        .run(|app, event| on_run_event(&app.state::<Arc<stream::Job>>(), &event));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_title_is_app_name_and_version() {
        assert_eq!(window_title("0.1.0"), "Kizuki v0.1.0");
    }

    #[test]
    fn a_running_comparison_is_stopped_when_the_app_ends() {
        let job = Arc::new(stream::Job::default());
        let runner = Arc::clone(&job);
        let (started, wait) = std::sync::mpsc::channel();
        let handle = std::thread::spawn(move || {
            let mut cmd = std::process::Command::new("/bin/sh");
            cmd.args(["-c", r#"echo '{"type":"start"}'; sleep 30"#]);
            runner.run(cmd, |_| started.send(()).unwrap())
        });
        wait.recv().unwrap();
        on_run_event(&job, &tauri::RunEvent::Ready);
        assert!(!handle.is_finished());
        on_run_event(&job, &tauri::RunEvent::Exit);
        assert_eq!(handle.join().unwrap(), Ok(stream::Outcome::Cancelled));
        // Nothing running is fine too.
        on_run_event(&job, &tauri::RunEvent::Exit);
    }

    #[test]
    fn health_check_reports_ready() {
        assert_eq!(health_check(), "Kizuki backend ready");
    }
}
