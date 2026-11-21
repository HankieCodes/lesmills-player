import { describe, expect, it } from "vitest";
import { runOnce } from "./once";

describe("runOnce", () => {
  it("shares one in-flight task per key", async () => {
    const inFlight = new Map<string, Promise<string>>();
    let calls = 0;
    const task = () => {
      calls++;
      return new Promise<string>((resolve) => setTimeout(() => resolve("done"), 5));
    };
    const results = await Promise.all([runOnce(inFlight, "a", task), runOnce(inFlight, "a", task), runOnce(inFlight, "b", task)]);
    expect(results).toEqual(["done", "done", "done"]);
    expect(calls).toBe(2);
  });

  it("forgets the key once settled, so a later call runs again", async () => {
    const inFlight = new Map<string, Promise<number>>();
    let calls = 0;
    const task = async () => ++calls;
    expect(await runOnce(inFlight, "a", task)).toBe(1);
    expect(await runOnce(inFlight, "a", task)).toBe(2);
  });

  it("lets a failed task be retried", async () => {
    const inFlight = new Map<string, Promise<number>>();
    await expect(runOnce(inFlight, "a", () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await runOnce(inFlight, "a", async () => 7)).toBe(7);
  });
});
