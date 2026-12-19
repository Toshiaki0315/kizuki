import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { ComparisonResult, MethodMetadata, PythonStatus, SampleFile, Series } from "./types";

/** Typed wrappers around the Rust commands in src-tauri/src/lib.rs. Rejections carry a readable message. */
export const api = {
  pythonStatus: () => invoke<PythonStatus>("python_status"),
  listMethods: () => invoke<MethodMetadata[]>("list_methods"),
  listSamples: () => invoke<SampleFile[]>("list_samples"),
  loadSeries: (path: string) => invoke<Series>("load_series", { path }),
  compare: (path: string, methodIds: string[], trainRatio: number, params: Record<string, unknown>, trainStart = 0) =>
    invoke<ComparisonResult>("compare", { path, methodIds, trainStart, trainRatio, params }),
  pickCsv: async (): Promise<string | null> => {
    const picked = await open({ multiple: false, directory: false, filters: [{ name: "CSV", extensions: ["csv"] }] });
    return typeof picked === "string" ? picked : null;
  },
  pickSavePath: (defaultPath: string, extension: "csv" | "html") =>
    save({ defaultPath, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] }),
  saveReport: (path: string, contents: string) => invoke<void>("save_report", { path, contents }),
  /** File menu clicks; the payload is the item's action id (see src-tauri/src/menu.rs). */
  onMenu: (handler: (id: unknown) => void): Promise<UnlistenFn> => listen<unknown>("menu", (e) => handler(e.payload)),
  setExportMenuEnabled: (enabled: boolean) => invoke<void>("set_export_menu_enabled", { enabled }),
};
