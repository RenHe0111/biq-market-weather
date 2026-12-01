/**
 * The AI agent: a Vercel AI SDK model that decides which Blockchain IQ data to buy
 * within a hard USDC budget, then writes a market weather report with receipts.
 *
 * Needs a wallet (as for paid-call) and one model key:
 *   OPENAI_API_KEY      (+ optional OPENAI_MODEL, default gpt-5-mini), or
 *   AI_GATEWAY_API_KEY  (+ optional AI_MODEL, default openai/gpt-5-mini)
 */
import { openai } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import { runWeatherAgent } from "../agent.js";
import { Budget } from "../budget.js";
import { BiqClient } from "../client.js";
import { loadSignerFromEnv, solanaScheme } from "../wallet.js";
import { loadDotEnv } from "./env.js";

loadDotEnv();

function pickModel(): LanguageModel {
  if (process.env.OPENAI_API_KEY) return openai(process.env.OPENAI_MODEL ?? "gpt-5-mini");
  if (process.env.AI_GATEWAY_API_KEY) return process.env.AI_MODEL ?? "openai/gpt-5-mini";
  throw new Error("Set OPENAI_API_KEY or AI_GATEWAY_API_KEY to run the agent (or use `npm run paid-call`, which needs no model).");
}

try {
  const model = pickModel();
  const budget = new Budget({
    sessionMaxUsd: process.env.BIQ_BUDGET_USD ?? "$0.10",
    perCallMaxUsd: process.env.BIQ_MAX_PER_CALL_USD ?? "$0.05",
  });
  const signer = await loadSignerFromEnv();
  console.log(`Payer: ${signer.address}  budget: ${process.env.BIQ_BUDGET_USD ?? "$0.10"}`);
  const client = new BiqClient({
    budget,
    solanaScheme: solanaScheme(signer),
    onReceipt: (r) => console.log(`  paid ${r.amountUsd} for ${r.path}  tx ${r.transaction ?? "?"}`),
  });
  const out = await runWeatherAgent({ model, client });
  console.log("");
  console.log(out.text);
  console.log("");
  console.log(`Spent ${out.spent} in ${out.receipts.length} paid call(s) over ${out.steps} step(s).`);
} catch (e) {
  const err = e as Error;
  console.error(`${err.name}: ${err.message}`);
  process.exit(1);
}
