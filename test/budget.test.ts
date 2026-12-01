import { describe, expect, it } from "vitest";
import { Budget, BudgetError, atomicToUsd, usdToAtomic } from "../src/budget.js";

describe("usd <-> atomic", () => {
  it("parses exactly, without floating point", () => {
    expect(usdToAtomic("$0.01")).toBe(10_000n);
    expect(usdToAtomic("0.1")).toBe(100_000n);
    expect(usdToAtomic(2)).toBe(2_000_000n);
    expect(usdToAtomic("$0.000001")).toBe(1n);
  });
  it("rejects junk", () => {
    expect(() => usdToAtomic("ten")).toThrow();
    expect(() => usdToAtomic("-1")).toThrow();
    expect(() => usdToAtomic("0.0000001")).toThrow();
  });
  it("formats", () => {
    expect(atomicToUsd(10_000n)).toBe("$0.01");
    expect(atomicToUsd(0n)).toBe("$0.00");
    expect(atomicToUsd(1_234_567n)).toBe("$1.234567");
  });
});

describe("Budget", () => {
  it("reserves, commits and releases", () => {
    const b = new Budget({ sessionMaxUsd: "$0.05", perCallMaxUsd: "$0.03" });
    b.reserve(30_000n);
    expect(b.remaining).toBe(20_000n);
    b.release(30_000n);
    expect(b.remaining).toBe(50_000n);
    b.reserve(10_000n);
    b.commit(10_000n);
    expect(b.spent).toBe(10_000n);
    expect(b.remaining).toBe(40_000n);
  });
  it("enforces the per-call cap", () => {
    const b = new Budget({ sessionMaxUsd: "$1", perCallMaxUsd: "$0.05" });
    expect(() => b.reserve(50_001n)).toThrow(BudgetError);
  });
  it("enforces the session cap across calls", () => {
    const b = new Budget({ sessionMaxUsd: "$0.02", perCallMaxUsd: "$0.02" });
    b.reserve(10_000n);
    b.commit(10_000n);
    b.reserve(10_000n);
    b.commit(10_000n);
    expect(() => b.reserve(1n)).toThrow(/remaining budget/);
  });
  it("never lets the per-call cap exceed the session cap", () => {
    const b = new Budget({ sessionMaxUsd: "$0.01", perCallMaxUsd: "$5" });
    expect(b.perCallMax).toBe(10_000n);
  });
});
