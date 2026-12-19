import type { MethodResult } from "../types";

/** One line of `compare --stream`, forwarded by Rust as a `compare-progress` event. */
export type StreamEvent =
  | { type: "start"; method_id: string; index: number; total: number }
  | { type: "result"; method_id: string; index: number; total: number; result: MethodResult };

/** Progress of "run all methods", shown in the comparison matrix. */
export interface Progress {
  total: number;
  done: number;
  /** Method running now; null between methods. */
  current: string | null;
  /** The user pressed cancel and the run is being stopped. */
  cancelling: boolean;
}

export function startProgress(total: number): Progress {
  return { total, done: 0, current: null, cancelling: false };
}

export function applyEvent(p: Progress, e: StreamEvent): Progress {
  return e.type === "start" ? { ...p, current: e.method_id } : { ...p, done: e.index + 1, current: null };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function isStreamEvent(v: unknown): v is StreamEvent {
  if (!isRecord(v) || typeof v.method_id !== "string" || typeof v.index !== "number" || typeof v.total !== "number") return false;
  if (v.type === "start") return true;
  return v.type === "result" && isRecord(v.result) && v.result.method_id === v.method_id;
}
