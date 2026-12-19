import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The calls into Tauri's dialogs and commands: what the native dialogs are given. How macOS then
 * draws them is checked by hand (see TASKS.md); this pins down what the app asks for.
 */
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  message: vi.fn(),
  open: vi.fn(),
  save: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ message: mocks.message, open: mocks.open, save: mocks.save }));

const { api } = await import("../api");

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset();
});

describe("unsaved-work dialog", () => {
  it("puts Save first (the default button, pressed by Return), then Don't Save, then Cancel", async () => {
    mocks.message.mockResolvedValue("保存しない");
    const labels = { save: "保存…", discard: "保存しない", cancel: "キャンセル" };
    await expect(api.askUnsaved("変更が保存されていません", "Kizuki", labels)).resolves.toBe("保存しない");
    expect(mocks.message).toHaveBeenCalledWith("変更が保存されていません", {
      title: "Kizuki",
      kind: "warning",
      buttons: { yes: "保存…", no: "保存しない", cancel: "キャンセル" },
    });
  });
});

describe("recovery", () => {
  it("offers restoring first (the default button), and not restoring as the cancel button", async () => {
    mocks.message.mockResolvedValue("復元する");
    await expect(api.askRecover("前回の作業を復元しますか？", "Kizuki", { restore: "復元する", discard: "復元しない" })).resolves.toBe("復元する");
    expect(mocks.message).toHaveBeenCalledWith("前回の作業を復元しますか？", {
      title: "Kizuki",
      kind: "info",
      buttons: { ok: "復元する", cancel: "復元しない" },
    });
  });

  it("writes the parts, reads and clears the recovery folder through Rust", async () => {
    const parts = { work: "{}", results: { zscore: "{}" } };
    mocks.invoke.mockResolvedValue(undefined);
    mocks.invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValueOnce(parts);
    await api.saveRecoveryWork("{}");
    await api.saveRecoveryResult("zscore", "{}");
    await api.removeRecoveryResult("iqr");
    await expect(api.readRecovery()).resolves.toEqual(parts);
    await api.clearRecovery();
    expect(mocks.invoke.mock.calls).toEqual([
      ["save_recovery_work", { contents: "{}" }],
      ["save_recovery_result", { methodId: "zscore", contents: "{}" }],
      ["remove_recovery_result", { methodId: "iqr" }],
      ["read_recovery"],
      ["clear_recovery"],
    ]);
  });
});

describe("file dialogs", () => {
  it("open CSV files only, one at a time", async () => {
    mocks.open.mockResolvedValue("/data/a.csv");
    await expect(api.pickCsv()).resolves.toBe("/data/a.csv");
    expect(mocks.open).toHaveBeenCalledWith({ multiple: false, directory: false, filters: [{ name: "CSV", extensions: ["csv"] }] });
  });

  it("treat a cancelled or multiple choice as nothing chosen", async () => {
    mocks.open.mockResolvedValueOnce(null).mockResolvedValueOnce(["/a.csv", "/b.csv"]);
    await expect(api.pickCsv()).resolves.toBeNull();
    await expect(api.pickProject("Kizuki プロジェクト")).resolves.toBeNull();
  });

  it("open and save projects with the .kizuki extension under the given name", async () => {
    mocks.open.mockResolvedValue("/w/p.kizuki");
    mocks.save.mockResolvedValue("/w/q.kizuki");
    await expect(api.pickProject("Kizuki プロジェクト")).resolves.toBe("/w/p.kizuki");
    expect(mocks.open).toHaveBeenCalledWith({
      multiple: false,
      directory: false,
      filters: [{ name: "Kizuki プロジェクト", extensions: ["kizuki"] }],
    });
    await expect(api.pickProjectSavePath("ポンプ-温度.kizuki", "Kizuki プロジェクト")).resolves.toBe("/w/q.kizuki");
    expect(mocks.save).toHaveBeenCalledWith({ defaultPath: "ポンプ-温度.kizuki", filters: [{ name: "Kizuki プロジェクト", extensions: ["kizuki"] }] });
  });

  it("save reports with their own extension and suggested name", async () => {
    await api.pickSavePath("kizuki-report.html", "html");
    await api.pickSavePath("kizuki-summary.csv", "csv");
    expect(mocks.save.mock.calls).toEqual([
      [{ defaultPath: "kizuki-report.html", filters: [{ name: "HTML", extensions: ["html"] }] }],
      [{ defaultPath: "kizuki-summary.csv", filters: [{ name: "CSV", extensions: ["csv"] }] }],
    ]);
  });
});

describe("leaving the app", () => {
  it("passes on close and quit requests and ignores anything else", async () => {
    let handler: (e: { payload: unknown }) => void = () => undefined;
    mocks.listen.mockImplementation(async (_name: string, h: typeof handler) => {
      handler = h;
      return () => undefined;
    });
    const seen: string[] = [];
    await api.onLeaveRequested((r) => seen.push(r));
    expect(mocks.listen).toHaveBeenCalledWith("leave-requested", expect.any(Function));
    for (const payload of ["close", "quit", "reboot", 1]) handler({ payload });
    expect(seen).toEqual(["close", "quit"]);
  });

  it("tells Rust about unsaved work and the answer", async () => {
    await api.setUnsaved(true);
    await api.leave("quit");
    expect(mocks.invoke.mock.calls).toEqual([
      ["set_unsaved", { value: true }],
      ["leave", { request: "quit" }],
    ]);
  });
});

describe("streamed runs", () => {
  it("forward well-formed progress events only, and stop listening when the run ends", async () => {
    const unlisten = vi.fn();
    let handler: (e: { payload: unknown }) => void = () => undefined;
    mocks.listen.mockImplementation(async (_name: string, h: typeof handler) => {
      handler = h;
      return unlisten;
    });
    mocks.invoke.mockImplementation(async () => {
      handler({ payload: { type: "start", method_id: "zscore", index: 0, total: 1 } });
      handler({ payload: { type: "bogus" } });
      return { n_samples: 3 };
    });
    const events: unknown[] = [];
    await expect(api.compareStream("/a.csv", ["zscore"], 0.3, {}, 0.1, (e) => events.push(e))).resolves.toEqual({ n_samples: 3 });
    expect(mocks.listen).toHaveBeenCalledWith("compare-progress", expect.any(Function));
    expect(mocks.invoke).toHaveBeenCalledWith("compare_stream", { path: "/a.csv", methodIds: ["zscore"], trainStart: 0.1, trainRatio: 0.3, params: {} });
    expect(events).toHaveLength(1);
    expect(unlisten).toHaveBeenCalledOnce();
  });

  it("stop listening when the run fails too", async () => {
    const unlisten = vi.fn();
    mocks.listen.mockResolvedValue(unlisten);
    mocks.invoke.mockRejectedValue("Python exited with an error");
    await expect(api.compareStream("/a.csv", [], 0.3, {}, 0, () => undefined)).rejects.toBe("Python exited with an error");
    expect(unlisten).toHaveBeenCalledOnce();
  });
});
