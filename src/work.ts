import { api, type LeaveRequest } from "./api";
import { t } from "./i18n";
import { pickDefaultSample } from "./lib/derive";
import { hasUnsavedWork, leaveChoice, markWork, type WorkMark } from "./lib/unsaved";
import { assembleRecovery, recoveryChoice, recoveryPlan, recoveryResult, recoverySummary, recoveryWork, written, type RecoveryMark } from "./lib/recovery";
import { buildProject, candidatePaths, defaultProjectName, matchesSeries, parseProject, type ProjectFile } from "./lib/project";
import type { Series } from "./types";

import { type AppState, defaultMethod, fileName, store, suggestedTrain, withBusy } from "./state";

// --- loading data -------------------------------------------------------------

export /** Check Python first: without it nothing else can load, and the user needs setup instructions. */
async function boot(): Promise<void> {
  await withBusy(t(store.get().locale, "checkingPython"), async () => {
    store.set({ python: await api.pythonStatus() });
  });
  if (store.get().python?.ready) await loadInitialData();
}

/** The samples and methods, then the default sample, then any work the last run left unsaved. */
export async function loadInitialData(): Promise<void> {
  await withBusy(t(store.get().locale, "loadingData"), async () => {
    const [samples, methods] = await Promise.all([api.listSamples(), api.listMethods()]);
    store.set({ samples, methods, active: store.get().active ?? defaultMethod(methods) });
  });
  const first = pickDefaultSample(store.get().samples);
  if (first) await loadCsv(first.path);
  await offerRecovery();
}

export async function loadCsv(path: string): Promise<void> {
  await withBusy(t(store.get().locale, "loadingData"), async () => {
    const series = await api.loadSeries(path);
    store.set({ csvPath: path, series, results: {}, overrides: {}, view: null, truthOnset: null, ...suggestedTrain(series) });
    markSaved();
  });
}

// --- unsaved work -------------------------------------------------------------

/** The work as it was last loaded, saved or opened; anything different is unsaved. */
let savedWork: WorkMark | null = null;
/** What Rust was last told, so that closing the window or quitting asks first (leave.rs). */
let reportedUnsaved = false;

export function markSaved(): void {
  savedWork = markWork(store.get());
  syncUnsaved(store.get());
}

export function syncUnsaved(s: AppState): void {
  const unsaved = hasUnsavedWork(savedWork, s);
  if (unsaved === reportedUnsaved) return;
  reportedUnsaved = unsaved;
  void api.setUnsaved(unsaved).catch(() => undefined);
}

// --- recovery of unsaved work ---------------------------------------------------

/** What was last written to the recovery folder (null: nothing of ours is there). */
let recoveryWritten: RecoveryMark | null = null;
let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
/** Writes and removals run one after another, in the order they were asked for. */
let recoveryQueue: Promise<void> = Promise.resolve();
/**
 * Whether the recovery folder is ours to write and clear. Not before the work left by the last run
 * has been offered back, nor after it could not be restored (its CSV is away): it must stay.
 */
let recoveryReady = false;
/** At most one write per this many ms while the work keeps changing. */
export const RECOVERY_DELAY_MS = 1500;

export function queueRecovery(task: () => Promise<void>): Promise<void> {
  recoveryQueue = recoveryQueue.then(task).catch(() => undefined);
  return recoveryQueue;
}

/** Keep the recovery folder in step with the unsaved work (see src/lib/recovery.ts). */
export function syncRecovery(s: AppState): void {
  if (!recoveryReady) return;
  const plan = recoveryPlan(recoveryWritten, hasUnsavedWork(savedWork, s), s);
  if (plan.kind === "clear") {
    void dropRecovery();
  } else if (plan.kind === "write" && !recoveryTimer) {
    recoveryTimer = setTimeout(writeRecovery, RECOVERY_DELAY_MS);
  }
}

/** Write what changed since the last write: the settings, and the results of methods that ran. */
export function writeRecovery(): void {
  recoveryTimer = null;
  const s = store.get();
  const project = projectOf(s);
  if (!project || !hasUnsavedWork(savedWork, s)) return;
  const plan = recoveryPlan(recoveryWritten, true, s);
  if (plan.kind !== "write") return;
  recoveryWritten = written(s);
  const results = plan.results.map((id) => [id, s.results[id]] as const);
  void queueRecovery(async () => {
    // One result per step, so a run of many large results does not hold up the page at once.
    for (const [id, result] of results) await api.saveRecoveryResult(id, recoveryResult(result));
    for (const id of plan.removed) await api.removeRecoveryResult(id);
    await api.saveRecoveryWork(recoveryWork(project));
  });
}

/** The work was saved, discarded or is being left on purpose: nothing to offer next time. */
export function dropRecovery(): Promise<void> {
  if (recoveryTimer) clearTimeout(recoveryTimer);
  recoveryTimer = null;
  recoveryWritten = null;
  return queueRecovery(() => api.clearRecovery());
}

/** On launch: offer back the work the last run left unsaved (it ended without asking). */
export async function offerRecovery(): Promise<void> {
  const parts = await api.readRecovery().catch(() => null);
  if (!parts) {
    recoveryReady = true;
    return;
  }
  const L = store.get().locale;
  let project: ProjectFile;
  try {
    project = assembleRecovery(parts);
  } catch (e) {
    store.set({ error: t(L, "recoverFailed", { reason: e instanceof Error ? e.message : String(e) }) });
    await dropRecovery();
    recoveryReady = true;
    return;
  }
  const labels = { restore: t(L, "recoverRestore"), discard: t(L, "recoverDiscard") };
  const answer = await api.askRecover(t(L, "recoverMessage", recoverySummary(project, L)), t(L, "recoverTitle"), labels).catch(() => null);
  if (recoveryChoice(answer, labels) === "restore") {
    // Compared with the freshly loaded sample, the restored work counts as unsaved until it is saved.
    const before = markWork(store.get());
    let restored = false;
    await withBusy(t(L, "recovering"), async () => {
      await applyProject(project, t(L, "recovered"));
      savedWork = before;
      // The file holds this very work: saving it now removes the file, a change rewrites it.
      recoveryWritten = written(store.get());
      syncUnsaved(store.get());
      restored = true;
    });
    if (!restored) {
      // Leave the folder alone for the rest of this run, so it is offered again on the next launch.
      store.set({ error: `${store.get().error ?? ""} ${t(L, "recoverKept")}` });
      return;
    }
  } else {
    await dropRecovery();
  }
  recoveryReady = true;
  syncRecovery(store.get());
}

/**
 * Before the work is replaced (another CSV or project) or the app closes: if it is unsaved, ask
 * whether to save it first. True to go on; false when the user cancelled (or the save did not happen).
 */
export async function confirmLeave(): Promise<boolean> {
  const s = store.get();
  if (!hasUnsavedWork(savedWork, s)) return true;
  const L = s.locale;
  const labels = { save: t(L, "unsavedSave"), discard: t(L, "unsavedDiscard"), cancel: t(L, "unsavedCancel") };
  const answer = await api.askUnsaved(t(L, "unsavedMessage"), t(L, "unsavedTitle"), labels).catch(() => "Cancel");
  const choice = leaveChoice(answer, labels);
  if (choice === "save") return saveProject({ whileBusy: true });
  return choice === "discard";
}

// --- projects -------------------------------------------------------------------

/** The work as a project file; null without data. */
export function projectOf(s: AppState): ProjectFile | null {
  if (!s.csvPath || !s.series) return null;
  return buildProject({
    csvPath: s.csvPath,
    series: s.series,
    train: s.train,
    trainMode: s.trainMode,
    truthOnset: s.truthOnset,
    evalLevel: s.evalLevel,
    active: s.active,
    params: s.params,
    overrides: s.overrides,
    results: s.results,
    savedAt: new Date(),
  });
}

/**
 * Save the work as a project; true once it is written. While something is running this is off,
 * except when leaving (`whileBusy`): then what is there so far is saved.
 */
export async function saveProject({ whileBusy = false } = {}): Promise<boolean> {
  const s = store.get();
  if (!s.csvPath || !s.series || (s.busy && !whileBusy)) return false;
  const L = s.locale;
  try {
    const path = await api.pickProjectSavePath(defaultProjectName(s.csvPath), t(L, "projectFilter"));
    if (!path) return false;
    await api.saveProject(path, JSON.stringify(projectOf(s)));
    // What was written is what was read at the start: later edits stay unsaved.
    savedWork = markWork(s);
    store.set({ info: t(L, "saved", { path }), error: null });
    return true;
  } catch (e) {
    store.set({ error: String(e) });
    return false;
  }
}

export async function openProject(): Promise<void> {
  const s = store.get();
  if (s.busy || !s.python?.ready) return;
  const L = s.locale;
  const path = await api.pickProject(t(L, "projectFilter")).catch((e) => {
    store.set({ error: String(e) });
    return null;
  });
  if (!path || !(await confirmLeave())) return;
  await withBusy(t(L, "loadingProject"), async () => {
    const text = await api.readProject(path);
    let project;
    try {
      project = parseProject(text);
    } catch (e) {
      throw new Error(t(L, "projectInvalid", { reason: e instanceof Error ? e.message : String(e) }));
    }
    await applyProject(project, t(L, "projectOpened", { name: fileName(path) }));
    markSaved();
  });
}

/** Bring back the work of a project: read its CSV again and restore the settings and results. */
export async function applyProject(project: ProjectFile, opened: string): Promise<void> {
  const L = store.get().locale;
  let loaded: { csvPath: string; series: Series } | null = null;
  for (const candidate of candidatePaths(project, store.get().samples)) {
    try {
      loaded = { csvPath: candidate, series: await api.loadSeries(candidate) };
      break;
    } catch {
      // Not there (or unreadable): try the next place.
    }
  }
  if (!loaded) throw new Error(t(L, "projectCsvMissing", { path: project.data.path }));
  const { series } = loaded;
  const fits = matchesSeries(project, series);
  const onset = project.truth.onset;
  const known = (id: string | null) => !!id && store.get().methods.some((m) => m.id === id);
  store.set({
    ...loaded,
    source: "csv",
    view: null,
    train: { start: project.train.start, end: project.train.end },
    trainMode: project.train.mode,
    truthOnset: onset !== null && onset < series.n_samples ? onset : null,
    evalLevel: project.eval_level,
    params: project.params,
    results: fits ? project.results : {},
    overrides: fits ? project.overrides : {},
    active: known(project.active) ? project.active : store.get().active,
    info: fits ? opened : t(L, "projectDataChanged"),
  });
}

/** The window is being closed or the app quit (leave.rs): go ahead unless the user cancels. */
export async function leaveIfConfirmed(request: LeaveRequest): Promise<void> {
  if (!(await confirmLeave())) return;
  // Saved or discarded on purpose: nothing to offer back on the next launch.
  if (recoveryReady) await dropRecovery();
  await api.leave(request);
}
