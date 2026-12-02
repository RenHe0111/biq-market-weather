#!/usr/bin/env node
/**
 * Free smoke test: no wallet, no payment. Confirms the API is reachable and shows
 * what the catalog says the paid call will cost.
 */
import { BiqClient } from "../client.js";
import { RESOURCES } from "../config.js";

const client = new BiqClient();

const sample = await client.getFree<{ data: { title: string; asOf: string; transactions: { value: number } } }>(RESOURCES.sample.path);
console.log(`Free sample OK: ${sample.data.title}, ${sample.data.asOf}, ${sample.data.transactions.value.toLocaleString("en-US")} transactions`);

const dashboards = await client.getFree<{ data: { slug: string; title: string }[] }>(RESOURCES.freeDashboards.path);
console.log(`Free dashboards: ${dashboards.data.map((d) => d.slug).join(", ")}`);

const q = await client.quote(RESOURCES.brief.path);
if (!q.solana) {
  console.error("The market brief did not offer a Solana USDC option to Blockchain IQ's payTo. Not safe to pay.");
  process.exit(1);
}
console.log(`Paid call price (no payment made): ${RESOURCES.brief.path} costs ${q.amountUsd} USDC on Solana, payTo ${q.solana.payTo}`);
