import type { Locale, MethodResult } from "../types";
import { ProjectError, projectFrom, withoutLabels, type ProjectFile } from "./project";
import { markWork, type Work } from "./unsaved";

/**
 * Unsaved work is also written to a recovery folder (src-tauri/src/recovery.rs), so that it can be
 * offered back on the next launch when the app ends without asking: macOS quitting it from the
 * Dock, logging out or shutting down, a force quit or a crash.
 */

/** What was last written to the recovery folder: the settings, and each result by identity. */
export interface RecoveryMark {
  csvPath: string | null;
  settings: string;
  results: Readonly<Record<string, MethodResult>>;
}

export function written(work: Work): RecoveryMark {
  const { csvPath, settings } = markWork(work);
  return { csvPath, settings, results: { ...work.results } };
}

/**
 * What to do with the recovery folder now. `last` is what was last written (null: nothing of
 * ours is there); `unsaved` whether the work differs from the last save. The settings are small
 * and always rewritten; a result is large and written only when its method ran again.
 */
export type RecoveryPlan = { kind: "none" } | { kind: "clear" } | { kind: "write"; results: string[]; removed: string[] };

export function recoveryPlan(last: RecoveryMark | null, unsaved: boolean, work: Work): RecoveryPlan {
  if (!unsaved) return last ? { kind: "clear" } : { kind: "none" };
  const before = last?.results ?? {};
  const results = Object.keys(work.results).filter((id) => work.results[id] !== before[id]);
  const removed = Object.keys(before).filter((id) => !(id in work.results));
  const now = markWork(work);
  const same = last && now.csvPath === last.csvPath && now.settings === last.settings;
  if (same && results.length === 0 && removed.length === 0) return { kind: "none" };
  return { kind: "write", results, removed };
}

/** The settings part: the project without its results, naming the results kept beside it. */
export function recoveryWork(project: ProjectFile): string {
  return JSON.stringify({ ...project, results: {}, recovery_results: Object.keys(project.results) });
}

/** One result as kept in the recovery folder (as in a project: without labels). */
export const recoveryResult = (result: MethodResult): string => JSON.stringify(withoutLabels(result));

/** What read_recovery gives back: the settings and the result files found. */
export interface RecoveredParts {
  work: string;
  results: Record<string, string>;
}

/**
 * Put the project back together. Only the results the settings name are used (a file may be
 * left from earlier), and one that cannot be read is skipped rather than losing the rest.
 */
export function assembleRecovery(parts: RecoveredParts): ProjectFile {
  let raw: unknown;
  try {
    raw = JSON.parse(parts.work);
  } catch {
    throw new ProjectError("not JSON");
  }
  const named = isNamed(raw) ? raw.recovery_results.filter((id): id is string => typeof id === "string") : [];
  const results: Record<string, unknown> = {};
  for (const id of named) {
    const text = parts.results[id];
    if (text === undefined) continue;
    try {
      results[id] = JSON.parse(text);
    } catch {
      // Cut short (the app ended while writing it): the other results still come back.
    }
  }
  return projectFrom(typeof raw === "object" && raw !== null ? { ...raw, results } : raw);
}

const isNamed = (v: unknown): v is { recovery_results: unknown[] } =>
  typeof v === "object" && v !== null && Array.isArray((v as { recovery_results?: unknown }).recovery_results);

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
