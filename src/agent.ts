import { generateText, stepCountIs, type LanguageModel } from "ai";
import { BiqClient } from "./client.js";
import { createBiqTools } from "./tools.js";
import { atomicToUsd } from "./budget.js";

export const SYSTEM_PROMPT = `You are a market weather forecaster with a small USDC wallet.
Every data tool says its price. You are spending real money, so:
- Always start with marketBrief (the cheapest paid call).
- Buy more data only if it changes the forecast. Prefer the FREE dashboard to paid macro data.
- If a tool returns ok:false with doNotRetry, do not call it again.
- Never invent numbers: every figure in the forecast must come from a tool result.

Write the forecast in this shape (plain text, under 250 words):
HEADLINE: one line, weather metaphor + the main driver.
SKIES: one line per coin (BTC, ETH, SOL, XRP) with price, 24h and 7d moves.
FRONTS: the scheduled events that matter in the window, with dates and ET times.
OUTLOOK: two or three sentences on what to watch and why.
RECEIPTS: for each paid call, the resource, what it cost and the transaction signature.
End with: "Market data from Blockchain IQ. Not investment advice."`;

export interface WeatherAgentResult {
  text: string;
  spent: string;
  steps: number;
  receipts: BiqClient["receipts"];
}

export async function runWeatherAgent(opts: {
  model: LanguageModel;
  client: BiqClient;
  prompt?: string;
  maxSteps?: number;
}): Promise<WeatherAgentResult> {
  const { model, client } = opts;
  const result = await generateText({
    model,
    system: SYSTEM_PROMPT,
    prompt:
      opts.prompt ??
      `Today is ${new Date().toISOString().slice(0, 10)}. Your budget is ${atomicToUsd(client.budget.remaining)}. Write this week's crypto market weather report.`,
    tools: createBiqTools(client),
    stopWhen: stepCountIs(opts.maxSteps ?? 6),
  });
  return { text: result.text, spent: atomicToUsd(client.budget.spent), steps: result.steps.length, receipts: client.receipts };
}
