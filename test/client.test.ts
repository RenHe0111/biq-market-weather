import { describe, expect, it } from "vitest";
import { Budget } from "../src/budget.js";
import {
  BiqClient,
  BiqError,
  BudgetError,
  PaymentOutcomeUnknownError,
  PaymentPolicyError,
  PaymentRejectedError,
} from "../src/client.js";
import { FAKE_TX, fakeScheme, mockBiq, noSleep, solanaOption } from "./mock-biq.js";

function setup(mock = {}, budget = new Budget({ sessionMaxUsd: "$0.10", perCallMaxUsd: "$0.05" })) {
  const api = mockBiq(mock);
  const s = fakeScheme();
  const client = new BiqClient({ fetch: api.fetch, solanaScheme: s.scheme, budget, sleep: noSleep });
  return { api, s, client, budget };
}

describe("paid calls (x402 402 -> pay -> retry)", () => {
  it("pays on Solana, returns the data and a receipt with the transaction", async () => {
    const { api, s, client, budget } = setup();
    const { body, receipt } = await client.getPaid<{ data: { coins: unknown[] } }>("/api/x402/v1/brief", "$0.01");
    expect(body.data.coins).toHaveLength(2);
    expect(receipt?.transaction).toBe(FAKE_TX);
    expect(receipt?.amountUsd).toBe("$0.01");
    expect(receipt?.explorerUrl).toBe(`https://solscan.io/tx/${FAKE_TX}`);
    expect(budget.spent).toBe(10_000n);
    // Chose the Solana rail even though Base was listed first.
    expect(s.signed).toHaveLength(1);
    expect(s.signed[0]!.network).toMatch(/^solana:/);
    expect(api.calls.map((c) => c.paid)).toEqual([false, true]);
  });

  it("refuses to sign when the server asks more than the call's price", async () => {
    const { s, client, budget } = setup({ accepts: [solanaOption({ amount: "50000" })] });
    await expect(client.getPaid("/api/x402/v1/brief", "$0.01")).rejects.toBeInstanceOf(BudgetError);
    expect(s.signed).toHaveLength(0);
    expect(budget.spent).toBe(0n);
    expect(budget.remaining).toBe(100_000n);
  });

  it("refuses to pay an unknown payee", async () => {
    const { s, client } = setup({ accepts: [solanaOption({ payTo: "Attacker111111111111111111111111111111111111" })] });
    await expect(client.getPaid("/api/x402/v1/brief", "$0.01")).rejects.toBeInstanceOf(PaymentPolicyError);
    expect(s.signed).toHaveLength(0);
  });

  it("refuses a non-USDC asset", async () => {
    const { s, client } = setup({ accepts: [solanaOption({ asset: "So11111111111111111111111111111111111111112" })] });
    await expect(client.getPaid("/api/x402/v1/brief", "$0.01")).rejects.toBeInstanceOf(PaymentPolicyError);
    expect(s.signed).toHaveLength(0);
  });

  it("stops when the session budget is used up", async () => {
    const { s, client } = setup({}, new Budget({ sessionMaxUsd: "$0.02", perCallMaxUsd: "$0.01" }));
    await client.getPaid("/api/x402/v1/brief", "$0.01");
    await client.getPaid("/api/x402/v1/brief", "$0.01");
    await expect(client.getPaid("/api/x402/v1/brief", "$0.01")).rejects.toThrow(/remaining budget/);
    expect(s.signed).toHaveLength(2);
    expect(client.receipts).toHaveLength(2);
  });

  it("serialises concurrent paid calls so they cannot overspend together", async () => {
    const { s, client } = setup({}, new Budget({ sessionMaxUsd: "$0.01", perCallMaxUsd: "$0.01" }));
    const results = await Promise.allSettled([
      client.getPaid("/api/x402/v1/brief", "$0.01"),
      client.getPaid("/api/x402/v1/brief", "$0.01"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(s.signed).toHaveLength(1);
  });

  it("reports a refused payment (second 402) and gives the money back to the budget", async () => {
    const { client, budget } = setup({ paidStatus: 402 });
    const err = await client.getPaid("/api/x402/v1/brief", "$0.01").catch((e) => e);
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect(String(err.message)).toContain("invalid_transaction_state");
    expect(budget.spent).toBe(0n);
    expect(budget.remaining).toBe(100_000n);
  });

  it("never retries after a payment was sent and the connection dropped", async () => {
    const { api, s, client, budget } = setup({ paidNetworkError: true });
    await expect(client.getPaid("/api/x402/v1/brief", "$0.01")).rejects.toBeInstanceOf(PaymentOutcomeUnknownError);
    expect(s.signed).toHaveLength(1);
    expect(api.calls.filter((c) => c.paid)).toHaveLength(1);
    // Counted as spent until proven otherwise.
    expect(budget.spent).toBe(10_000n);
  });

  it("never retries a 5xx that comes back after payment, and surfaces the transaction", async () => {
    const { api, client } = setup({ paidStatus: 500 });
    const err = await client.getPaid("/api/x402/v1/brief", "$0.01").catch((e) => e);
    expect(err).toBeInstanceOf(PaymentOutcomeUnknownError);
    expect(err.transaction).toBe(FAKE_TX);
    expect(api.calls.filter((c) => c.paid)).toHaveLength(1);
  });

  it("retries transient errors that happen before any payment", async () => {
    const { api, s, client } = setup({ flaky: [503, 429] });
    const { receipt } = await client.getPaid("/api/x402/v1/brief", "$0.01");
    expect(receipt?.transaction).toBe(FAKE_TX);
    expect(api.calls).toHaveLength(4);
    expect(s.signed).toHaveLength(1);
  });

  it("passes query parameters through", async () => {
    const { api, client } = setup();
    await client.getPaid("/api/x402/v1/event-risk", "$0.05", { days: 14, minImportance: 3 });
    expect(api.calls[0]!.url).toBe("/api/x402/v1/event-risk?days=14&minImportance=3");
  });

  it("explains that paid calls need a wallet", async () => {
    const client = new BiqClient({ fetch: mockBiq().fetch });
    await expect(client.getPaid("/api/x402/v1/brief", "$0.01")).rejects.toThrow(/SOLANA_KEYPAIR_PATH/);
  });
});

describe("free calls and quotes", () => {
  it("retries a flaky free endpoint", async () => {
    const api = mockBiq({ flaky: [503] });
    const client = new BiqClient({ fetch: api.fetch, sleep: noSleep });
    const body = await client.getFree<{ data: { title: string } }>("/api/x402/v1/sample");
    expect(body.data.title).toBe("Bitcoin Network");
    expect(api.calls).toHaveLength(2);
  });

  it("never pays from getFree", async () => {
    const client = new BiqClient({ fetch: mockBiq().fetch, sleep: noSleep });
    await expect(client.getFree("/api/x402/v1/brief")).rejects.toBeInstanceOf(BiqError);
  });

  it("quotes the Solana price without paying", async () => {
    const api = mockBiq();
    const client = new BiqClient({ fetch: api.fetch });
    const q = await client.quote("/api/x402/v1/brief");
    expect(q.amountUsd).toBe("$0.01");
    expect(q.solana?.payTo).toBe("HJF8qQWbgwHM3yzVSnsGDupTaZ2mfpjwwyzUfgqwvZUu");
    expect(api.calls.every((c) => !c.paid)).toBe(true);
  });
});
