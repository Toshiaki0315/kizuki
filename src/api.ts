import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { StreamEvent } from "./lib/progress";
import { isStreamEvent } from "./lib/progress";
import { PROJECT_EXTENSION } from "./lib/project";
import type { ComparisonResult, MethodMetadata, PythonStatus, SampleFile, Series } from "./types";

/** Summary printed when `compare --stream` finishes (the results came as events), or a cancelled run. */
export type StreamSummary = Omit<ComparisonResult, "results"> | { cancelled: true };

export type MenuGroup = "export" | "project";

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
};
