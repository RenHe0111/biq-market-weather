/**
 * An in-memory stand-in for the Blockchain IQ x402 API. No network, no money:
 * paid routes answer 402 with a real PAYMENT-REQUIRED header, and a request
 * carrying a PAYMENT-SIGNATURE header gets the data plus a PAYMENT-RESPONSE.
 */
import { encodePaymentRequiredHeader, encodePaymentResponseHeader } from "@x402/core/http";
import type { PaymentRequirements, SchemeNetworkClient } from "@x402/fetch";
import { BIQ_SOLANA_PAY_TO, SOLANA_MAINNET, USDC_SOLANA_MINT } from "../src/config.js";

export const FAKE_TX = "5FakeSolanaSignature1111111111111111111111111111111111111111111";

export const BRIEF = {
  asOf: "2026-12-01T01:00:00.000Z",
  coins: [
    { coinId: "bitcoin", symbol: "btc", price: 91234.5, change24h: 1.2, change7d: -4.5, change30d: 3.1, marketCapRank: 1, priceSource: "biq" },
    { coinId: "solana", symbol: "sol", price: 142.1, change24h: -5.2, change7d: -13, change30d: -9, marketCapRank: 5, priceSource: "biq" },
  ],
  events: [
    { date: "2026-12-02", time: "10:00", title: "ISM Manufacturing PMI", category: "Macro", importance: 3 },
    { date: "2026-12-02", time: null, title: "Treasury 3-year auction", category: "Treasury", importance: 2 },
  ],
  flags: ["1 high-importance event in the next 48h: ISM Manufacturing PMI (2026-12-02 10:00 ET)"],
};

export function solanaOption(over: Partial<PaymentRequirements> = {}): PaymentRequirements {
  return {
    scheme: "exact",
    network: SOLANA_MAINNET,
    amount: "10000",
    asset: USDC_SOLANA_MINT,
    payTo: BIQ_SOLANA_PAY_TO,
    maxTimeoutSeconds: 300,
    extra: { feePayer: "FeePayer1111111111111111111111111111111111" },
    ...over,
  } as PaymentRequirements;
}

const baseOption = (): PaymentRequirements =>
  ({
    scheme: "exact",
    network: "eip155:8453",
    amount: "10000",
    asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    payTo: "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e",
    maxTimeoutSeconds: 300,
    extra: { name: "USD Coin", version: "2" },
  }) as PaymentRequirements;

export interface MockOptions {
  accepts?: PaymentRequirements[];
  /** Status to return on the paid retry (default 200). */
  paidStatus?: number;
  /** Throw a network error on the paid retry. */
  paidNetworkError?: boolean;
  /** Statuses to return (in order) before the real answer on any route. */
  flaky?: number[];
  settleSuccess?: boolean;
}

export function mockBiq(opts: MockOptions = {}) {
  const calls: { url: string; paid: boolean }[] = [];
  const flaky = [...(opts.flaky ?? [])];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input as RequestInfo, init);
    const url = new URL(req.url);
    const paid = req.headers.has("payment-signature") || req.headers.has("x-payment");
    calls.push({ url: url.pathname + url.search, paid });
    const next = flaky.shift();
    if (next) return new Response("busy", { status: next, headers: { "retry-after": "0" } });

    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

    if (url.pathname === "/api/x402/v1/sample") return json({ data: { title: "Bitcoin Network", asOf: "2026-11-29" } });
    if (url.pathname.startsWith("/api/x402/v1/free/")) return json({ data: { dashboard: { title: "Macro and Rates" }, panels: [] } });

    if (url.pathname === "/api/x402/v1/brief" || url.pathname === "/api/x402/v1/event-risk") {
      if (!paid) {
        const header = encodePaymentRequiredHeader({
          x402Version: 2,
          error: "Payment required",
          resource: { url: url.toString(), description: "test", mimeType: "application/json" },
          accepts: opts.accepts ?? [baseOption(), solanaOption()],
        });
        return json({}, 402, { "payment-required": header });
      }
      if (opts.paidNetworkError) throw new TypeError("fetch failed");
      const status = opts.paidStatus ?? 200;
      if (status === 402) {
        const header = encodePaymentRequiredHeader({
          x402Version: 2,
          error: "invalid_transaction_state",
          resource: { url: url.toString() },
          accepts: opts.accepts ?? [solanaOption()],
        });
        return json({}, 402, { "payment-required": header });
      }
      const settle = encodePaymentResponseHeader({
        success: opts.settleSuccess ?? true,
        transaction: FAKE_TX,
        network: SOLANA_MAINNET,
        payer: "Payer11111111111111111111111111111111111111",
      });
      if (status !== 200) return json({ error: "boom" }, status, { "payment-response": settle });
      return json({ source: "Blockchain IQ", data: BRIEF }, 200, { "payment-response": settle });
    }
    return json({ error: "not found" }, 404);
  };
  return { fetch, calls };
}

/** A scheme client that "signs" without keys. Counts how often it was asked to sign. */
export function fakeScheme() {
  const signed: PaymentRequirements[] = [];
  const scheme: SchemeNetworkClient = {
    scheme: "exact",
    async createPaymentPayload(x402Version: number, req: PaymentRequirements) {
      signed.push(req);
      return { x402Version, payload: { transaction: "FAKE_SIGNED_TRANSACTION_BASE64" } };
    },
  } as SchemeNetworkClient;
  return { scheme, signed };
}

export const noSleep = async () => {};
