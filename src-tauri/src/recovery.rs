//! Recovery file: the unsaved work, written by the page while it is unsaved, so that it can be
//! offered back on the next launch when the app ended without asking. That happens when macOS
//! quits the app itself (Dock → Quit, logging out, shutting down: tao 0.38 has no
//! `applicationShouldTerminate`), or when the app is force-quit or crashes.
//!
//! The file lives in the app's data folder (`~/Library/Application Support/<identifier>/`).

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use crate::project::MAX_BYTES;

pub const FILE_NAME: &str = "recovery.kizuki";

pub fn path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// Replace the recovery file. Written next to it first and then renamed, so a crash half way
/// leaves the previous file whole rather than a broken one.
pub fn write(dir: &Path, contents: &str) -> Result<(), String> {
    if contents.len() as u64 > MAX_BYTES {
        return Err(format!(
            "Recovery data is too large ({} MB)",
            contents.len() / (1024 * 1024)
        ));
    }
    fs::create_dir_all(dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))?;
    let tmp = dir.join(format!("{FILE_NAME}.tmp"));
    fs::write(&tmp, contents).map_err(|e| format!("Cannot write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, path(dir)).map_err(|e| format!("Cannot write {}: {e}", path(dir).display()))
}

/// The work left by the last run, if any. A file too large to be ours is ignored.
pub fn read(dir: &Path) -> Result<Option<String>, String> {
    let file = path(dir);
    match fs::metadata(&file) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Cannot read {}: {e}", file.display())),
        Ok(meta) if meta.len() > MAX_BYTES => Ok(None),
        Ok(_) => fs::read_to_string(&file)
            .map(Some)
            .map_err(|e| format!("Cannot read {}: {e}", file.display())),
    }
}

/// Remove the recovery file: the work was saved, discarded or restored. No file is fine.
pub fn clear(dir: &Path) -> Result<(), String> {
    match fs::remove_file(path(dir)) {
        Err(e) if e.kind() != ErrorKind::NotFound => {
            Err(format!("Cannot remove {}: {e}", path(dir).display()))
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("kizuki-recovery-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn nothing_to_recover_at_first() {
        let dir = temp_dir("empty");
        assert_eq!(read(&dir).unwrap(), None);
        // Clearing what is not there is not an error either.
        assert!(clear(&dir).is_ok());
    }

    #[test]
    fn writes_creates_the_folder_and_replaces_the_previous_work() {
        let dir = temp_dir("roundtrip");
        write(&dir, r#"{"v":1}"#).unwrap();
        write(&dir, r#"{"v":2}"#).unwrap();
        assert_eq!(read(&dir).unwrap().as_deref(), Some(r#"{"v":2}"#));
        // No temporary file is left behind.
        let names: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, [FILE_NAME]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn clear_removes_the_work() {
        let dir = temp_dir("clear");
        write(&dir, "{}").unwrap();
        clear(&dir).unwrap();
        assert_eq!(read(&dir).unwrap(), None);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn refuses_more_than_a_project_may_hold() {
        let dir = temp_dir("large");
        let big = "x".repeat(MAX_BYTES as usize + 1);
        assert!(write(&dir, &big).unwrap_err().contains("too large"));
        assert!(!path(&dir).exists());
    }
}
