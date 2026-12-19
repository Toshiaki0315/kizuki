//! Runs the Python engine (`python -m methods.<module>`) and returns its JSON output.
//!
//! The app ships only the scripts (`methods/*.py`); the Python environment that runs them is
//! provided by the user, normally created with `scripts/setup_python.sh`.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use serde_json::Value;

/// Folder (under the app data dir) that `scripts/setup_python.sh` creates by default.
pub const USER_ENV_DIR: &str = "python-env";

/// Everything needed to decide where the scripts and the interpreter are.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Locations {
    /// `KIZUKI_ROOT`: folder that contains `methods/`.
    pub root_env: Option<PathBuf>,
    /// `KIZUKI_PYTHON`: interpreter to use.
    pub python_env: Option<PathBuf>,
    /// The source checkout (development builds).
    pub project_dir: PathBuf,
    /// `Contents/Resources` of the bundled app.
    pub resource_dir: Option<PathBuf>,
    /// `~/Library/Application Support/<identifier>`.
    pub data_dir: Option<PathBuf>,
    /// `~/Library/Caches/<identifier>`.
    pub cache_dir: Option<PathBuf>,
    /// Release builds prefer the scripts bundled with the app.
    pub prefer_bundle: bool,
}

impl Locations {
    pub fn from_env(
        resource_dir: Option<PathBuf>,
        data_dir: Option<PathBuf>,
        cache_dir: Option<PathBuf>,
    ) -> Self {
        let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        Self {
            root_env: std::env::var_os("KIZUKI_ROOT").map(PathBuf::from),
            python_env: std::env::var_os("KIZUKI_PYTHON").map(PathBuf::from),
            project_dir: manifest_dir.parent().unwrap_or(manifest_dir).to_path_buf(),
            resource_dir,
            data_dir,
            cache_dir,
            prefer_bundle: !cfg!(debug_assertions),
        }
    }

    pub fn user_env_dir(&self) -> Option<PathBuf> {
        self.data_dir.as_ref().map(|d| d.join(USER_ENV_DIR))
    }

    /// `is_file` is injected so the decision can be tested without touching the disk.
    pub fn resolve(&self, is_file: impl Fn(&Path) -> bool) -> BridgeConfig {
        let bundle = self
            .resource_dir
            .clone()
            .filter(|d| self.prefer_bundle && is_file(&d.join("methods").join("__init__.py")));
        let use_bundle = self.root_env.is_none() && bundle.is_some();
        let root = match (&self.root_env, bundle) {
            (Some(root), _) => root.clone(),
            (None, Some(res)) => res,
            (None, None) => self.project_dir.clone(),
        };
        let user_python = self.user_env_dir().map(|d| d.join("bin").join("python"));
        let dev_python = (!use_bundle).then(|| root.join(".venv").join("bin").join("python"));
        let python = self.python_env.clone().unwrap_or_else(|| {
            [dev_python.clone(), user_python.clone()]
                .into_iter()
                .flatten()
                .find(|p| is_file(p))
                .or(user_python)
                .or(dev_python)
                .unwrap_or_else(|| PathBuf::from("python3"))
        });
        let pycache = self
            .cache_dir
            .as_ref()
            .filter(|_| use_bundle)
            .map(|d| d.join("pycache"));
        BridgeConfig {
            root,
            python,
            pycache,
        }
    }
}

/// Where the scripts (methods/, samples/) and the Python interpreter live.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BridgeConfig {
    pub root: PathBuf,
    pub python: PathBuf,
    /// Bytecode cache outside the (read-only, signed) app bundle.
    pub pycache: Option<PathBuf>,
}

/// What the GUI needs to tell the user whether Python is ready and how to set it up.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PythonStatus {
    pub ready: bool,
    pub python: String,
    pub version: Option<String>,
    pub message: Option<String>,
    pub setup_command: String,
}

const CHECK_SCRIPT: &str = r#"import json, sys
if sys.version_info < (3, 10):
    print(json.dumps({"error": "Python 3.10+ is required (found %s)" % sys.version.split()[0]}))
    sys.exit(1)
try:
    import numpy, pandas, scipy, sklearn
except ImportError as e:
    print(json.dumps({"error": "Missing Python package: %s" % (e.name or e)}))
    sys.exit(1)
print(json.dumps({"version": sys.version.split()[0]}))
"#;

impl BridgeConfig {
    pub fn samples_dir(&self) -> PathBuf {
        self.root.join("samples")
    }

    pub fn setup_script(&self) -> PathBuf {
        self.root.join("scripts").join("setup_python.sh")
    }

    fn base_command(&self) -> Command {
        let mut cmd = Command::new(&self.python);
        cmd.current_dir(&self.root).env("PYTHONPATH", &self.root);
        if let Some(dir) = &self.pycache {
            cmd.env("PYTHONPYCACHEPREFIX", dir);
        }
        cmd
    }

    pub fn command(&self, module: &str, args: &[String]) -> Command {
        let mut cmd = self.base_command();
        cmd.arg("-m").arg(format!("methods.{module}")).args(args);
        cmd
    }

    /// Run `methods.<module>` and parse the single JSON document it prints.
    pub fn run(&self, module: &str, args: &[String]) -> Result<Value, String> {
        self.output(self.command(module, args))
    }

    fn output(&self, mut cmd: Command) -> Result<Value, String> {
        let output = cmd
            .output()
            .map_err(|e| format!("Failed to start Python ({}): {e}", self.python.display()))?;
        parse_output(
            output.status.success(),
            &String::from_utf8_lossy(&output.stdout),
            &String::from_utf8_lossy(&output.stderr),
        )
    }

    /// Check that the interpreter exists and has the packages the scripts need.
    pub fn status(&self, env_dir: Option<&Path>) -> PythonStatus {
        let exists = self.python.is_file();
        let result = if exists {
            let mut cmd = self.base_command();
            cmd.arg("-c").arg(CHECK_SCRIPT);
            self.output(cmd)
        } else {
            Err(String::new())
        };
        interpret_check(
            &self.python,
            exists,
            result,
            setup_command(&self.setup_script(), env_dir),
        )
    }
}

pub fn interpret_check(
    python: &Path,
    exists: bool,
    result: Result<Value, String>,
    setup_command: String,
) -> PythonStatus {
    let (ready, version, message) = match (exists, result) {
        (false, _) => (
            false,
            None,
            Some(format!(
                "Python environment not found: {}",
                python.display()
            )),
        ),
        (true, Ok(v)) => (true, v["version"].as_str().map(str::to_string), None),
        (true, Err(e)) => (false, None, Some(e)),
    };
    PythonStatus {
        ready,
        python: python.display().to_string(),
        version,
        message,
        setup_command,
    }
}

fn shell_quote(path: &Path) -> String {
    format!("'{}'", path.display().to_string().replace('\'', r"'\''"))
}

/// The Terminal command that builds the Python environment where the app looks for it.
pub fn setup_command(script: &Path, env_dir: Option<&Path>) -> String {
    let mut cmd = format!("bash {}", shell_quote(script));
    if let Some(dir) = env_dir {
        cmd.push(' ');
        cmd.push_str(&shell_quote(dir));
    }
    cmd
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

/// CLI arguments for `methods.compare`; the training range is `[train_start, train_ratio)`.
pub fn compare_args(
    csv: &str,
    method_ids: &[String],
    train_start: f64,
    train_ratio: f64,
    params: &Value,
) -> Vec<String> {
    let mut args = vec!["--csv".to_string(), csv.to_string()];
    if !method_ids.is_empty() {
        args.extend(["--methods".to_string(), method_ids.join(",")]);
    }
    args.extend([
        "--train-start".to_string(),
        train_start.to_string(),
        "--train-ratio".to_string(),
        train_ratio.to_string(),
        "--params".to_string(),
        params.to_string(),
        // The page works the labels out from the scores and thresholds; sending them would
        // nearly double what crosses to the page (about 10 MB per method at 1M points).
        "--no-labels".to_string(),
    ]);
    args
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::path::{Path, PathBuf};

    fn dev() -> Locations {
        Locations {
            root_env: None,
            python_env: None,
            project_dir: PathBuf::from("/proj"),
            resource_dir: Some(PathBuf::from("/App.app/Contents/Resources")),
            data_dir: Some(PathBuf::from("/home/Library/Application Support/kizuki")),
            cache_dir: Some(PathBuf::from("/home/Library/Caches/kizuki")),
            prefer_bundle: false,
        }
    }

    fn bundled() -> Locations {
        Locations {
            prefer_bundle: true,
            ..dev()
        }
    }

    fn files(paths: &[&str]) -> impl Fn(&Path) -> bool {
        let set: HashSet<PathBuf> = paths.iter().map(PathBuf::from).collect();
        move |p: &Path| set.contains(p)
    }

    const BUNDLED_INIT: &str = "/App.app/Contents/Resources/methods/__init__.py";
    const USER_ENV_PY: &str = "/home/Library/Application Support/kizuki/python-env/bin/python";

    #[test]
    fn dev_build_uses_project_and_its_venv() {
        let cfg = dev().resolve(files(&["/proj/.venv/bin/python", BUNDLED_INIT]));
        assert_eq!(cfg.root, PathBuf::from("/proj"));
        assert_eq!(cfg.python, PathBuf::from("/proj/.venv/bin/python"));
        assert_eq!(cfg.pycache, None);
    }

    #[test]
    fn dev_build_falls_back_to_user_environment() {
        let cfg = dev().resolve(files(&[USER_ENV_PY]));
        assert_eq!(cfg.python, PathBuf::from(USER_ENV_PY));
    }

    #[test]
    fn bundled_app_uses_resources_and_user_environment() {
        let cfg = bundled().resolve(files(&[
            BUNDLED_INIT,
            USER_ENV_PY,
            "/proj/.venv/bin/python",
        ]));
        assert_eq!(cfg.root, PathBuf::from("/App.app/Contents/Resources"));
        assert_eq!(cfg.python, PathBuf::from(USER_ENV_PY));
        // Never write __pycache__ inside the signed bundle.
        assert_eq!(
            cfg.pycache,
            Some(PathBuf::from("/home/Library/Caches/kizuki/pycache"))
        );
    }

    #[test]
    fn bundled_app_points_at_user_environment_even_before_setup() {
        let cfg = bundled().resolve(files(&[BUNDLED_INIT]));
        assert_eq!(cfg.python, PathBuf::from(USER_ENV_PY));
    }

    #[test]
    fn release_build_without_bundled_methods_uses_project() {
        let cfg = bundled().resolve(files(&["/proj/.venv/bin/python"]));
        assert_eq!(cfg.root, PathBuf::from("/proj"));
        assert_eq!(cfg.python, PathBuf::from("/proj/.venv/bin/python"));
    }

    #[test]
    fn environment_overrides_win() {
        let loc = Locations {
            root_env: Some(PathBuf::from("/data/kizuki")),
            python_env: Some(PathBuf::from("/usr/bin/python3")),
            ..bundled()
        };
        let cfg = loc.resolve(files(&[BUNDLED_INIT, USER_ENV_PY]));
        assert_eq!(cfg.root, PathBuf::from("/data/kizuki"));
        assert_eq!(cfg.python, PathBuf::from("/usr/bin/python3"));
        assert_eq!(cfg.pycache, None);
    }

    #[test]
    fn samples_and_setup_script_are_under_root() {
        let cfg = dev().resolve(files(&[]));
        assert_eq!(cfg.samples_dir(), PathBuf::from("/proj/samples"));
        assert_eq!(
            cfg.setup_script(),
            PathBuf::from("/proj/scripts/setup_python.sh")
        );
    }

    #[test]
    fn setup_command_quotes_paths_with_spaces_and_quotes() {
        let cmd = setup_command(
            Path::new("/A b/scripts/setup_python.sh"),
            Some(Path::new("/x/it's env")),
        );
        assert_eq!(
            cmd,
            r#"bash '/A b/scripts/setup_python.sh' '/x/it'\''s env'"#
        );
        assert_eq!(setup_command(Path::new("/s.sh"), None), "bash '/s.sh'");
    }

    #[test]
    fn status_is_ready_when_check_succeeds() {
        let st = interpret_check(
            Path::new("/py"),
            true,
            Ok(serde_json::json!({"version": "3.13.2"})),
            "bash x".into(),
        );
        assert!(st.ready);
        assert_eq!(st.version.as_deref(), Some("3.13.2"));
        assert_eq!(st.message, None);
    }

    #[test]
    fn status_explains_missing_python() {
        let st = interpret_check(
            Path::new("/py"),
            false,
            Err("ignored".into()),
            "bash x".into(),
        );
        assert!(!st.ready);
        assert!(st.message.unwrap().contains("/py"));
        assert_eq!(st.setup_command, "bash x");
    }

    #[test]
    fn status_reports_check_failure() {
        let st = interpret_check(
            Path::new("/py"),
            true,
            Err("Missing package: sklearn".into()),
            "bash x".into(),
        );
        assert!(!st.ready);
        assert_eq!(st.message.as_deref(), Some("Missing package: sklearn"));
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
            0.05,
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
                "--train-start",
                "0.05",
                "--train-ratio",
                "0.3",
                "--params",
                r#"{"zscore":{"eps":0.1}}"#,
                "--no-labels"
            ]
        );
    }

    #[test]
    fn compare_args_omit_methods_when_empty() {
        let args = compare_args("/d/a.csv", &[], 0.0, 0.5, &serde_json::json!({}));
        assert!(!args.contains(&"--methods".to_string()));
    }

    #[test]
    fn command_runs_module_from_root() {
        let cfg = dev().resolve(files(&["/proj/.venv/bin/python"]));
        let cmd = cfg.command("compare", &["--csv".into(), "x.csv".into()]);
        assert_eq!(cmd.get_program(), "/proj/.venv/bin/python");
        let args: Vec<_> = cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert_eq!(args, vec!["-m", "methods.compare", "--csv", "x.csv"]);
        assert_eq!(cmd.get_current_dir(), Some(Path::new("/proj")));
    }

    #[test]
    fn bundled_command_redirects_bytecode_cache() {
        let cfg = bundled().resolve(files(&[BUNDLED_INIT]));
        let cmd = cfg.command("compare", &[]);
        let envs: Vec<_> = cmd
            .get_envs()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().into_owned(),
                    v.map(|v| v.to_string_lossy().into_owned()),
                )
            })
            .collect();
        assert!(envs.contains(&(
            "PYTHONPYCACHEPREFIX".into(),
            Some("/home/Library/Caches/kizuki/pycache".into())
        )));
    }
}
