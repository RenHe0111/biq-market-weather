import { USDC_DECIMALS } from "./config.js";

/** Thrown when a payment would break the per-call price or the session budget. */
export class BudgetError extends Error {
  override name = "BudgetError";
}

/** "$0.01" | "0.01" | 0.01 -> 10000n (USDC atomic units, 6 decimals). Exact, no floats. */
export function usdToAtomic(usd: string | number): bigint {
  const text = String(usd).trim().replace(/^\$/, "");
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`Not a USD amount: ${usd}`);
  const [whole, frac = ""] = text.split(".");
  if (frac.length > USDC_DECIMALS) throw new Error(`More than ${USDC_DECIMALS} decimals: ${usd}`);
  return BigInt(whole!) * 10n ** BigInt(USDC_DECIMALS) + BigInt(frac.padEnd(USDC_DECIMALS, "0"));
}

/** 10000n -> "$0.010000" style string trimmed to cents where possible ("$0.01"). */
export function atomicToUsd(atomic: bigint): string {
  const neg = atomic < 0n;
  const abs = neg ? -atomic : atomic;
  const base = 10n ** BigInt(USDC_DECIMALS);
  const whole = abs / base;
  let frac = (abs % base).toString().padStart(USDC_DECIMALS, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `${neg ? "-" : ""}$${whole}.${frac}`;
}

export interface BudgetOptions {
  /** Hard cap for the whole session, e.g. "$0.10". */
  sessionMaxUsd: string;
  /** Hard cap for any single payment, e.g. "$0.05". */
  perCallMaxUsd: string;
}

/**
 * A tiny spend ledger. Money is reserved before a payment is signed and either
 * committed (the server settled) or released (nothing was paid).
 */
export class Budget {
  readonly sessionMax: bigint;
  readonly perCallMax: bigint;
  private committed = 0n;
  private reserved = 0n;

  constructor(opts: BudgetOptions) {
    this.sessionMax = usdToAtomic(opts.sessionMaxUsd);
    this.perCallMax = usdToAtomic(opts.perCallMaxUsd);
    if (this.perCallMax > this.sessionMax) this.perCallMax = this.sessionMax;
  }

  get spent(): bigint {
    return this.committed;
  }

  get remaining(): bigint {
    return this.sessionMax - this.committed - this.reserved;
  }

  /** Throws BudgetError if `amount` may not be spent; otherwise reserves it. */
  reserve(amount: bigint): void {
    if (amount <= 0n) throw new BudgetError(`Refusing a non-positive payment amount (${amount}).`);
    if (amount > this.perCallMax) {
      throw new BudgetError(
        `Price ${atomicToUsd(amount)} is above the per-call cap of ${atomicToUsd(this.perCallMax)}.`,
      );
    }
    if (amount > this.remaining) {
      throw new BudgetError(
        `Price ${atomicToUsd(amount)} is above the remaining budget of ${atomicToUsd(this.remaining)}.`,
      );
    }
    this.reserved += amount;
  }

  commit(amount: bigint): void {
    this.reserved -= amount;
    this.committed += amount;
  }

  release(amount: bigint): void {
    this.reserved -= amount;
  }
}
