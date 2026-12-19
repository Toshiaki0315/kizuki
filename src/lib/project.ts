import type { ThresholdOverrides } from "./derive";
import type { DetectLevel } from "./evaluation";
import { evaluate } from "./thresholds";
import type { TrainPercents } from "./train";
import type { MethodResult, MethodResultOk, SampleFile, Series } from "../types";

export const PROJECT_FORMAT = "kizuki-project";
/**
 * 2: results are saved without their per-point labels (worked out again from the scores and
 * the applied thresholds), which halves large projects. Version 1 files still open.
 */
export const PROJECT_VERSION = 2;
export const PROJECT_EXTENSION = "kizuki";

export type TrainMode = "auto" | "default" | "manual";

/** What the GUI saves: the settings and results, not the sensor values (the CSV is read again). */
export interface ProjectFile {
  format: typeof PROJECT_FORMAT;
  version: number;
  saved_at: string;
  data: { path: string; file_name: string; n_samples: number; feature_columns: string[] };
  train: TrainPercents & { mode: TrainMode };
  truth: { onset: number | null };
  eval_level: DetectLevel;
  active: string | null;
  params: Record<string, Record<string, unknown>>;
  overrides: ThresholdOverrides;
  /** Saved without `labels`; `parseProject` restores them. */
  results: Record<string, MethodResult>;
}

export interface ProjectInput {
  csvPath: string;
  series: Series;
  train: TrainPercents;
  trainMode: TrainMode;
  truthOnset: number | null;
  evalLevel: DetectLevel;
  active: string | null;
  params: Record<string, Record<string, unknown>>;
  overrides: ThresholdOverrides;
  results: Record<string, MethodResult>;
  savedAt: Date;
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** A result as saved: the labels follow from the scores and thresholds, so they are left out. */
function withoutLabels(r: MethodResult): MethodResult {
  if (r.status !== "ok") return r;
  const { labels: _labels, ...rest } = r;
  return rest as MethodResult;
}

/** Labels from the scores with the thresholds the engine applied (the same rule as the engine). */
function withLabels(r: MethodResult): MethodResult {
  if (r.status !== "ok" || Array.isArray(r.labels)) return r;
  const { warning_threshold: w, anomaly_threshold: a } = r.applied_thresholds;
  return { ...(r as MethodResultOk), labels: evaluate(r.scores, w, a).labels };
}

export function buildProject(p: ProjectInput): ProjectFile {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    saved_at: p.savedAt.toISOString(),
    data: {
      path: p.csvPath,
      file_name: fileName(p.csvPath),
      n_samples: p.series.n_samples,
      feature_columns: p.series.feature_columns,
    },
    train: { ...p.train, mode: p.trainMode },
    truth: { onset: p.truthOnset },
    eval_level: p.evalLevel,
    active: p.active,
    params: p.params,
    overrides: p.overrides,
    results: Object.fromEntries(Object.entries(p.results).map(([id, r]) => [id, withoutLabels(r)])),
  };
}

/** A project file that cannot be opened; the message is shown to the user. */
export class ProjectError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function objectsOf<T>(v: unknown, keep: (key: string, value: Obj) => boolean): Record<string, T> {
  if (!isObj(v)) return {};
  return Object.fromEntries(Object.entries(v).filter(([k, x]) => isObj(x) && keep(k, x))) as Record<string, T>;
}

function isThresholds(v: Obj): boolean {
  return typeof v.warning_threshold === "number" && typeof v.anomaly_threshold === "number";
}

function isResult(key: string, v: Obj): boolean {
  if (v.method_id !== key) return false;
  if (v.status === "error") return typeof v.error === "string";
  return v.status === "ok" && Array.isArray(v.scores) && isObj(v.applied_thresholds) && isObj(v.auto_thresholds);
}

/** Read a project file, keeping only well-formed parts; throws ProjectError when it cannot be used at all. */
export function parseProject(text: string): ProjectFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ProjectError("not JSON");
  }
  if (!isObj(raw) || raw.format !== PROJECT_FORMAT) throw new ProjectError("not a Kizuki project");
  if (typeof raw.version !== "number" || raw.version > PROJECT_VERSION) throw new ProjectError(`unsupported version ${String(raw.version)}`);
  const data = isObj(raw.data) ? raw.data : {};
  if (typeof data.path !== "string" || !data.path) throw new ProjectError("no data file");

  const train = isObj(raw.train) ? raw.train : {};
  const start = clamp(num(train.start, 0), 0, 94);
  const end = clamp(num(train.end, 30), start + 5, 99);
  const mode = train.mode === "auto" || train.mode === "default" || train.mode === "manual" ? train.mode : "manual";
  const truth = isObj(raw.truth) ? raw.truth : {};
  const onset = typeof truth.onset === "number" && Number.isInteger(truth.onset) && truth.onset >= 0 ? truth.onset : null;
  return {
    format: PROJECT_FORMAT,
    version: raw.version,
    saved_at: typeof raw.saved_at === "string" ? raw.saved_at : "",
    data: {
      path: data.path,
      file_name: typeof data.file_name === "string" ? data.file_name : fileName(data.path),
      n_samples: num(data.n_samples, 0),
      feature_columns: Array.isArray(data.feature_columns) ? data.feature_columns.map(String) : [],
    },
    train: { start, end, mode },
    truth: { onset },
    eval_level: raw.eval_level === "anomaly" ? "anomaly" : "warning",
    active: typeof raw.active === "string" ? raw.active : null,
    params: objectsOf(raw.params, () => true),
    overrides: objectsOf(raw.overrides, (_k, v) => isThresholds(v)),
    results: Object.fromEntries(
      Object.entries(objectsOf<MethodResult>(raw.results, isResult)).map(([id, r]) => [id, withLabels(r)]),
    ),
  };
}

/** True when the CSV read now has the same shape as when the project was saved (results still fit). */
export function matchesSeries(p: ProjectFile, series: Series): boolean {
  const cols = p.data.feature_columns;
  return p.data.n_samples === series.n_samples && cols.length === series.feature_columns.length && cols.every((c, i) => c === series.feature_columns[i]);
}

/** Where to look for the CSV: where it was saved, then a bundled sample with the same name (the app may have moved). */
export function candidatePaths(p: ProjectFile, samples: ReadonlyArray<SampleFile>): string[] {
  const name = p.data.file_name.normalize("NFC");
  const sample = samples.find((s) => s.file_name.normalize("NFC") === name);
  return sample && sample.path !== p.data.path ? [p.data.path, sample.path] : [p.data.path];
}

export function defaultProjectName(csvPath: string): string {
  return `${fileName(csvPath).replace(/\.csv$/i, "").replace(/[\\/:*?"<>|]/g, "_")}.${PROJECT_EXTENSION}`;
}
