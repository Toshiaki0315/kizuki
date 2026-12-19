//! Reads and writes project files (`*.kizuki`, JSON written by the page) chosen in a file dialog.

use std::path::Path;

pub const EXTENSION: &str = "kizuki";

/// Larger files are refused: a project with every method's scores stays far below this.
pub const MAX_BYTES: u64 = 256 * 1024 * 1024;

/// Only absolute `.kizuki` paths inside an existing folder are accepted.
pub fn validate_project_path(path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        return Err(format!("Project path must be absolute: {}", path.display()));
    }
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if ext != EXTENSION {
        return Err(format!(
            "Projects must have the .{EXTENSION} extension: {}",
            path.display()
        ));
    }
    match path.parent() {
        Some(dir) if dir.is_dir() => Ok(()),
        _ => Err(format!("Folder does not exist: {}", path.display())),
    }
}

pub fn save_project(path: &Path, contents: &str) -> Result<(), String> {
    validate_project_path(path)?;
    std::fs::write(path, contents).map_err(|e| format!("Cannot write {}: {e}", path.display()))
}

pub fn read_project(path: &Path) -> Result<String, String> {
    validate_project_path(path)?;
    let size = std::fs::metadata(path)
        .map_err(|e| format!("Cannot read {}: {e}", path.display()))?
        .len();
    if size > MAX_BYTES {
        return Err(format!(
            "Project file is too large ({} MB): {}",
            size / (1024 * 1024),
            path.display()
        ));
    }
    std::fs::read_to_string(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("kizuki-project-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn saves_and_reads_back_a_project() {
        let dir = temp_dir("roundtrip");
        let path = dir.join("a.kizuki");
        save_project(&path, r#"{"format":"kizuki-project"}"#).unwrap();
        assert_eq!(
            read_project(&path).unwrap(),
            r#"{"format":"kizuki-project"}"#
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn extension_is_case_insensitive() {
        let dir = temp_dir("case");
        assert!(validate_project_path(&dir.join("A.KIZUKI")).is_ok());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn refuses_other_extensions_relative_paths_and_missing_folders() {
        let dir = temp_dir("refuse");
        assert!(validate_project_path(&dir.join("a.json")).is_err());
        assert!(validate_project_path(&dir.join("a")).is_err());
        assert!(validate_project_path(Path::new("a.kizuki")).is_err());
        assert!(validate_project_path(&dir.join("missing").join("a.kizuki")).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reading_a_missing_file_is_an_error() {
        let dir = temp_dir("missing");
        let err = read_project(&dir.join("none.kizuki")).unwrap_err();
        assert!(err.contains("Cannot read"), "{err}");
        fs::remove_dir_all(dir).unwrap();
    }
}
