//! Runs the Python engine (`python -m methods.<module>`) and returns its JSON output.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::Value;

/// Where the project (methods/, samples/) and its Python interpreter live.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BridgeConfig {
    pub root: PathBuf,
    pub python: PathBuf,
}

impl BridgeConfig {
    /// `KIZUKI_ROOT` / `KIZUKI_PYTHON` override the defaults: the parent of `manifest_dir`
    /// and its `.venv/bin/python`.
    pub fn resolve(
        root_env: Option<String>,
        python_env: Option<String>,
        manifest_dir: &Path,
    ) -> Self {
        let root = root_env
            .map(PathBuf::from)
            .unwrap_or_else(|| manifest_dir.parent().unwrap_or(manifest_dir).to_path_buf());
        let python = python_env
            .map(PathBuf::from)
            .unwrap_or_else(|| root.join(".venv").join("bin").join("python"));
        Self { root, python }
    }

    pub fn from_env() -> Self {
        Self::resolve(
            std::env::var("KIZUKI_ROOT").ok(),
            std::env::var("KIZUKI_PYTHON").ok(),
            Path::new(env!("CARGO_MANIFEST_DIR")),
        )
    }

    pub fn samples_dir(&self) -> PathBuf {
        self.root.join("samples")
    }

    pub fn command(&self, module: &str, args: &[String]) -> Command {
        let mut cmd = Command::new(&self.python);
        cmd.arg("-m")
            .arg(format!("methods.{module}"))
            .args(args)
            .current_dir(&self.root)
            .env("PYTHONPATH", &self.root);
        cmd
    }

    /// Run `methods.<module>` and parse the single JSON document it prints.
    pub fn run(&self, module: &str, args: &[String]) -> Result<Value, String> {
        let output = self
            .command(module, args)
            .output()
            .map_err(|e| format!("Failed to start Python ({}): {e}", self.python.display()))?;
        parse_output(
            output.status.success(),
            &String::from_utf8_lossy(&output.stdout),
            &String::from_utf8_lossy(&output.stderr),
        )
    }
}

/// Turn CLI output into a value, or an error message the GUI can show as-is.
pub fn parse_output(success: bool, stdout: &str, stderr: &str) -> Result<Value, String> {
    match serde_json::from_str::<Value>(stdout.trim()) {
        Ok(v) => match v.get("error").and_then(Value::as_str) {
            Some(msg) => Err(msg.to_string()),
            None if success => Ok(v),
            None => Err(format!(
                "Python exited with an error: {}",
                last_lines(stderr)
            )),
        },
        Err(_) => Err(format!("Python returned no JSON: {}", last_lines(stderr))),
    }
}

fn last_lines(text: &str) -> String {
    let lines: Vec<&str> = text.trim().lines().collect();
    lines[lines.len().saturating_sub(5)..].join("\n")
}

pub fn compare_args(
    csv: &str,
    method_ids: &[String],
    train_ratio: f64,
    params: &Value,
) -> Vec<String> {
    let mut args = vec!["--csv".to_string(), csv.to_string()];
    if !method_ids.is_empty() {
        args.extend(["--methods".to_string(), method_ids.join(",")]);
    }
    args.extend([
        "--train-ratio".to_string(),
        train_ratio.to_string(),
        "--params".to_string(),
        params.to_string(),
    ]);
    args
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    #[test]
    fn config_defaults_to_project_venv() {
        let cfg = BridgeConfig::resolve(None, None, Path::new("/proj/src-tauri"));
        assert_eq!(cfg.root, PathBuf::from("/proj"));
        assert_eq!(cfg.python, PathBuf::from("/proj/.venv/bin/python"));
    }

    #[test]
    fn config_honours_environment_overrides() {
        let cfg = BridgeConfig::resolve(
            Some("/data/kizuki".into()),
            Some("/usr/bin/python3".into()),
            Path::new("/x/src-tauri"),
        );
        assert_eq!(cfg.root, PathBuf::from("/data/kizuki"));
        assert_eq!(cfg.python, PathBuf::from("/usr/bin/python3"));
    }

    #[test]
    fn samples_dir_is_under_root() {
        let cfg = BridgeConfig::resolve(None, None, Path::new("/proj/src-tauri"));
        assert_eq!(cfg.samples_dir(), PathBuf::from("/proj/samples"));
    }

    #[test]
    fn parse_output_returns_json_value() {
        let v = parse_output(true, r#"{"n_samples": 3}"#, "").unwrap();
        assert_eq!(v["n_samples"], 3);
    }

    #[test]
    fn parse_output_maps_error_object_to_err() {
        let err = parse_output(false, r#"{"error": "Unknown method: nope"}"#, "").unwrap_err();
        assert_eq!(err, "Unknown method: nope");
    }

    #[test]
    fn parse_output_reports_stderr_when_stdout_is_not_json() {
        let err = parse_output(
            false,
            "",
            "Traceback ...\nModuleNotFoundError: No module named 'numpy'",
        )
        .unwrap_err();
        assert!(err.contains("ModuleNotFoundError"), "{err}");
    }

    #[test]
    fn parse_output_rejects_failed_exit_without_error_field() {
        assert!(parse_output(false, r#"{"ok": true}"#, "boom").is_err());
    }

    #[test]
    fn compare_args_include_methods_ratio_and_params() {
        let args = compare_args(
            "/d/a.csv",
            &["zscore".into(), "iqr".into()],
            0.3,
            &serde_json::json!({"zscore": {"eps": 0.1}}),
        );
        assert_eq!(
            args,
            vec![
                "--csv",
                "/d/a.csv",
                "--methods",
                "zscore,iqr",
                "--train-ratio",
                "0.3",
                "--params",
                r#"{"zscore":{"eps":0.1}}"#
            ]
        );
    }

    #[test]
    fn compare_args_omit_methods_when_empty() {
        let args = compare_args("/d/a.csv", &[], 0.5, &serde_json::json!({}));
        assert!(!args.contains(&"--methods".to_string()));
    }

    #[test]
    fn command_runs_module_from_project_root() {
        let cfg = BridgeConfig::resolve(None, None, Path::new("/proj/src-tauri"));
        let cmd = cfg.command("compare", &["--csv".into(), "x.csv".into()]);
        assert_eq!(cmd.get_program(), "/proj/.venv/bin/python");
        let args: Vec<_> = cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert_eq!(args, vec!["-m", "methods.compare", "--csv", "x.csv"]);
        assert_eq!(cmd.get_current_dir(), Some(Path::new("/proj")));
    }
}
