import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

/** Repository root: the folder with methods/ and samples/. */
export const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PYTHON = process.env.KIZUKI_PYTHON ?? join(ROOT, ".venv", "bin", "python");
export const SAMPLES = join(ROOT, "samples");

type Args = Record<string, unknown>;
type Reply = { value: unknown } | { error: string };

function runPython(module: string, args: string[]): Promise<unknown> {
  return new Promise((ok, fail) => {
    const child = spawn(PYTHON, ["-m", `methods.${module}`, ...args], { cwd: ROOT, env: { ...process.env, PYTHONPATH: ROOT } });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", fail);
    child.on("close", (code) => {
      try {
        const value = JSON.parse(out) as Record<string, unknown>;
        if (typeof value.error === "string") fail(value.error);
        else if (code === 0) ok(value);
        else fail(`Python exited with an error: ${err.trim()}`);
      } catch {
        fail(`Python returned no JSON: ${err.trim()}`);
      }
    });
  });
}

/** Same arguments as compare_args in src-tauri/src/python_bridge.rs. */
function compareArgs(a: Args): string[] {
  const ids = a.methodIds as string[];
  return [
    "--csv", String(a.path),
    ...(ids.length ? ["--methods", ids.join(",")] : []),
    "--train-start", String(a.trainStart),
    "--train-ratio", String(a.trainRatio),
    "--params", JSON.stringify(a.params ?? {}),
    "--no-labels",
  ];
}

/** The command the setup panel offers when Python is missing (as Rust's python_status gives it). */
export const SETUP_COMMAND = 'bash "/Applications/Kizuki.app/Contents/Resources/scripts/setup_python.sh"';

/** Whether a process (or its group, after a kill) is still running. */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stands in for the Rust side (src-tauri/src/lib.rs) during E2E tests. Dialogs answer with
 * the paths a test sets beforehand; saved files go to the test's own output folder.
 */
export class Backend {
  /** Path the next open dialog returns (null = the user cancels). */
  nextOpen: string | null = null;
  /** Path the next save dialog returns. */
  nextSave: string | null = null;
  readonly menuEnabled: Record<string, boolean> = {};
  /** Answer of the next message dialog: a button label (null = the dialog is closed, i.e. cancel). */
  nextMessage: string | null = null;
  /** Message dialogs shown so far (their text). */
  readonly messages: string[] = [];
  /** What the page last told Rust: is there unsaved work? */
  unsaved = false;
  /** The recovery folder (recovery.rs); it outlives a reload, as the folder outlives the app. */
  recoveryWork: string | null = null;
  recoveryResults: Record<string, string> = {};
  /** Every write to the recovery folder: which part, and how many characters. */
  recoveryWrites: { part: string; size: number }[] = [];
  /** Close / quit requests the page let through (leave.rs). */
  readonly left: string[] = [];
  /** Pause before forwarding each progress event, to make a run slow enough to cancel. */
  streamDelayMs = 0;
  /** What `python_status` reports: set to a reason to act as a Mac without the Python environment. */
  pythonMissing: string | null = null;
  /** How many times the page asked for python_status. */
  pythonChecks = 0;
  /** Process ids of every Python run started for compare_stream. */
  readonly streamPids: number[] = [];
  private running: ChildProcess | null = null;
  private streaming = false;
  private cancelled = false;

  constructor(readonly outDir: string) {
    mkdirSync(outDir, { recursive: true });
  }

  async invoke(cmd: string, args: Args, page: Page): Promise<Reply> {
    try {
      return { value: await this.handle(cmd, args, page) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }

  private async handle(cmd: string, a: Args, page: Page): Promise<unknown> {
    switch (cmd) {
      case "python_status":
        this.pythonChecks += 1;
        return this.pythonMissing === null
          ? { ready: true, python: PYTHON, version: "test", message: null, setup_command: "" }
          : { ready: false, python: "python-env/bin/python", version: null, message: this.pythonMissing, setup_command: SETUP_COMMAND };
      case "list_methods":
        return runPython("run_method", ["--list"]);
      case "list_samples":
        return readdirSync(SAMPLES)
          .filter((f) => f.toLowerCase().endsWith(".csv"))
          .sort()
          .map((file_name) => {
            const stem = file_name.replace(/\.csv$/i, "");
            const [machine, kind = ""] = stem.split(/-(.*)/s);
            return { path: join(SAMPLES, file_name), file_name, machine, kind };
          });
      case "load_series":
        return runPython("data_loader", ["--csv", String(a.path)]);
      case "compare":
        return runPython("compare", compareArgs(a));
      case "compare_stream":
        return this.compareStream(a, page);
      case "cancel_compare":
        return this.cancel();
      case "save_report":
      case "save_project":
        writeFileSync(String(a.path), String(a.contents));
        return null;
      case "read_project":
        return readFileSync(String(a.path), "utf8");
      case "set_menu_enabled":
        this.menuEnabled[String(a.group)] = Boolean(a.enabled);
        return null;
      case "plugin:dialog|open":
        return this.nextOpen;
      case "plugin:dialog|save":
        return this.nextSave;
      case "plugin:dialog|message":
        this.messages.push(String(a.message));
        return this.nextMessage ?? "Cancel";
      case "save_recovery_work":
        this.recoveryWork = String(a.contents);
        this.recoveryWrites.push({ part: "work", size: this.recoveryWork.length });
        return null;
      case "save_recovery_result":
        this.recoveryResults[String(a.methodId)] = String(a.contents);
        this.recoveryWrites.push({ part: String(a.methodId), size: String(a.contents).length });
        return null;
      case "remove_recovery_result":
        delete this.recoveryResults[String(a.methodId)];
        return null;
      case "read_recovery":
        return this.recovery;
      case "clear_recovery":
        this.recoveryWork = null;
        this.recoveryResults = {};
        return null;
      case "set_unsaved":
        this.unsaved = Boolean(a.value);
        return null;
      case "leave":
        this.unsaved = false;
        this.left.push(String(a.request));
        return null;
      default:
        throw new Error(`Unexpected command in E2E test: ${cmd}`);
    }
  }

  private compareStream(a: Args, page: Page): Promise<unknown> {
    const child = spawn(PYTHON, ["-m", "methods.compare", ...compareArgs(a), "--stream"], {
      cwd: ROOT,
      env: { ...process.env, PYTHONPATH: ROOT },
      detached: true, // own process group, as in src-tauri/src/stream.rs
    });
    this.running = child;
    if (child.pid) this.streamPids.push(child.pid);
    this.streaming = true;
    this.cancelled = false;
    let done: unknown = null;
    let error: string | null = null;
    // Events are sent in order: each waits for the one before it.
    let sending = Promise.resolve();
    createInterface({ input: child.stdout! }).on("line", (line) => {
      let value: Record<string, unknown>;
      try {
        value = JSON.parse(line);
      } catch {
        return;
      }
      if (typeof value.error === "string") error = value.error;
      else if (value.type === "done") done = value;
      else sending = sending.then(() => this.forward(page, line)).catch(() => undefined);
    });
    return new Promise((ok, fail) => {
      child.on("close", async () => {
        await sending;
        this.running = null;
        this.streaming = false;
        if (this.cancelled) ok({ cancelled: true });
        else if (error) fail(error);
        else if (done) ok(done);
        else fail("Python exited with an error");
      });
    });
  }

  /**
   * Events still waiting when the run is cancelled are dropped, as after a kill. The event goes
   * to the page as its JSON text: Playwright would otherwise copy a large result (1M scores)
   * value by value, which runs Node out of memory.
   */
  private async forward(page: Page, line: string): Promise<void> {
    if (this.streamDelayMs) await new Promise((r) => setTimeout(r, this.streamDelayMs));
    if (this.cancelled) return;
    await page.evaluate(([e, text]) => window.__kizukiEmit(e, JSON.parse(text)), ["compare-progress", line] as const);
  }

  private cancel(): boolean {
    if (!this.streaming) return false;
    this.cancelled = true;
    this.killRunning();
    return true;
  }

  /** Send a menu click to the page, as the Rust side does. */
  menu(page: Page, action: string): Promise<void> {
    return page.evaluate((id) => window.__kizukiEmit("menu", id), action);
  }

  /** Close the window or quit while the page reported unsaved work, as the Rust side does. */
  /** What read_recovery gives the page: nothing without the settings part. */
  get recovery(): { work: string; results: Record<string, string> } | null {
    return this.recoveryWork === null ? null : { work: this.recoveryWork, results: { ...this.recoveryResults } };
  }

  requestLeave(page: Page, request: "close" | "quit"): Promise<void> {
    return page.evaluate((r) => window.__kizukiEmit("leave-requested", r), request);
  }

  dispose(): void {
    this.killRunning();
  }

  /** Python may have ended already, with its last events still on their way to the page. */
  private killRunning(): void {
    const pid = this.running?.pid;
    if (!pid) return;
    try {
      process.kill(-pid, "SIGKILL");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
    }
  }
}
