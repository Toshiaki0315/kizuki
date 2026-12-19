import { describe, expect, it } from "vitest";
import { coerceParam, formatParam } from "../lib/params";

describe("coerceParam", () => {
  it("parses input using the default value's type", () => {
    expect(coerceParam(15, "20")).toBe(20);
    expect(coerceParam(0.01, "0.05")).toBe(0.05);
    expect(coerceParam([16, 8, 16], "[32, 16]")).toEqual([32, 16]);
    expect(coerceParam("rbf", "linear")).toBe("linear");
    expect(coerceParam(true, "false")).toBe(false);
  });

  it("rejects input that does not match the type", () => {
    expect(() => coerceParam(15, "abc")).toThrow();
    expect(() => coerceParam([1], "not json")).toThrow();
    expect(() => coerceParam(true, "maybe")).toThrow();
  });

  it("allows a string default such as gamma='scale' to become a number", () => {
    expect(coerceParam("scale", "0.5")).toBe(0.5);
  });
});

describe("formatParam", () => {
  it("renders values for input fields", () => {
    expect(formatParam([16, 8])).toBe("[16,8]");
    expect(formatParam(0.01)).toBe("0.01");
    expect(formatParam("scale")).toBe("scale");
  });
});
