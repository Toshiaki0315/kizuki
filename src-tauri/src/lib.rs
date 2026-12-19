#[tauri::command]
fn health_check() -> &'static str {
    "Kizuki backend ready"
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![health_check])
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
