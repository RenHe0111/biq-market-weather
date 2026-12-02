import { wrapFetchWithPayment, x402Client, decodePaymentResponseHeader } from "@x402/fetch";
import type { PaymentRequirements, SchemeNetworkClient } from "@x402/fetch";
import { decodePaymentRequiredHeader } from "@x402/core/http";
import { Budget, BudgetError, atomicToUsd, usdToAtomic } from "./budget.js";
import {
  BIQ_BASE_URL,
  BIQ_PARTNER_TAG,
  BIQ_PARTNER_HEADER,
  BIQ_SOLANA_PAY_TO,
  SOLANA_MAINNET,
  SOLSCAN_TX,
  USDC_SOLANA_MINT,
} from "./config.js";

/* ------------------------------------------------------------------ errors */

export class BiqError extends Error {
  override name = "BiqError";
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}
/** The 402 offered no payment option we are willing to sign (wrong chain, asset or payee). */
export class PaymentPolicyError extends BiqError {
  override name = "PaymentPolicyError";
}
/** We paid (signed) but the server answered 402 again: the payment was refused, nothing settled. */
export class PaymentRejectedError extends BiqError {
  override name = "PaymentRejectedError";
}
/**
 * A payment was signed and sent but we could not learn whether it settled
 * (network error or 5xx after payment). We never retry these automatically:
 * check the explorer before trying again.
 */
export class PaymentOutcomeUnknownError extends BiqError {
  override name = "PaymentOutcomeUnknownError";
  constructor(message: string, status?: number, readonly transaction?: string) {
    super(message, status);
  }
}
export { BudgetError };

/* ----------------------------------------------------------------- types */

export interface Receipt {
  path: string;
  amountAtomic: string;
  amountUsd: string;
  network: string;
  payTo: string;
  /** Solana transaction signature, when the server returned one. */
  transaction: string | null;
  payer: string | null;
  explorerUrl: string | null;
  paidAt: string;
}

export interface BiqResult<T = unknown> {
  body: T;
  receipt: Receipt | null;
}

export interface Quote {
  path: string;
  resource: string | undefined;
  /** The Solana USDC option we would sign, or null if none is acceptable. */
  solana: PaymentRequirements | null;
  amountUsd: string | null;
}

export interface BiqClientOptions {
  /** A scheme client that signs Solana payments (normally `new ExactSvmScheme(signer)`). Omit for free-only use. */
  solanaScheme?: SchemeNetworkClient;
  budget?: Budget;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  /** Allowed payees. Defaults to Blockchain IQ's published Solana payTo. */
  allowedPayTo?: string[];
  timeoutMs?: number;
  /** Timeout for a paid request, which includes on-chain settlement by the facilitator (default 90 s). */
  paidTimeoutMs?: number;
  /** Retries for transient failures that happen before any payment is signed. */
  retries?: number;
  retryBaseMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onReceipt?: (receipt: Receipt) => void;
  /** Listing Partner tag sent as `x-biq-partner` (default "renhe"; "" sends none). Never changes the price. */
  partnerTag?: string;
}

interface CallState {
  path: string;
  expectedMax: bigint;
  reserved: bigint | null;
  selected: PaymentRequirements | null;
  payloadCreated: boolean;
  error: Error | null;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function isTransient(status: number) {
  return status === 429 || status >= 500;
}

/* ---------------------------------------------------------------- client */

export class BiqClient {
  readonly budget: Budget;
  readonly receipts: Receipt[] = [];
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly paidFetch: typeof globalThis.fetch | null;
  private readonly allowedPayTo: Set<string>;
  private readonly timeoutMs: number;
  private readonly paidTimeoutMs: number;
  private readonly retries: number;
  private readonly retryBaseMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly onReceipt?: (r: Receipt) => void;
  private readonly partnerTag: string;
  private current: CallState | null = null;
  private lock: Promise<unknown> = Promise.resolve();

  constructor(opts: BiqClientOptions = {}) {
    this.budget = opts.budget ?? new Budget({ sessionMaxUsd: "$0.10", perCallMaxUsd: "$0.05" });
    this.baseUrl = (opts.baseUrl ?? BIQ_BASE_URL).replace(/\/$/, "");
    this.fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.allowedPayTo = new Set(opts.allowedPayTo ?? [BIQ_SOLANA_PAY_TO]);
    this.timeoutMs = opts.timeoutMs ?? 20_000;
    this.paidTimeoutMs = opts.paidTimeoutMs ?? 90_000;
    this.retries = opts.retries ?? 2;
    this.retryBaseMs = opts.retryBaseMs ?? 500;
    this.sleep = opts.sleep ?? realSleep;
    this.onReceipt = opts.onReceipt;
    this.partnerTag = (opts.partnerTag ?? process.env.BIQ_PARTNER_TAG ?? BIQ_PARTNER_TAG).trim();

    if (opts.solanaScheme) {
      const client = new x402Client()
        .register("solana:*", opts.solanaScheme)
        // Library-level cap on top of ours: never sign more than the per-call cap.
        .setSpendControls({
          maxAmountPerPayment: atomicToUsd(this.budget.perCallMax),
          allowedAssets: [
            { network: SOLANA_MAINNET, asset: USDC_SOLANA_MINT, maxAmountPerPayment: this.budget.perCallMax.toString() },
          ],
        })
        .registerPolicy((_v, reqs) => this.policy(reqs))
        .onBeforePaymentCreation(async (ctx) => this.beforePayment(ctx.selectedRequirements))
        .onAfterPaymentCreation(async () => {
          if (this.current) this.current.payloadCreated = true;
        })
        .onPaymentCreationFailure(async () => {
          // Signing failed: nothing left the machine, give the reservation back.
          const s = this.current;
          if (s?.reserved != null && !s.payloadCreated) {
            this.budget.release(s.reserved);
            s.reserved = null;
          }
        });
      this.paidFetch = wrapFetchWithPayment(this.fetchImpl, client);
    } else {
      this.paidFetch = null;
    }
  }

  /** Only Solana mainnet USDC, exact scheme, to an allowed payee. */
  private policy(reqs: PaymentRequirements[]): PaymentRequirements[] {
    const ok = reqs.filter(
      (r) =>
        r.scheme === "exact" &&
        r.network === SOLANA_MAINNET &&
        r.asset === USDC_SOLANA_MINT &&
        this.allowedPayTo.has(r.payTo),
    );
    if (ok.length === 0 && this.current) {
      const offered = reqs.map((r) => `${r.network} ${r.asset} -> ${r.payTo}`).join("; ");
      this.current.error = new PaymentPolicyError(
        `No acceptable payment option for ${this.current.path} (need Solana USDC to ${[...this.allowedPayTo].join(", ")}; offered: ${offered || "none"}).`,
      );
    }
    return ok;
  }

  private async beforePayment(req: PaymentRequirements): Promise<void | { abort: true; reason: string }> {
    const s = this.current;
    if (!s) return { abort: true, reason: "payment outside a tracked call" };
    let amount: bigint;
    try {
      amount = BigInt(req.amount);
    } catch {
      s.error = new PaymentPolicyError(`Server sent a malformed amount: ${req.amount}`);
      return { abort: true, reason: s.error.message };
    }
    if (amount > s.expectedMax) {
      s.error = new BudgetError(
        `${s.path} asked for ${atomicToUsd(amount)} but this call was priced at ${atomicToUsd(s.expectedMax)}; refusing to pay.`,
      );
      return { abort: true, reason: s.error.message };
    }
    try {
      this.budget.reserve(amount);
    } catch (e) {
      s.error = e as Error;
      return { abort: true, reason: s.error.message };
    }
    s.reserved = amount;
    s.selected = req;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { accept: "application/json" };
    if (this.partnerTag) h[BIQ_PARTNER_HEADER] = this.partnerTag;
    return h;
  }

  private url(path: string, query?: Record<string, string | number | undefined>) {
    const u = new URL(path, this.baseUrl + "/");
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) u.searchParams.set(k, String(v));
    return u.toString();
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => undefined);
    return run;
  }

  private async retryDelay(attempt: number, res?: Response) {
    const ra = Number(res?.headers.get("retry-after"));
    const ms = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5_000) : this.retryBaseMs * 2 ** attempt;
    await this.sleep(ms);
  }

  private async readJson(res: Response, path: string): Promise<unknown> {
    const text = await res.text();
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      throw new BiqError(`${path} returned non-JSON (HTTP ${res.status}).`, res.status);
    }
  }

  /** GET a free resource. Never pays: a 402 here is reported as an error. */
  async getFree<T = unknown>(path: string, query?: Record<string, string | number | undefined>): Promise<T> {
    const url = this.url(path, query);
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(url, { headers: this.headers(), signal: AbortSignal.timeout(this.timeoutMs) });
      } catch (e) {
        if (attempt < this.retries) {
          await this.retryDelay(attempt);
          continue;
        }
        throw new BiqError(`Network error calling ${path}: ${(e as Error).message}`);
      }
      if (res.status === 402) throw new BiqError(`${path} requires payment; use a paid call.`, 402);
      if (isTransient(res.status) && attempt < this.retries) {
        await res.body?.cancel();
        await this.retryDelay(attempt, res);
        continue;
      }
      const body = await this.readJson(res, path);
      if (!res.ok) throw new BiqError(`${path} failed with HTTP ${res.status}: ${JSON.stringify(body)?.slice(0, 300)}`, res.status);
      return body as T;
    }
  }

  /** Ask for the price without paying: returns the Solana option from the 402. */
  async quote(path: string, query?: Record<string, string | number | undefined>): Promise<Quote> {
    const res = await this.fetchImpl(this.url(path, query), { headers: this.headers(), signal: AbortSignal.timeout(this.timeoutMs) });
    await res.body?.cancel();
    if (res.status !== 402) throw new BiqError(`${path} did not ask for payment (HTTP ${res.status}).`, res.status);
    const header = res.headers.get("payment-required");
    if (!header) throw new BiqError(`${path} answered 402 without a PAYMENT-REQUIRED header.`, 402);
    const pr = decodePaymentRequiredHeader(header);
    const solana =
      pr.accepts.find((r) => r.network === SOLANA_MAINNET && r.asset === USDC_SOLANA_MINT && this.allowedPayTo.has(r.payTo)) ?? null;
    return { path, resource: pr.resource?.url, solana, amountUsd: solana ? atomicToUsd(BigInt(solana.amount)) : null };
  }

  /**
   * GET a paid resource. `maxPriceUsd` is what this call is allowed to cost;
   * the session budget is enforced on top of it.
   */
  async getPaid<T = unknown>(
    path: string,
    maxPriceUsd: string,
    query?: Record<string, string | number | undefined>,
  ): Promise<BiqResult<T>> {
    if (!this.paidFetch) throw new BiqError("No wallet configured: set SOLANA_KEYPAIR_PATH or SOLANA_PRIVATE_KEY for paid calls.");
    return this.withLock(() => this.paidOnce<T>(path, usdToAtomic(maxPriceUsd), this.url(path, query)));
  }

  private async paidOnce<T>(path: string, expectedMax: bigint, url: string): Promise<BiqResult<T>> {
    for (let attempt = 0; ; attempt++) {
      const state: CallState = { path, expectedMax, reserved: null, selected: null, payloadCreated: false, error: null };
      this.current = state;
      let res: Response;
      try {
        res = await this.paidFetch!(url, { headers: this.headers(), signal: AbortSignal.timeout(this.paidTimeoutMs) });
      } catch (e) {
        this.current = null;
        if (state.error) {
          this.releaseIfHeld(state);
          throw state.error;
        }
        if (state.payloadCreated) {
          // Signed and sent, no answer. Keep the money counted as spent and do NOT retry.
          if (state.reserved != null) this.budget.commit(state.reserved);
          throw new PaymentOutcomeUnknownError(
            `Payment for ${path} was sent but the request failed (${(e as Error).message}). Not retrying; check the payer's recent transactions before trying again.`,
          );
        }
        this.releaseIfHeld(state);
        const msg = (e as Error).message ?? String(e);
        if (/^Failed to (create payment payload|parse payment requirements)/.test(msg)) {
          // Raised by the x402 client before anything was signed (e.g. spend controls). Not transient.
          throw new PaymentPolicyError(`${path}: ${msg}`);
        }
        if (attempt < this.retries) {
          await this.retryDelay(attempt);
          continue;
        }
        throw new BiqError(`Network error calling ${path}: ${msg}`);
      }
      this.current = null;

      if (!state.payloadCreated) {
        // No payment happened (free answer, or an error before the 402 step).
        this.releaseIfHeld(state);
        if (isTransient(res.status) && attempt < this.retries) {
          await res.body?.cancel();
          await this.retryDelay(attempt, res);
          continue;
        }
        const body = await this.readJson(res, path);
        if (!res.ok) throw new BiqError(`${path} failed with HTTP ${res.status}: ${JSON.stringify(body)?.slice(0, 300)}`, res.status);
        return { body: body as T, receipt: null };
      }

      const settleHeader = res.headers.get("payment-response") ?? res.headers.get("x-payment-response");
      const settle = settleHeader ? safeDecodeSettle(settleHeader) : null;

      if (res.status === 402) {
        this.releaseIfHeld(state);
        const reason = reason402(res) ?? settle?.errorReason ?? "payment refused";
        await res.body?.cancel();
        throw new PaymentRejectedError(`${path}: the server refused the payment (${reason}). Nothing was settled.`, 402);
      }

      if (!res.ok || (settle && settle.success === false)) {
        if (state.reserved != null) this.budget.commit(state.reserved);
        await res.body?.cancel();
        throw new PaymentOutcomeUnknownError(
          `${path}: payment sent but the server answered HTTP ${res.status}${settle?.errorReason ? ` (${settle.errorReason})` : ""}. Not retrying.`,
          res.status,
          settle?.transaction || undefined,
        );
      }

      const amount = state.reserved ?? 0n;
      this.budget.commit(amount);
      const tx = settle?.transaction || null;
      const receipt: Receipt = {
        path,
        amountAtomic: amount.toString(),
        amountUsd: atomicToUsd(amount),
        network: settle?.network ?? state.selected?.network ?? SOLANA_MAINNET,
        payTo: state.selected?.payTo ?? "",
        transaction: tx,
        payer: settle?.payer ?? null,
        explorerUrl: tx ? SOLSCAN_TX(tx) : null,
        paidAt: new Date().toISOString(),
      };
      this.receipts.push(receipt);
      this.onReceipt?.(receipt);
      const body = await this.readJson(res, path);
      return { body: body as T, receipt };
    }
  }

  private releaseIfHeld(s: CallState) {
    if (s.reserved != null) {
      this.budget.release(s.reserved);
      s.reserved = null;
    }
  }
}

function safeDecodeSettle(h: string) {
  try {
    return decodePaymentResponseHeader(h);
  } catch {
    return null;
  }
}

function reason402(res: Response): string | undefined {
  const h = res.headers.get("payment-required");
  if (!h) return undefined;
  try {
    return decodePaymentRequiredHeader(h).error;
  } catch {
    return undefined;
  }
}
