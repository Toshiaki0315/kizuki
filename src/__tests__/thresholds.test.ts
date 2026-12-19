import { describe, expect, it } from "vitest";
import { evaluate } from "../lib/thresholds";

describe("evaluate", () => {
  it("labels scores against warning and anomaly thresholds (inclusive)", () => {
    const r = evaluate([0.1, 0.5, 0.7, 0.9], 0.5, 0.9);
    expect(r.labels).toEqual(["normal", "warning", "warning", "anomaly"]);
    expect(r.counts).toEqual({ normal: 1, warning: 2, anomaly: 1 });
  });

  it("treats missing scores as normal, like the Python engine", () => {
    expect(evaluate([null, 2], 1, 3).labels).toEqual(["normal", "warning"]);
  });
});
