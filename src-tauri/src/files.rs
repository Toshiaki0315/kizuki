//! Replacing a file without ever leaving a broken one behind.

use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

/// Makes the names of temporary files differ within this run (the process id does between runs).
static NEXT: AtomicU64 = AtomicU64::new(0);

/// Write a new file next to `path` and then rename it over `path`: after a crash or on a full
/// disk the previous version is still whole. A link is followed, and the permissions are kept.
pub fn write_atomically(path: &Path, contents: &str) -> Result<(), String> {
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let folder = target.parent().unwrap_or(Path::new("."));
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let tmp = folder.join(format!(".kizuki-{}-{n}.tmp", std::process::id()));
    let written = write_synced(&tmp, contents)
        .and_then(|()| match fs::metadata(&target) {
            Ok(old) => fs::set_permissions(&tmp, old.permissions()),
            Err(_) => Ok(()), // a new file
        })
        .and_then(|()| fs::rename(&tmp, &target));
    written.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Cannot write {}: {e}", path.display())
    })
}

/// Written through to the disk, so that the rename never gets there before the contents do.
fn write_synced(path: &Path, contents: &str) -> std::io::Result<()> {
    let mut file = File::create(path)?;
    file.write_all(contents.as_bytes())?;
    file.sync_all()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::path::PathBuf;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kizuki-files-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn replaces_the_file_and_leaves_nothing_else() {
        let dir = temp_dir("replace");
        let path = dir.join("a.txt");
        write_atomically(&path, "1").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        write_atomically(&path, "2").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "2");
        let mode = fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn writes_through_a_link() {
        let dir = temp_dir("link");
        let (real, link) = (dir.join("real.txt"), dir.join("link.txt"));
        fs::write(&real, "1").unwrap();
        symlink(&real, &link).unwrap();
        write_atomically(&link, "2").unwrap();
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(fs::read_to_string(&real).unwrap(), "2");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failed_write_removes_its_temporary_file() {
        let dir = temp_dir("failed");
        let path = dir.join("folder");
        fs::create_dir(&path).unwrap(); // a folder cannot be replaced by a file
        assert!(write_atomically(&path, "1").is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }
}
