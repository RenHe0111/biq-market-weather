/**
 * The one-command paid call: buys the $0.01 market brief over x402 on Solana
 * and prints it as a market weather report with an on-chain receipt.
 *
 *   npm run paid-call:dry   # shows the price, pays nothing, needs no wallet
 *   npm run paid-call       # pays $0.01 USDC from SOLANA_KEYPAIR_PATH / SOLANA_PRIVATE_KEY
 */
import { mkdir, writeFile } from "node:fs/promises";
import { Budget } from "../budget.js";
import { BiqClient, BiqError } from "../client.js";
import { RESOURCES } from "../config.js";
import { loadSignerFromEnv, solanaScheme } from "../wallet.js";
import { renderWeather, type Brief } from "../weather.js";
import { loadDotEnv } from "./env.js";

loadDotEnv();
const dryRun = process.argv.includes("--dry-run");

try {
  // A budget of exactly one brief: this script can never spend more than $0.01.
  const budget = new Budget({ sessionMaxUsd: RESOURCES.brief.price, perCallMaxUsd: RESOURCES.brief.price });

  const quoteClient = new BiqClient({ budget });
  const q = await quoteClient.quote(RESOURCES.brief.path);
  if (!q.solana) throw new BiqError("No Solana USDC payment option to Blockchain IQ's payTo was offered. Not paying.");
  console.log(`Price check: ${q.resource ?? RESOURCES.brief.path} asks ${q.amountUsd} USDC on Solana, payTo ${q.solana.payTo}`);

  if (dryRun) {
    console.log("Dry run: nothing was signed or paid.");
    process.exit(0);
  }

  const signer = await loadSignerFromEnv();
  console.log(`Payer: ${signer.address}`);
  const client = new BiqClient({ budget, solanaScheme: solanaScheme(signer) });
  const { body, receipt } = await client.getPaid<{ data: Brief }>(RESOURCES.brief.path, RESOURCES.brief.price);

  console.log("");
  console.log(renderWeather(body.data));
  console.log("");
  if (receipt) {
    console.log(`Paid ${receipt.amountUsd} USDC on ${receipt.network}`);
    console.log(`Transaction: ${receipt.transaction ?? "(server did not return a signature)"}`);
    if (receipt.explorerUrl) console.log(`Explorer:    ${receipt.explorerUrl}`);
    await mkdir("receipts", { recursive: true });
    const file = `receipts/${receipt.paidAt.replace(/[:.]/g, "-")}.json`;
    await writeFile(file, JSON.stringify(receipt, null, 2) + "\n");
    console.log(`Receipt saved to ${file}`);
  } else {
    console.log("The server answered without asking for payment, so nothing was paid.");
  }
  console.log("Market data from Blockchain IQ. Not investment advice.");
} catch (e) {
  const err = e as Error;
  console.error(`${err.name}: ${err.message}`);
  process.exit(1);
}
