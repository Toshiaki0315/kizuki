/**
 * Visible x range (sample indices) shared by the sensor and score charts.
 * `null` means the whole series is shown.
 */
export interface ViewRange {
  min: number;
  max: number;
}

/** Narrowest view allowed when zooming in, in samples. */
export const MIN_VIEW_POINTS = 20;

/** Clamp a view into [0, n - 1]; a view covering the whole series (or an invalid one) becomes null. */
export function normalizeView(view: ViewRange | null, n: number): ViewRange | null {
  const last = n - 1;
  if (!view || last <= 0 || !Number.isFinite(view.min) || !Number.isFinite(view.max)) return null;
  const min = Math.max(0, view.min);
  const max = Math.min(last, view.max);
  if (max <= min || (min <= 0 && max >= last)) return null;
  return { min, max };
}

/** Zoom by `factor` (< 1 zooms in, > 1 zooms out), keeping `anchor` (default: the centre) in place. */
export function zoomView(view: ViewRange | null, n: number, factor: number, anchor?: number): ViewRange | null {
  const last = n - 1;
  if (last <= 0) return null;
  const cur = view ?? { min: 0, max: last };
  const width = cur.max - cur.min;
  const at = anchor ?? (cur.min + cur.max) / 2;
  const share = width > 0 ? (at - cur.min) / width : 0.5;
  const next = Math.min(last, Math.max(Math.min(MIN_VIEW_POINTS, last), width * factor));
  return normalizeView(shiftInside(at - share * next, next, last), n);
}

/** Move the view by `fraction` of its width (negative: towards the start). */
export function panView(view: ViewRange | null, n: number, fraction: number): ViewRange | null {
  if (!view) return null;
  const width = view.max - view.min;
  return normalizeView(shiftInside(view.min + width * fraction, width, n - 1), n);
}

export function sameView(a: ViewRange | null, b: ViewRange | null): boolean {
  if (!a || !b) return a === b;
  return Math.abs(a.min - b.min) < 1e-6 && Math.abs(a.max - b.max) < 1e-6;
}

function shiftInside(min: number, width: number, last: number): ViewRange {
  const start = Math.min(Math.max(0, min), last - width);
  return { min: start, max: start + width };
}
