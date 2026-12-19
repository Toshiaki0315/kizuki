import type { ReportKind } from "./report";

/** What a File menu item asks the page to do (ids come from src-tauri/src/menu.rs). */
export type MenuAction =
  | { kind: "open" }
  | { kind: "openProject" }
  | { kind: "saveProject" }
  | { kind: "settings" }
  | { kind: "export"; report: ReportKind };

const EXPORTS: Record<string, ReportKind> = {
  "export-html": "html",
  "export-summary": "summary",
  "export-points": "points",
};

export function menuAction(id: unknown): MenuAction | null {
  if (id === "open-csv") return { kind: "open" };
  if (id === "open-settings") return { kind: "settings" };
  if (id === "open-project") return { kind: "openProject" };
  if (id === "save-project") return { kind: "saveProject" };
  if (typeof id === "string" && id in EXPORTS) return { kind: "export", report: EXPORTS[id] };
  return null;
}
