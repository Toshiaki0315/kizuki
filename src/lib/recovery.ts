import type { Locale } from "../types";
import type { ProjectFile } from "./project";
import { markWork, type Work, type WorkMark } from "./unsaved";

/**
 * Unsaved work is also written to a recovery file (src-tauri/src/recovery.rs), so that it can be
 * offered back on the next launch when the app ends without asking: macOS quitting it from the
 * Dock, logging out or shutting down, a force quit or a crash.
 */

export type RecoveryAction = "write" | "clear" | "none";

/**
 * What to do with the recovery file now. `written` is the work last written to it (null when
 * there is no file of ours); `unsaved` whether the work differs from the last save.
 */
export function recoveryAction(written: WorkMark | null, unsaved: boolean, work: Work): RecoveryAction {
  if (!unsaved) return written ? "clear" : "none";
  if (!written) return "write";
  const now = markWork(work);
  const same = now.csvPath === written.csvPath && now.settings === written.settings && now.results === written.results;
  return same ? "none" : "write";
}

export interface RecoveryLabels {
  restore: string;
  discard: string;
}

/** The answer of "restore the unsaved work?": the clicked button's label, or Ok / Cancel. */
export function recoveryChoice(answer: unknown, labels: RecoveryLabels): "restore" | "discard" {
  return answer === labels.restore || answer === "Ok" ? "restore" : "discard";
}

/** What the restore question names: the data and when the work was last kept. */
export function recoverySummary(project: ProjectFile, locale: Locale): { name: string; time: string } {
  const at = new Date(project.saved_at);
  const time = Number.isNaN(at.getTime())
    ? "—"
    : at.toLocaleString(locale === "ja" ? "ja-JP" : "en-US", { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
  return { name: project.data.file_name, time };
}
