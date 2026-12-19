import { describe, expect, it, vi } from "vitest";
import { createStore } from "../lib/store";

describe("createStore", () => {
  it("merges updates and notifies subscribers with the new state", () => {
    const store = createStore({ a: 1, b: "x" });
    const seen = vi.fn();
    const unsubscribe = store.subscribe(seen);
    store.set({ a: 2 });
    expect(store.get()).toEqual({ a: 2, b: "x" });
    expect(seen).toHaveBeenCalledWith({ a: 2, b: "x" });
    unsubscribe();
    store.set({ a: 3 });
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
