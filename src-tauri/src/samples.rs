//! Lists the bundled sample CSVs named `機器名-取得データ種別.csv`.

use std::path::Path;

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SampleFile {
    pub path: String,
    pub file_name: String,
    pub machine: String,
    pub kind: String,
}

impl SampleFile {
    pub fn from_path(path: &Path) -> Option<Self> {
        let file_name = path.file_name()?.to_string_lossy().into_owned();
        let stem = path.file_stem()?.to_string_lossy().into_owned();
        let (machine, kind) = stem.split_once('-').unwrap_or((stem.as_str(), ""));
        Some(Self {
            path: path.to_string_lossy().into_owned(),
            file_name,
            machine: machine.to_string(),
            kind: kind.to_string(),
        })
    }
}

pub fn list_samples(dir: &Path) -> Result<Vec<SampleFile>, String> {
    let entries =
        std::fs::read_dir(dir).map_err(|e| format!("Cannot read {}: {e}", dir.display()))?;
    let mut samples: Vec<SampleFile> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("csv"))
        })
        .filter_map(|p| SampleFile::from_path(&p))
        .collect();
    samples.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    Ok(samples)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("kizuki-samples-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_machine_and_kind_from_file_name() {
        let s = SampleFile::from_path(std::path::Path::new("/s/CNCフライス盤-振動.csv")).unwrap();
        assert_eq!(s.machine, "CNCフライス盤");
        assert_eq!(s.kind, "振動");
        assert_eq!(s.file_name, "CNCフライス盤-振動.csv");
    }

    #[test]
    fn file_without_separator_uses_stem_as_machine() {
        let s = SampleFile::from_path(std::path::Path::new("/s/pump.csv")).unwrap();
        assert_eq!(s.machine, "pump");
        assert_eq!(s.kind, "");
    }

    #[test]
    fn lists_only_csv_files_sorted() {
        let dir = temp_dir("list");
        for f in ["b-2.csv", "a-1.csv", "notes.txt"] {
            fs::write(dir.join(f), "x").unwrap();
        }
        let names: Vec<_> = list_samples(&dir)
            .unwrap()
            .into_iter()
            .map(|s| s.file_name)
            .collect();
        assert_eq!(names, vec!["a-1.csv", "b-2.csv"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn missing_dir_is_an_error() {
        assert!(list_samples(std::path::Path::new("/definitely/not/here")).is_err());
    }
}
