//! Runs a Python command that prints one JSON object per line (`compare --stream`),
//! hands each event to the caller as it arrives, and can be cancelled from another thread.

use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, MutexGuard};

use serde_json::Value;

/// Event the page listens to while all methods run; the payload is one `start`/`result` line.
pub const PROGRESS_EVENT: &str = "compare-progress";

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// The final `done` line (summary without the per-method results).
    Done(Value),
    /// The run was stopped with `Job::cancel`.
    Cancelled,
}

/// What one line of the stream means.
#[derive(Debug, Clone, PartialEq)]
pub enum Line {
    Event(Value),
    Done(Value),
    Error(String),
    Ignore,
}

pub fn classify(line: &str) -> Line {
    let Ok(value) = serde_json::from_str::<Value>(line.trim()) else {
        return Line::Ignore;
    };
    if let Some(msg) = value.get("error").and_then(Value::as_str) {
        return Line::Error(msg.to_string());
    }
    match value.get("type").and_then(Value::as_str) {
        Some("done") => Line::Done(value),
        Some(_) => Line::Event(value),
        None => Line::Ignore,
    }
}

/// Result of a run that was not cancelled, from what the stream and the exit status said.
pub fn finish(
    success: bool,
    done: Option<Value>,
    error: Option<String>,
    stderr: &str,
) -> Result<Outcome, String> {
    if let Some(msg) = error {
        return Err(msg);
    }
    match done {
        Some(v) if success => Ok(Outcome::Done(v)),
        _ => Err(format!(
            "Python exited with an error: {}",
            last_lines(stderr)
        )),
    }
}

fn last_lines(text: &str) -> String {
    let lines: Vec<&str> = text.trim().lines().collect();
    lines[lines.len().saturating_sub(5)..].join("\n")
}

/// Start the command in a process group of its own, so cancelling also stops its children
/// (which would otherwise keep the output pipe open).
#[cfg(unix)]
fn own_group(cmd: &mut Command) {
    use std::os::unix::process::CommandExt;
    cmd.process_group(0);
}

#[cfg(not(unix))]
fn own_group(_cmd: &mut Command) {}

#[cfg(unix)]
fn kill_group(child: &Child) {
    if let Ok(pid) = libc::pid_t::try_from(child.id()) {
        // SAFETY: a plain syscall; the group id is the child's pid (see `own_group`).
        unsafe {
            libc::killpg(pid, libc::SIGKILL);
        }
    }
}

#[cfg(not(unix))]
fn kill_group(_child: &Child) {}

/// The one streaming run that may be in progress (the GUI runs one comparison at a time).
#[derive(Default)]
pub struct Job {
    child: Mutex<Option<Child>>,
}

impl Job {
    fn slot(&self) -> MutexGuard<'_, Option<Child>> {
        self.child.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Stop the running command and anything it started, if one is running. Returns whether one was.
    pub fn cancel(&self) -> bool {
        let Some(mut child) = self.slot().take() else {
            return false;
        };
        kill_group(&child);
        let _ = child.kill();
        let _ = child.wait();
        true
    }

    /// Run `cmd`, calling `on_event` for every `start`/`result` line, until it exits or is cancelled.
    pub fn run(
        &self,
        mut cmd: Command,
        mut on_event: impl FnMut(Value),
    ) -> Result<Outcome, String> {
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
        own_group(&mut cmd);
        let (stdout, stderr) = {
            let mut slot = self.slot();
            if slot.is_some() {
                return Err("Another comparison is already running".to_string());
            }
            let mut child = cmd.spawn().map_err(|e| {
                format!(
                    "Failed to start Python ({}): {e}",
                    cmd.get_program().to_string_lossy()
                )
            })?;
            let pipes = (child.stdout.take(), child.stderr.take());
            *slot = Some(child);
            pipes
        };
        // Drain stderr on its own thread so a chatty process never blocks on a full pipe.
        let stderr_reader = std::thread::spawn(move || {
            let mut text = String::new();
            if let Some(mut err) = stderr {
                let _ = err.read_to_string(&mut text);
            }
            text
        });
        let (mut done, mut error) = (None, None);
        if let Some(out) = stdout {
            for line in BufReader::new(out).lines() {
                let Ok(line) = line else { break };
                match classify(&line) {
                    Line::Event(v) => on_event(v),
                    Line::Done(v) => done = Some(v),
                    Line::Error(msg) => error = Some(msg),
                    Line::Ignore => {}
                }
            }
        }
        let stderr_text = stderr_reader.join().unwrap_or_default();
        // `cancel` takes the child out of the slot, so an empty slot means the run was stopped.
        let Some(mut child) = self.slot().take() else {
            return Ok(Outcome::Cancelled);
        };
        let status = child
            .wait()
            .map_err(|e| format!("Python did not finish: {e}"))?;
        finish(status.success(), done, error, &stderr_text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    fn sh(script: &str) -> Command {
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c").arg(script);
        cmd
    }

    #[test]
    fn classifies_stream_lines() {
        assert_eq!(
            classify(r#"{"type":"start","method_id":"zscore"}"#),
            Line::Event(json!({"type":"start","method_id":"zscore"}))
        );
        assert_eq!(
            classify(r#"{"type":"done","n_samples":3}"#),
            Line::Done(json!({"type":"done","n_samples":3}))
        );
        assert_eq!(
            classify(r#"{"error":"bad csv"}"#),
            Line::Error("bad csv".into())
        );
        assert_eq!(classify("Traceback (most recent call last):"), Line::Ignore);
        assert_eq!(classify(r#"{"no_type":1}"#), Line::Ignore);
    }

    #[test]
    fn finish_prefers_the_reported_error() {
        assert_eq!(
            finish(false, None, Some("bad csv".into()), ""),
            Err("bad csv".into())
        );
        assert_eq!(
            finish(true, Some(json!({"type":"done"})), None, ""),
            Ok(Outcome::Done(json!({"type":"done"})))
        );
        let err = finish(false, None, None, "a\nb\nValueError: boom").unwrap_err();
        assert!(err.ends_with("ValueError: boom"), "{err}");
    }

    #[test]
    fn forwards_each_event_and_returns_the_done_line() {
        let job = Job::default();
        let script = r#"echo '{"type":"start","index":0}'; echo '{"type":"result","index":0}'; echo '{"type":"done","n":1}'"#;
        let mut seen = Vec::new();
        let out = job.run(sh(script), |v| seen.push(v)).unwrap();
        assert_eq!(out, Outcome::Done(json!({"type":"done","n":1})));
        assert_eq!(
            seen,
            vec![
                json!({"type":"start","index":0}),
                json!({"type":"result","index":0})
            ]
        );
        assert!(!job.cancel(), "nothing is left running");
    }

    #[test]
    fn reports_errors_printed_by_the_engine() {
        let job = Job::default();
        let out = job.run(
            sh(r#"echo '{"error":"No numeric feature columns"}'; exit 1"#),
            |_| {},
        );
        assert_eq!(out, Err("No numeric feature columns".into()));
    }

    #[test]
    fn reports_a_crash_with_the_end_of_stderr() {
        let job = Job::default();
        let out = job.run(
            sh("echo 'Traceback' >&2; echo 'KeyError: x' >&2; exit 1"),
            |_| {},
        );
        let err = out.unwrap_err();
        assert!(err.contains("KeyError: x"), "{err}");
    }

    #[test]
    fn cancel_stops_a_running_command_at_once() {
        let job = Arc::new(Job::default());
        let runner = Arc::clone(&job);
        let started = Instant::now();
        let handle = std::thread::spawn(move || {
            runner.run(sh(r#"echo '{"type":"start","index":0}'; sleep 30"#), |_| {})
        });
        // Wait until the command is running, then stop it.
        while job.slot().is_none() {
            std::thread::sleep(Duration::from_millis(5));
        }
        std::thread::sleep(Duration::from_millis(50));
        assert!(job.cancel());
        assert_eq!(handle.join().unwrap(), Ok(Outcome::Cancelled));
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn refuses_a_second_run_while_one_is_in_progress() {
        let job = Arc::new(Job::default());
        let runner = Arc::clone(&job);
        let handle = std::thread::spawn(move || runner.run(sh("sleep 30"), |_| {}));
        while job.slot().is_none() {
            std::thread::sleep(Duration::from_millis(5));
        }
        let second = job.run(sh("true"), |_| {});
        assert_eq!(second, Err("Another comparison is already running".into()));
        job.cancel();
        assert_eq!(handle.join().unwrap(), Ok(Outcome::Cancelled));
    }

    /// The real engine through the bridge, when the development Python environment exists
    /// (`make setup-py`); skipped otherwise, e.g. in the Rust-only CI job.
    fn real_engine() -> Option<crate::python_bridge::BridgeConfig> {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()?
            .to_path_buf();
        let python = root.join(".venv").join("bin").join("python");
        python
            .is_file()
            .then_some(crate::python_bridge::BridgeConfig {
                root,
                python,
                pycache: None,
            })
    }

    fn sample_args(cfg: &crate::python_bridge::BridgeConfig, methods: &[&str]) -> Vec<String> {
        let csv = std::fs::read_dir(cfg.samples_dir())
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.path()))
            .find(|p| p.extension().is_some_and(|x| x == "csv"))
            .unwrap();
        let ids: Vec<String> = methods.iter().map(|m| m.to_string()).collect();
        let mut args =
            crate::python_bridge::compare_args(&csv.to_string_lossy(), &ids, 0.0, 0.3, &json!({}));
        args.push("--stream".into());
        args
    }

    #[test]
    fn streams_the_real_engine() {
        let Some(cfg) = real_engine() else { return };
        let job = Job::default();
        let mut events = Vec::new();
        let out = job
            .run(
                cfg.command("compare", &sample_args(&cfg, &["zscore", "mad"])),
                |v| events.push(v),
            )
            .unwrap();
        let types: Vec<_> = events
            .iter()
            .map(|e| e["type"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(types, ["start", "result", "start", "result"]);
        assert_eq!(events[1]["result"]["method_id"], "zscore");
        let Outcome::Done(summary) = out else {
            panic!("not done")
        };
        assert_eq!(summary["n_samples"], 10_000);
    }

    #[test]
    fn cancels_the_real_engine_half_way() {
        let Some(cfg) = real_engine() else { return };
        let job = Arc::new(Job::default());
        let runner = Arc::clone(&job);
        let cmd = cfg.command("compare", &sample_args(&cfg, &[]));
        let (tx, rx) = std::sync::mpsc::channel();
        let handle = std::thread::spawn(move || {
            runner.run(cmd, move |v| {
                let _ = tx.send(v);
            })
        });
        // Cancel as soon as the first method has finished.
        let first_result = rx
            .iter()
            .find(|e| e["type"] == "result")
            .expect("a result before the end");
        assert_eq!(first_result["index"], 0);
        let started = Instant::now();
        assert!(job.cancel());
        assert_eq!(handle.join().unwrap(), Ok(Outcome::Cancelled));
        assert!(started.elapsed() < Duration::from_secs(5));
        let results = rx.try_iter().filter(|e| e["type"] == "result").count();
        assert!(
            results < 19,
            "the run went on after cancel: {results} more results"
        );
    }

    #[test]
    fn missing_program_is_reported() {
        let job = Job::default();
        let err = job
            .run(Command::new("/nonexistent/python"), |_| {})
            .unwrap_err();
        assert!(err.starts_with("Failed to start Python"), "{err}");
    }
}
