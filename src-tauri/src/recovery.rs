//! Recovery folder: the unsaved work, written by the page while it is unsaved, so that it can be
//! offered back on the next launch when the app ended without asking. That happens when macOS
//! quits the app itself (Dock → Quit, logging out, shutting down: tao 0.38 has no
//! `applicationShouldTerminate`), or when the app is force-quit or crashes.
//!
//! The work is kept in parts, so that a change writes only what changed: `work.json` holds the
//! settings (small, rewritten on every change) and `results/<method id>.json` one method's
//! result each (large, written once per run). It lives in the app's data folder
//! (`~/Library/Application Support/<identifier>/recovery/`).

use std::collections::BTreeMap;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::project::MAX_BYTES;

pub const DIR_NAME: &str = "recovery";
const WORK_FILE: &str = "work.json";
const RESULTS_DIR: &str = "results";

/// What the last run left: the settings and every method result found.
#[derive(Debug, PartialEq, Serialize)]
pub struct Recovered {
    pub work: String,
    pub results: BTreeMap<String, String>,
}

pub fn dir(data_dir: &Path) -> PathBuf {
    data_dir.join(DIR_NAME)
}

/// Method ids become file names: only lowercase letters, digits and `_` are accepted.
fn result_path(dir: &Path, method_id: &str) -> Result<PathBuf, String> {
    let valid = !method_id.is_empty()
        && method_id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
    if !valid {
        return Err(format!("Invalid method id: {method_id:?}"));
    }
    Ok(dir.join(RESULTS_DIR).join(format!("{method_id}.json")))
}

/// Write next to the file first and then rename it, so a crash half way leaves the previous
/// version whole rather than a broken one.
fn write_atomically(path: &Path, contents: &str) -> Result<(), String> {
    if contents.len() as u64 > MAX_BYTES {
        return Err(format!(
            "Recovery data is too large ({} MB)",
            contents.len() / (1024 * 1024)
        ));
    }
    let folder = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(folder).map_err(|e| format!("Cannot create {}: {e}", folder.display()))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, contents).map_err(|e| format!("Cannot write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, path).map_err(|e| format!("Cannot write {}: {e}", path.display()))
}

pub fn write_work(dir: &Path, contents: &str) -> Result<(), String> {
    write_atomically(&dir.join(WORK_FILE), contents)
}

pub fn write_result(dir: &Path, method_id: &str, contents: &str) -> Result<(), String> {
    write_atomically(&result_path(dir, method_id)?, contents)
}

pub fn remove_result(dir: &Path, method_id: &str) -> Result<(), String> {
    let path = result_path(dir, method_id)?;
    match fs::remove_file(&path) {
        Err(e) if e.kind() != ErrorKind::NotFound => {
            Err(format!("Cannot remove {}: {e}", path.display()))
        }
        _ => Ok(()),
    }
}

fn read_small(path: &Path) -> Result<Option<String>, String> {
    match fs::metadata(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Cannot read {}: {e}", path.display())),
        Ok(meta) if meta.len() > MAX_BYTES => Ok(None),
        Ok(_) => fs::read_to_string(path)
            .map(Some)
            .map_err(|e| format!("Cannot read {}: {e}", path.display())),
    }
}

/// The work left by the last run, if any (none without its settings).
pub fn read(dir: &Path) -> Result<Option<Recovered>, String> {
    let Some(work) = read_small(&dir.join(WORK_FILE))? else {
        return Ok(None);
    };
    let mut results = BTreeMap::new();
    if let Ok(entries) = fs::read_dir(dir.join(RESULTS_DIR)) {
        for entry in entries.flatten() {
            let path = entry.path();
            let id = match (path.extension(), path.file_stem()) {
                (Some(ext), Some(stem)) if ext == "json" => stem.to_string_lossy().into_owned(),
                _ => continue, // e.g. a temporary file left by a crash
            };
            if result_path(dir, &id).is_ok() {
                if let Some(text) = read_small(&path)? {
                    results.insert(id, text);
                }
            }
        }
    }
    Ok(Some(Recovered { work, results }))
}

/// Remove everything: the work was saved, discarded or restored. No folder is fine.
pub fn clear(dir: &Path) -> Result<(), String> {
    match fs::remove_dir_all(dir) {
        Err(e) if e.kind() != ErrorKind::NotFound => {
            Err(format!("Cannot remove {}: {e}", dir.display()))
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
        dir.join(DIR_NAME)
    }

    #[test]
    fn nothing_to_recover_at_first() {
        let dir = temp_dir("empty");
        assert_eq!(read(&dir).unwrap(), None);
        // Clearing what is not there is not an error either.
        assert!(clear(&dir).is_ok());
    }

    #[test]
    fn keeps_the_settings_and_each_result_apart() {
        let dir = temp_dir("parts");
        write_result(&dir, "zscore", r#"{"s":[1]}"#).unwrap();
        write_result(&dir, "iqr", r#"{"s":[2]}"#).unwrap();
        write_work(&dir, r#"{"v":1}"#).unwrap();
        // A new setting rewrites only the settings; the results stay as they were.
        write_work(&dir, r#"{"v":2}"#).unwrap();
        let got = read(&dir).unwrap().unwrap();
        assert_eq!(got.work, r#"{"v":2}"#);
        assert_eq!(
            got.results,
            BTreeMap::from([
                ("iqr".to_string(), r#"{"s":[2]}"#.to_string()),
                ("zscore".to_string(), r#"{"s":[1]}"#.to_string()),
            ])
        );
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    #[test]
    fn results_can_be_replaced_and_removed() {
        let dir = temp_dir("replace");
        write_work(&dir, "{}").unwrap();
        write_result(&dir, "zscore", "1").unwrap();
        write_result(&dir, "zscore", "2").unwrap();
        write_result(&dir, "iqr", "3").unwrap();
        remove_result(&dir, "iqr").unwrap();
        remove_result(&dir, "iqr").unwrap(); // already gone: fine
        let got = read(&dir).unwrap().unwrap();
        assert_eq!(
            got.results,
            BTreeMap::from([("zscore".to_string(), "2".to_string())])
        );
        // No temporary file is left behind.
        let names: Vec<_> = fs::read_dir(dir.join(RESULTS_DIR))
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, ["zscore.json"]);
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    #[test]
    fn results_without_settings_are_not_offered() {
        let dir = temp_dir("orphans");
        write_result(&dir, "zscore", "1").unwrap();
        assert_eq!(read(&dir).unwrap(), None);
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    #[test]
    fn clear_removes_everything() {
        let dir = temp_dir("clear");
        write_work(&dir, "{}").unwrap();
        write_result(&dir, "zscore", "1").unwrap();
        clear(&dir).unwrap();
        assert!(!dir.exists());
        assert_eq!(read(&dir).unwrap(), None);
    }

    #[test]
    fn method_ids_cannot_reach_outside_the_folder() {
        let dir = temp_dir("ids");
        for bad in ["", "../work", "a/b", "Z", "x.json", "é"] {
            assert!(write_result(&dir, bad, "1").is_err(), "{bad}");
            assert!(remove_result(&dir, bad).is_err(), "{bad}");
        }
        assert!(!dir.exists());
    }

    #[test]
    fn refuses_more_than_a_project_may_hold() {
        let dir = temp_dir("large");
        let big = "x".repeat(MAX_BYTES as usize + 1);
        assert!(write_work(&dir, &big).unwrap_err().contains("too large"));
        assert!(!dir.join(WORK_FILE).exists());
    }
}
