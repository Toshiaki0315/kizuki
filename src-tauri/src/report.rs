//! Writes report files chosen by the user in the save dialog.

use std::path::Path;

const ALLOWED_EXTENSIONS: [&str; 3] = ["csv", "html", "htm"];

/// Only absolute .csv / .html paths inside an existing folder may be written.
pub fn validate_report_path(path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        return Err(format!("Report path must be absolute: {}", path.display()));
    }
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!(
            "Reports can only be saved as .csv or .html: {}",
            path.display()
        ));
    }
    match path.parent() {
        Some(dir) if dir.is_dir() => Ok(()),
        _ => Err(format!("Folder does not exist: {}", path.display())),
    }
}

pub fn save_report(path: &Path, contents: &str) -> Result<(), String> {
    validate_report_path(path)?;
    std::fs::write(path, contents).map_err(|e| format!("Cannot write {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("kizuki-report-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn accepts_csv_and_html_case_insensitively() {
        let dir = temp_dir("ext");
        for name in ["a.csv", "b.HTML", "c.htm"] {
            assert!(validate_report_path(&dir.join(name)).is_ok(), "{name}");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_other_extensions() {
        let dir = temp_dir("bad");
        for name in ["a.sh", "b", ".zshrc", "c.csv.exe"] {
            assert!(validate_report_path(&dir.join(name)).is_err(), "{name}");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_missing_folder_and_relative_paths() {
        assert!(validate_report_path(std::path::Path::new("/definitely/not/here/a.csv")).is_err());
        assert!(validate_report_path(std::path::Path::new("a.csv")).is_err());
    }

    #[test]
    fn writes_the_contents() {
        let dir = temp_dir("write");
        let path = dir.join("r.html");
        save_report(&path, "<p>ok</p>").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "<p>ok</p>");
        fs::remove_dir_all(dir).unwrap();
    }
}
