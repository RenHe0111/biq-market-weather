import { tool } from "ai";
import { z } from "zod";
import { BiqClient, BiqError, PaymentOutcomeUnknownError, type Receipt } from "./client.js";
import { RESOURCES } from "./config.js";
import { atomicToUsd } from "./budget.js";
import { compactDashboard } from "./compact.js";

/** What every tool returns to the model: data plus a receipt, or a readable error. */
export type ToolOutput =
  | { ok: true; data: unknown; paid: string; receipt: Receipt | null; budgetLeft: string }
  | { ok: false; error: string; kind: string; budgetLeft: string; doNotRetry?: boolean };

async function run(client: BiqClient, fn: () => Promise<{ body: unknown; receipt: Receipt | null }>): Promise<ToolOutput> {
  try {
    const { body, receipt } = await fn();
    const data = body && typeof body === "object" && "data" in body ? (body as { data: unknown }).data : body;
    return { ok: true, data, paid: receipt?.amountUsd ?? "$0.00", receipt, budgetLeft: atomicToUsd(client.budget.remaining) };
  } catch (e) {
    const err = e as Error;
    return {
      ok: false,
      error: err.message,
      kind: err.name,
      budgetLeft: atomicToUsd(client.budget.remaining),
      // Tell the model not to hammer a call whose payment state is unknown or that the budget forbids.
      doNotRetry: e instanceof PaymentOutcomeUnknownError || err.name === "BudgetError" || err.name === "PaymentPolicyError",
    };
  }
}

/**
 * Blockchain IQ resources as Vercel AI SDK tools. Prices are in the descriptions so
 * the model can decide what is worth buying; the client enforces them anyway.
 */
export function createBiqTools(client: BiqClient) {
  return {
    marketBrief: tool({
      description:
        `PAID ${RESOURCES.brief.price}. Opening call: BTC, ETH, SOL, XRP price with 24h/7d/30d moves and rank, ` +
        "scheduled events in the next 48 hours and short risk flags. Call this first.",
      inputSchema: z.object({}),
      execute: async () => run(client, () => client.getPaid(RESOURCES.brief.path, RESOURCES.brief.price)),
    }),
    eventRisk: tool({
      description:
        `PAID ${RESOURCES.eventRisk.price}. Scheduled market-moving events (US data, FOMC/ECB/BoJ, Treasury auctions, ` +
        "crypto and regulatory milestones) for the next N days with importance 1-3. Only buy if the brief's 48h window is not enough.",
      inputSchema: z.object({
        days: z.number().int().min(1).max(90).default(7),
        minImportance: z.number().int().min(1).max(3).default(2),
      }),
      execute: async ({ days, minImportance }) =>
        run(client, () => client.getPaid(RESOURCES.eventRisk.path, RESOURCES.eventRisk.price, { days, minImportance })),
    }),
    macroIndicators: tool({
      description:
        `PAID ${RESOURCES.macro.price}. Latest US growth, inflation, jobs and rates indicators with prior values, plus WTI, gold and silver.`,
      inputSchema: z.object({}),
      execute: async () => run(client, () => client.getPaid(RESOURCES.macro.path, RESOURCES.macro.price)),
    }),
    networkActivity: tool({
      description:
        `PAID ${RESOURCES.network("btc").price}. On-chain activity for one chain (transactions, active addresses, fees). ` +
        "Use a symbol like btc, eth, sol or xrp.",
      inputSchema: z.object({ chain: z.string().min(2).max(40) }),
      execute: async ({ chain }) => {
        const r = RESOURCES.network(chain);
        return run(client, () => client.getPaid(r.path, r.price));
      },
    }),
    freeMacroDashboard: tool({
      description:
        "FREE. The Macro and Rates dashboard: Fed corridor, Treasury curve, inflation, jobs, with the latest reading and an analyst read per chart. Prefer it over macroIndicators when budget is tight.",
      inputSchema: z.object({}),
      execute: async () =>
        run(client, async () => ({
          body: { data: compactDashboard(await client.getFree(RESOURCES.freeDashboard("macro-and-rates").path)) },
          receipt: null,
        })),
    }),
  };
}

export { BiqError };
