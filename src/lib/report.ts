import { localized, t, type MessageKey } from "../i18n";
import type { Label, Locale, MethodMetadata, MethodResult, Series, Thresholds } from "../types";
import { evaluateResult, effectiveThresholds, isStale, scoreResult, type EvaluationSetting, type ThresholdOverrides } from "./derive";
import { minMaxDownsample } from "./downsample";
import { formatDelay, truthMask, type DetectionScore } from "./evaluation";
import { METHOD_GROUPS } from "./groups";
import { trainSplitIndex, trainStartIndex } from "./train";

/** Everything a report needs: the comparison as currently shown in the GUI. */
export interface ReportInput {
  locale: Locale;
  csvPath: string;
  series: Series;
  trainRatio: number;
  /** Start of the training range as a ratio; 0 when omitted. */
  trainStartRatio?: number;
  results: MethodResult[];
  metas: Record<string, MethodMetadata>;
  overrides: ThresholdOverrides;
  generatedAt: Date;
  /** Ground truth set in the GUI; adds the evaluation columns. */
  evaluation?: EvaluationSetting | null;
}

export type ReportKind = "summary" | "points" | "html";

export interface ReportRow {
  id: string;
  name: string;
  group: string;
  status: string;
  ok: boolean;
  counts: Record<Label, number>;
  total: number;
  fitMs: number | null;
  scoreMs: number | null;
  applied: Thresholds | null;
  auto: Thresholds | null;
  adjusted: boolean;
  trainP99: number | null;
  maxScore: number | null;
  highlight: string;
  params: string;
  error: string;
  /** Evaluation against the ground truth; null without one or for failed methods. */
  score: DetectionScore | null;
}

const BOM = "\uFEFF";
type Cell = string | number | null;

export function toCsv(rows: Cell[][]): string {
  const field = (v: Cell) => {
    const s = v === null ? "" : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(field).join(",")).join("\r\n") + "\r\n";
}

function groupName(id: string, locale: Locale): string {
  const g = METHOD_GROUPS.find((x) => x.methodIds.includes(id));
  return g ? localized(g.label, locale) : locale === "ja" ? "その他" : "Other";
}

export function buildReportRows(input: ReportInput): ReportRow[] {
  const { locale: L, metas, overrides, trainRatio, trainStartRatio = 0 } = input;
  return input.results.map((r) => {
    const meta = metas[r.method_id];
    const base = {
      id: r.method_id,
      name: localized(meta?.name ?? r.name, L),
      group: groupName(r.method_id, L),
      highlight: meta ? localized(meta.highlight, L) : "",
    };
    if (r.status === "error") {
      return {
        ...base,
        status: t(L, "statusError"),
        ok: false,
        counts: { normal: 0, warning: 0, anomaly: 0 },
        total: 0,
        fitMs: null,
        scoreMs: null,
        applied: null,
        auto: null,
        adjusted: false,
        trainP99: null,
        maxScore: null,
        params: "",
        error: r.error,
        score: null,
      };
    }
    return {
      ...base,
      status: t(L, isStale(r, trainRatio, trainStartRatio) ? "statusStale" : "statusOk"),
      ok: true,
      counts: evaluateResult(r, overrides).counts,
      total: r.scores.length,
      fitMs: r.metrics.fit_ms,
      scoreMs: r.metrics.score_ms,
      applied: effectiveThresholds(r, overrides),
      auto: r.auto_thresholds,
      adjusted: r.method_id in overrides,
      trainP99: r.score_stats.train.p99,
      maxScore: r.score_stats.all.max,
      params: JSON.stringify(r.params),
      error: "",
      score: input.evaluation ? scoreResult(r, overrides, input.evaluation) : null,
    };
  });
}

const rate = (n: number, total: number) => (total ? ((n / total) * 100).toFixed(1) : null);

const SUMMARY_COLUMNS: MessageKey[] = [
  "colMethod", "colId", "colGroup", "colStatus", "colWarning", "colAnomaly", "colNormal", "colWarningRate",
  "colAnomalyRate", "colFitMs", "colScoreMs", "colWarnThr", "colAnomThr", "colAutoWarn", "colAutoAnom",
  "colAdjusted", "colTrainP99", "colAllMax", "colHighlight", "colParams", "colError",
];

const EVAL_COLUMNS: MessageKey[] = [
  "colDelay", "colFalseAlarms", "colFalseAlarmEvents", "colFalseAlarmRate", "colDetectedEvents", "colPrecision", "colRecall", "colF1", "colEventF1",
];

function summaryColumns(input: ReportInput): MessageKey[] {
  return input.evaluation ? [...SUMMARY_COLUMNS, ...EVAL_COLUMNS] : SUMMARY_COLUMNS;
}

const fixed3 = (v: number | null) => (v === null ? null : v.toFixed(3));

function evalCells(s: DetectionScore | null, L: Locale): Cell[] {
  if (!s) return EVAL_COLUMNS.map(() => null);
  const missed = s.events > 0 && s.detectedEvents === 0;
  return [
    s.meanDelay !== null ? Math.round(s.meanDelay * 10) / 10 : missed ? t(L, "missed") : null,
    s.falseAlarms,
    s.falseAlarmEvents,
    s.falseAlarmRate === null ? null : (s.falseAlarmRate * 100).toFixed(1),
    s.events ? `${s.detectedEvents} / ${s.events}` : null,
    fixed3(s.precision),
    fixed3(s.recall),
    fixed3(s.f1),
    fixed3(s.eventF1),
  ];
}

/** How the ground truth was given, for the report and the matrix. */
export function describeTruth(setting: EvaluationSetting, L: Locale): string {
  const truth =
    setting.truth.kind === "onset"
      ? t(L, "evalTruthOnset", { i: setting.truth.index.toLocaleString("en-US") })
      : t(L, "evalTruthCsv", { column: setting.truth.column ?? "label" });
  return truth;
}

export function describeLevel(setting: EvaluationSetting, L: Locale): string {
  return t(L, setting.level === "anomaly" ? "evalLevelAnomaly" : "evalLevelWarning");
}

function summaryCells(row: ReportRow, L: Locale, withEval: boolean): Cell[] {
  const c = row.counts;
  const base: Cell[] = [
    row.name, row.id, row.group, row.status,
    row.ok ? c.warning : null, row.ok ? c.anomaly : null, row.ok ? c.normal : null,
    row.ok ? rate(c.warning, row.total) : null, row.ok ? rate(c.anomaly, row.total) : null,
    row.fitMs, row.scoreMs,
    row.applied?.warning_threshold ?? null, row.applied?.anomaly_threshold ?? null,
    row.auto?.warning_threshold ?? null, row.auto?.anomaly_threshold ?? null,
    row.ok ? t(L, row.adjusted ? "yes" : "no") : null,
    row.trainP99, row.maxScore, row.highlight, row.params, row.error,
  ];
  return withEval ? [...base, ...evalCells(row.score, L)] : base;
}

/** One row per method, with the thresholds currently applied in the GUI. */
export function summaryCsv(input: ReportInput): string {
  const L = input.locale;
  const rows = buildReportRows(input);
  const withEval = !!input.evaluation;
  return BOM + toCsv([summaryColumns(input).map((k) => t(L, k)), ...rows.map((r) => summaryCells(r, L, withEval))]);
}

/** One row per data point: raw values plus each successful method's score and label. */
export function pointsCsv(input: ReportInput): string {
  const { series, overrides } = input;
  const ok = input.results.filter((r) => r.status === "ok");
  const labels = ok.map((r) => evaluateResult(r, overrides).labels);
  const ts = series.timestamps;
  const truth = input.evaluation ? truthMask(input.evaluation.truth, series.n_samples) : null;
  const header: Cell[] = [
    "index",
    ...(ts ? ["timestamp"] : []),
    ...series.feature_columns,
    ...(truth ? ["truth"] : []),
    ...ok.flatMap((r) => [`${r.method_id}_score`, `${r.method_id}_label`]),
  ];
  const rows: Cell[][] = [header];
  for (let i = 0; i < series.n_samples; i++) {
    rows.push([
      i,
      ...(ts ? [ts[i]] : []),
      ...series.values.map((col) => col[i]),
      ...(truth ? [truth[i] ? 1 : 0] : []),
      ...ok.flatMap((r, k) => [r.scores[i], labels[k][i]]),
    ]);
  }
  return BOM + toCsv(rows);
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

export interface SparklineOptions {
  width: number;
  height: number;
  trainStart?: number;
  trainEnd?: number;
  thresholds?: Thresholds;
  color?: string;
}

/** Static SVG line chart (min/max downsampled) for the HTML report. */
export function svgSparkline(values: ReadonlyArray<number | null>, opts: SparklineOptions): string {
  const { width: W, height: H, trainStart = 0, trainEnd, thresholds, color = "#2f7cf6" } = opts;
  const { x, y } = minMaxDownsample(values, Math.max(1, Math.floor(W / 2)));
  const extra = thresholds ? [thresholds.warning_threshold, thresholds.anomaly_threshold] : [];
  const lo = Math.min(...y, ...extra);
  const hi = Math.max(...y, ...extra);
  const sx = (i: number) => ((i / Math.max(values.length - 1, 1)) * W).toFixed(1);
  const sy = (v: number) => (H - 2 - ((v - lo) / (hi - lo || 1)) * (H - 4)).toFixed(1);
  // Stretch to the page width; non-scaling strokes keep lines crisp when stretched.
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">`];
  if (trainEnd !== undefined) {
    const x0 = Number(sx(trainStart));
    const width = (Number(sx(trainEnd)) - x0).toFixed(1);
    parts.push(`<rect x="${x0.toFixed(1)}" y="0" width="${width}" height="${H}" fill="rgba(63,185,80,0.15)"/>`);
  }
  if (thresholds) {
    for (const [v, c] of [[thresholds.warning_threshold, "#f0a33a"], [thresholds.anomaly_threshold, "#ef4444"]] as const) {
      parts.push(`<line x1="0" x2="${W}" y1="${sy(v)}" y2="${sy(v)}" stroke="${c}" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>`);
    }
  }
  const points = x.map((xi, k) => `${sx(xi)},${sy(y[k])}`).join(" ");
  parts.push(`<polyline fill="none" stroke="${color}" stroke-width="1" vector-effect="non-scaling-stroke" points="${points}"/>`, "</svg>");
  return parts.join("");
}

const pad = (n: number) => String(n).padStart(2, "0");

function formatDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export function defaultReportName(csvPath: string, kind: ReportKind, d: Date): string {
  const stem = fileName(csvPath).replace(/\.csv$/i, "").replace(/[\\/:*?"<>|]/g, "_");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  const prefix = kind === "html" ? "report" : kind;
  return `kizuki-${prefix}_${stem}_${stamp}.${kind === "html" ? "html" : "csv"}`;
}

const STYLE = `body{font:13px/1.6 -apple-system,"Hiragino Sans",sans-serif;color:#1f2328;margin:32px;max-width:1200px}
h1{font-size:22px;margin:0 0 12px}h2{font-size:17px;margin:28px 0 10px;border-bottom:1px solid #d0d7de;padding-bottom:4px}
h3{font-size:15px;margin:0 0 6px}table{border-collapse:collapse;width:100%;font-size:12px}
th,td{border:1px solid #d0d7de;padding:4px 6px;text-align:left;white-space:nowrap}th{background:#f6f8fa}
td.err{color:#cf222e;white-space:normal}.meta td:first-child{color:#57606a;width:160px}.note{color:#57606a}
.card{border:1px solid #d0d7de;border-radius:8px;padding:12px 14px;margin:12px 0;break-inside:avoid}
.tag{display:inline-block;background:#f6f8fa;border-radius:4px;padding:0 6px;color:#57606a;margin-left:6px;font-size:12px}
.kv{color:#57606a}svg{display:block;margin:6px 0;border:1px solid #eaeef2}
.table-wrap{overflow-x:auto}@media print{.table-wrap{overflow:visible}table{font-size:9px}}`;

function cell(text: Cell, cls = ""): string {
  return `<td${cls ? ` class="${cls}"` : ""}>${escapeHtml(text === null ? "" : String(text))}</td>`;
}

const num = (v: number | null | undefined, digits = 3) => (v === null || v === undefined ? "" : v.toFixed(digits));

function methodCard(row: ReportRow, r: MethodResult, input: ReportInput): string {
  const L = input.locale;
  const meta = input.metas[row.id];
  const head = `<h3>${escapeHtml(row.name)}<span class="tag">${escapeHtml(row.group)}</span>${row.highlight ? `<span class="tag">${escapeHtml(row.highlight)}</span>` : ""}</h3>`;
  if (r.status === "error" || !row.applied) {
    return `<div class="card">${head}<p class="err">${escapeHtml(`${t(L, "statusError")}: ${row.error}`)}</p></div>`;
  }
  const c = row.counts;
  const facts = [
    `${t(L, "colStatus")}: ${row.status}`,
    `${t(L, "colWarning")}: ${c.warning} (${rate(c.warning, row.total)}%)`,
    `${t(L, "colAnomaly")}: ${c.anomaly} (${rate(c.anomaly, row.total)}%)`,
    `${t(L, "colWarnThr")}: ${num(row.applied.warning_threshold)}`,
    `${t(L, "colAnomThr")}: ${num(row.applied.anomaly_threshold)}${row.adjusted ? ` (${t(L, "colAdjusted")})` : ""}`,
    `${t(L, "colFitMs")}: ${num(row.fitMs, 1)}`,
  ];
  const chart = svgSparkline(r.scores, {
    width: 1000,
    height: 90,
    trainStart: r.train_start_index ?? 0,
    trainEnd: r.train_end_index,
    thresholds: row.applied,
  });
  const about = meta ? `<p>${escapeHtml(localized(meta.summary, L))}</p>` : "";
  return `<div class="card">${head}<div class="kv">${facts.map(escapeHtml).join(" ・ ")}</div>${chart}${about}<div class="kv">${escapeHtml(`${t(L, "colParams")}: ${row.params}`)}</div></div>`;
}

/** Self-contained, printable HTML report (no scripts, no external assets). */
export function htmlReport(input: ReportInput): string {
  const L = input.locale;
  const { series } = input;
  const rows = buildReportRows(input);
  const trainEnd = trainSplitIndex(series.n_samples, input.trainRatio);
  const startRatio = input.trainStartRatio ?? 0;
  const trainStart = trainStartIndex(series.n_samples, startRatio, trainEnd);
  const pct = (ratio: number) => Math.round(ratio * 1000) / 10;
  const meta = [
    [t(L, "repGenerated"), formatDate(input.generatedAt)],
    [t(L, "repDataFile"), fileName(input.csvPath)],
    [t(L, "repSamples"), series.n_samples.toLocaleString("en-US")],
    [t(L, "repFeatures"), series.feature_columns.join(", ")],
    [t(L, "repTrainRange"), t(L, "repTrainRangeValue", {
      start: pct(startRatio),
      end: pct(input.trainRatio),
      a: trainStart.toLocaleString("en-US"),
      b: trainEnd.toLocaleString("en-US"),
    })],
    ...(input.evaluation
      ? [[t(L, "repEvaluation"), `${describeTruth(input.evaluation, L)} ・ ${t(L, "evalLevel")}: ${describeLevel(input.evaluation, L)}`]]
      : []),
  ];
  // The method id and parameters are shown in the per-method cards instead.
  const withEval = !!input.evaluation;
  const shown = summaryColumns(input).map((k, i) => [k, i] as const).filter(([k]) => k !== "colId" && k !== "colParams");
  const summaryHead = shown.map(([k]) => `<th>${escapeHtml(t(L, k))}</th>`).join("");
  const summaryBody = rows
    .map((row) => {
      const cells = summaryCells(row, L, withEval);
      const delay = row.score?.meanDelay;
      // The delay reads better with its duration: "+120点 (20分0秒)".
      if (withEval && delay !== null && delay !== undefined && row.score) {
        cells[summaryColumns(input).indexOf("colDelay")] = formatDelay(delay, row.score.delayStarts[0] ?? 0, input.evaluation?.timestamps ?? null, L);
      }
      const tds = shown.map(([k, i]) => {
        const v = cells[i];
        return cell(typeof v === "number" ? Number(v.toFixed(3)) : v, k === "colError" && v ? "err" : "");
      });
      return `<tr>${tds.join("")}</tr>`;
    })
    .join("");
  const signal = svgSparkline(series.values[0], { width: 1000, height: 120, trainStart, trainEnd });
  const cards = rows.map((row, i) => methodCard(row, input.results[i], input)).join("");
  return `<!DOCTYPE html>
<html lang="${L}"><head><meta charset="utf-8"><title>${escapeHtml(`${t(L, "repTitle")} - ${fileName(input.csvPath)}`)}</title><style>${STYLE}</style></head>
<body>
<h1>${escapeHtml(t(L, "repTitle"))}</h1>
<table class="meta">${meta.map(([k, v]) => `<tr>${cell(k)}${cell(v)}</tr>`).join("")}</table>
<p class="note">${escapeHtml(t(L, "repNote"))}</p>
<h2>${escapeHtml(t(L, "repSignal"))}: ${escapeHtml(series.feature_columns[0] ?? "")}</h2>
${signal}
<h2>${escapeHtml(t(L, "repSummary"))}</h2>
<div class="table-wrap"><table><thead><tr>${summaryHead}</tr></thead><tbody>${summaryBody}</tbody></table></div>
<h2>${escapeHtml(t(L, "repDetails"))}</h2>
${cards}
</body></html>
`;
}
