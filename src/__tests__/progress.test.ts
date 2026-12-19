import { describe, expect, it } from "vitest";
import { applyEvent, isStreamEvent, startProgress } from "../lib/progress";
import { ok } from "./fixtures";

describe("run-all progress", () => {
  it("starts with nothing done", () => {
    expect(startProgress(20)).toEqual({ total: 20, done: 0, current: null, cancelling: false });
  });

  it("shows the method that is running, then counts it as done", () => {
    let p = startProgress(2);
    p = applyEvent(p, { type: "start", method_id: "zscore", index: 0, total: 2 });
    expect(p).toMatchObject({ done: 0, current: "zscore" });
    p = applyEvent(p, { type: "result", method_id: "zscore", index: 0, total: 2, result: ok("zscore") });
    expect(p).toMatchObject({ done: 1, current: null });
  });

  it("keeps the cancelling flag", () => {
    const p = applyEvent({ ...startProgress(2), cancelling: true }, { type: "start", method_id: "mad", index: 1, total: 2 });
    expect(p.cancelling).toBe(true);
  });

  it("recognises stream events and rejects anything else", () => {
    expect(isStreamEvent({ type: "start", method_id: "zscore", index: 0, total: 1 })).toBe(true);
    expect(isStreamEvent({ type: "result", method_id: "zscore", index: 0, total: 1, result: ok("zscore") })).toBe(true);
    expect(isStreamEvent({ type: "result", method_id: "zscore", index: 0, total: 1 })).toBe(false);
    expect(isStreamEvent({ type: "done" })).toBe(false);
    expect(isStreamEvent(null)).toBe(false);
    expect(isStreamEvent("start")).toBe(false);
  });
});
