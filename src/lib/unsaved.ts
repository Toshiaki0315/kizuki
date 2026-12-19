import type { ThresholdOverrides } from "./derive";
import type { DetectLevel } from "./evaluation";
import type { TrainPercents } from "./train";
import type { MethodResult } from "../types";

/** The parts of the app state a project keeps: what is lost if something else is opened unsaved. */
export interface Work {
  csvPath: string | null;
  train: TrainPercents;
  truthOnset: number | null;
  evalLevel: DetectLevel;
  params: Record<string, Record<string, unknown>>;
  overrides: ThresholdOverrides;
  results: Record<string, MethodResult>;
}

/**
 * A cheap fingerprint of the work, taken when it was last loaded, saved or opened. The settings
 * are small and compared by value; results are large and compared by identity (a new run replaces
 * the object, it never edits it).
 */
export interface WorkMark {
  csvPath: string | null;
  settings: string;
  results: Record<string, MethodResult>;
}

export function markWork(w: Work): WorkMark {
  const settings = JSON.stringify([w.train.start, w.train.end, w.truthOnset, w.evalLevel, w.params, w.overrides]);
  return { csvPath: w.csvPath, settings, results: w.results };
}

const isEmpty = (o: object) => Object.keys(o).length === 0;

/** Whether opening something else (or quitting) now would lose work that is not in a project. */
export function hasUnsavedWork(saved: WorkMark | null, w: Work): boolean {
  if (!saved || w.csvPath === null) return false;
  const now = markWork(w);
  const sameResults = now.results === saved.results || (isEmpty(now.results) && isEmpty(saved.results));
  return now.csvPath !== saved.csvPath || now.settings !== saved.settings || !sameResults;
}

export type LeaveChoice = "save" | "discard" | "cancel";

export interface LeaveLabels {
  save: string;
  discard: string;
  cancel: string;
}

/** The answer of the "save changes?" dialog: the clicked button's label, or Yes / No / Cancel. */
export function leaveChoice(answer: unknown, labels: LeaveLabels): LeaveChoice {
  if (answer === "Yes" || answer === labels.save) return "save";
  if (answer === "No" || answer === labels.discard) return "discard";
  return "cancel";
}
