import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { message, open, save } from "@tauri-apps/plugin-dialog";
import type { StreamEvent } from "./lib/progress";
import type { RecoveredParts } from "./lib/recovery";
import { isStreamEvent } from "./lib/progress";
import { PROJECT_EXTENSION } from "./lib/project";
import type { ComparisonResult, MethodMetadata, PythonStatus, SampleFile, Series } from "./types";

/** Summary printed when `compare --stream` finishes (the results came as events), or a cancelled run. */
export type StreamSummary = Omit<ComparisonResult, "results"> | { cancelled: true };

export type MenuGroup = "export" | "project";

/** What the user asked for while work was unsaved (src-tauri/src/leave.rs). */
export type LeaveRequest = "close" | "quit";

/** Typed wrappers around the Rust commands in src-tauri/src/lib.rs. Rejections carry a readable message. */
export const api = {
  pythonStatus: () => invoke<PythonStatus>("python_status"),
  listMethods: () => invoke<MethodMetadata[]>("list_methods"),
  listSamples: () => invoke<SampleFile[]>("list_samples"),
  loadSeries: (path: string) => invoke<Series>("load_series", { path }),
  compare: (path: string, methodIds: string[], trainRatio: number, params: Record<string, unknown>, trainStart = 0) =>
    invoke<ComparisonResult>("compare", { path, methodIds, trainStart, trainRatio, params }),
  /** Run methods one after another, reporting each through `onEvent`; `cancelCompare` stops it. */
  compareStream: async (
    path: string,
    methodIds: string[],
    trainRatio: number,
    params: Record<string, unknown>,
    trainStart: number,
    onEvent: (e: StreamEvent) => void,
  ): Promise<StreamSummary> => {
    const unlisten = await listen<unknown>("compare-progress", (e) => {
      if (isStreamEvent(e.payload)) onEvent(e.payload);
    });
    try {
      return await invoke<StreamSummary>("compare_stream", { path, methodIds, trainStart, trainRatio, params });
    } finally {
      unlisten();
    }
  },
  cancelCompare: () => invoke<boolean>("cancel_compare"),
  pickCsv: async (): Promise<string | null> => {
    const picked = await open({ multiple: false, directory: false, filters: [{ name: "CSV", extensions: ["csv"] }] });
    return typeof picked === "string" ? picked : null;
  },
  pickSavePath: (defaultPath: string, extension: "csv" | "html") =>
    save({ defaultPath, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] }),
  saveReport: (path: string, contents: string) => invoke<void>("save_report", { path, contents }),
  pickProject: async (filterName: string): Promise<string | null> => {
    const picked = await open({ multiple: false, directory: false, filters: [{ name: filterName, extensions: [PROJECT_EXTENSION] }] });
    return typeof picked === "string" ? picked : null;
  },
  pickProjectSavePath: (defaultPath: string, filterName: string) =>
    save({ defaultPath, filters: [{ name: filterName, extensions: [PROJECT_EXTENSION] }] }),
  saveProject: (path: string, contents: string) => invoke<void>("save_project", { path, contents }),
  readProject: (path: string) => invoke<string>("read_project", { path }),
  /** File menu clicks; the payload is the item's action id (see src-tauri/src/menu.rs). */
  onMenu: (handler: (id: unknown) => void): Promise<UnlistenFn> => listen<unknown>("menu", (e) => handler(e.payload)),
  setMenuEnabled: (group: MenuGroup, enabled: boolean) => invoke<void>("set_menu_enabled", { group, enabled }),
  /** Tell Rust whether closing the window or quitting should ask about unsaved work first. */
  setUnsaved: (value: boolean) => invoke<void>("set_unsaved", { value }),
  /** Close or quit was held back because of unsaved work: decide, then call `leave`. */
  onLeaveRequested: (handler: (request: LeaveRequest) => void): Promise<UnlistenFn> =>
    listen<unknown>("leave-requested", (e) => {
      if (e.payload === "close" || e.payload === "quit") handler(e.payload);
    }),
  leave: (request: LeaveRequest) => invoke<void>("leave", { request }),
  /** Recovery folder (src-tauri/src/recovery.rs): the unsaved work, offered back on the next launch. */
  saveRecoveryWork: (contents: string) => invoke<void>("save_recovery_work", { contents }),
  saveRecoveryResult: (methodId: string, contents: string) => invoke<void>("save_recovery_result", { methodId, contents }),
  removeRecoveryResult: (methodId: string) => invoke<void>("remove_recovery_result", { methodId }),
  readRecovery: () => invoke<RecoveredParts | null>("read_recovery"),
  clearRecovery: () => invoke<void>("clear_recovery"),
  /** "Restore the unsaved work?": restore is the default button; resolves to the clicked label. */
  askRecover: (text: string, title: string, labels: { restore: string; discard: string }) =>
    message(text, { title, kind: "info", buttons: { ok: labels.restore, cancel: labels.discard } }),
  /** "Save changes?" with three buttons; resolves to the clicked button's label (or Yes / No / Cancel). */
  askUnsaved: (text: string, title: string, labels: { save: string; discard: string; cancel: string }) =>
    message(text, { title, kind: "warning", buttons: { yes: labels.save, no: labels.discard, cancel: labels.cancel } }),
};
