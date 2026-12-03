# BIQ Market Weather

**An AI agent with a wallet and a budget.** A [Vercel AI SDK](https://ai-sdk.dev) agent decides which
[Blockchain IQ](https://www.blockchainiq.co) data is worth buying, pays for each call itself over
[x402](https://www.x402.org) with USDC on Solana, and turns what it bought into a short
**market weather report**: skies for BTC/ETH/SOL/XRP, the pressure fronts (scheduled macro events) coming
in, and an itemised receipt with the on-chain signature behind every paid figure.

Entry for the Blockchain IQ Happy Holidays Build Contest, **Vercel AI SDK slot**.

> **Blockchain IQ referral:** the data in this project comes from [Blockchain IQ](https://www.blockchainiq.co/pricing?ref=renhe0111) — if you subscribe through [this link](https://www.blockchainiq.co/pricing?ref=renhe0111), the author earns referral pay at no extra cost to you. ([Partner page](https://www.blockchainiq.co/partners/renhe0111))
>
> **Full catalogue:** all 60 Blockchain IQ x402 resources, with prices, are listed in [CATALOG.md](CATALOG.md) ([live catalogue](https://www.blockchainiq.co/api/x402/v1?partner=renhe)). This project is a Blockchain IQ Listing Partner: its requests carry the `x-biq-partner: renhe` header, which never changes the price.

```
MARKET WEATHER  as of 2026-12-01T01:00:00.000Z
----------------------------------------------------------------
BTC    $91,234.5  24h  +1.20%  7d  -4.50%  FAIR     light headwind
SOL       $142.1  24h  -5.20%  7d -13.00%  SQUALLS  gale-force headwind

Pressure: RISING (2 scheduled event(s) in the next 48h, 1 high-importance)
  FRONT 2026-12-02 10:00 ET  ISM Manufacturing PMI [Macro]
        2026-12-02 --:-- ET  Treasury 3-year auction [Treasury]

Paid $0.01 USDC on solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp
Transaction: <signature>
Explorer:    https://solscan.io/tx/<signature>
```
(illustrative numbers)

## Use it in your own project

Install from npm ([biq-market-weather](https://www.npmjs.com/package/biq-market-weather)):

```bash
npm install biq-market-weather
npx biq-weather-check     # live, free: checks the API and shows the brief's price, pays nothing
```

Or straight from GitHub (it builds itself on install): `npm install github:RenHe0111/biq-market-weather`

```ts
import { BiqClient } from "biq-market-weather";

const client = new BiqClient();                       // free calls work without a wallet
const sample = await client.getFree("/api/x402/v1/sample");
```

Paid calls need a wallet and a `Budget`; see `src/cli/paid-call.ts` for the full pattern.

## Quick start (no LLM key needed)

Requirements: Node.js 20.19 or newer, and a Solana wallet holding at least **$0.01 USDC** on mainnet.
No SOL is needed: Blockchain IQ's facilitator pays the network fee.

```bash
git clone <this repo> biq-market-weather
cd biq-market-weather
npm ci
npm test                  # 36 offline tests, mocked 402 flow, spends nothing
npm run free-check        # live, free: sample + free dashboards + the brief's price (no payment)
npm run paid-call:dry     # live: shows the exact 402 price and payee, pays nothing

cp .env.example .env      # then set ONE of:
#   SOLANA_KEYPAIR_PATH=/path/to/keypair.json   (Solana CLI JSON keypair)
#   SOLANA_PRIVATE_KEY=<base58 secret>          (Phantom / Solflare export)
npm run paid-call         # pays $0.01 USDC for /api/x402/v1/brief and prints the report + tx signature
```

`npm run paid-call` can never spend more than **$0.01**: its budget is exactly one market brief.
It saves the receipt to `receipts/` (git-ignored).

## The agent (Vercel AI SDK)

```bash
# add to .env: OPENAI_API_KEY=...   (or AI_GATEWAY_API_KEY=... for the Vercel AI Gateway)
npm run agent             # default budget $0.10, at most $0.05 per call
```

The agent gets five tools. Prices are part of each tool description, so the model weighs cost against value:

| Tool | Resource | Price |
|---|---|---|
| `marketBrief` | `/api/x402/v1/brief` | $0.01 |
| `networkActivity` | `/api/x402/v1/network/{chain}` | $0.03 |
| `eventRisk` | `/api/x402/v1/event-risk?days&minImportance` | $0.05 |
| `macroIndicators` | `/api/x402/v1/macro` | $0.05 |
| `freeMacroDashboard` | `/api/x402/v1/free/dashboards/macro-and-rates` | free (compacted from ~170 KB to ~9 KB) |

The system prompt tells it to start with the cheapest call, buy more only when it changes the forecast, never
invent a number, and list a receipt for every paid call. Tools never throw at the model: they return
`{ ok: false, error, kind, doNotRetry }` so it can adapt, and `doNotRetry` stops it from hammering a call the
budget forbids or whose payment state is unknown.

Use the tools in your own app:

```ts
import { generateText, stepCountIs } from "ai";
import { BiqClient, Budget, createBiqTools, loadSignerFromEnv, solanaScheme } from "./src/index.js";

const client = new BiqClient({
  budget: new Budget({ sessionMaxUsd: "$0.10", perCallMaxUsd: "$0.05" }),
  solanaScheme: solanaScheme(await loadSignerFromEnv()),
});
const { text } = await generateText({
  model: "openai/gpt-5-mini",
  tools: createBiqTools(client),
  stopWhen: stepCountIs(6),
  prompt: "What is the market weather this week?",
});
console.log(text, client.receipts);
```

## How payment is handled

Built on the official x402 v2 client packages (`@x402/fetch`, `@x402/core`, `@x402/svm`), no hand-rolled signing.

1. Request the resource. On **HTTP 402**, read the `PAYMENT-REQUIRED` header.
2. **Policy:** keep only `exact` / Solana mainnet / USDC (`EPjF...Dt1v`) / Blockchain IQ's published payee
   (`HJF8qQWbgwHM3yzVSnsGDupTaZ2mfpjwwyzUfgqwvZUu`). Anything else is refused before signing.
3. **Price check:** each call states what it should cost. If the 402 asks for more, nothing is signed.
4. **Budget:** the amount is reserved against a per-call cap and a session cap, then committed only after the
   server settles. x402 spend controls are set to the same cap as a second line of defence.
   Paid calls are serialised, so parallel tool calls cannot overspend together.
5. Sign, retry with `PAYMENT-SIGNATURE`, decode `PAYMENT-RESPONSE` for the transaction signature, and return a
   receipt with a Solscan link.

### Errors and retries

| Situation | What happens |
|---|---|
| Network error / 429 / 5xx **before** any payment | retried with backoff (honours `Retry-After`) |
| Server answers 402 again after payment | `PaymentRejectedError`, reservation released, nothing settled |
| Network error or 5xx **after** a payment was sent | `PaymentOutcomeUnknownError`, **never retried**, counted as spent, tx signature included when known |
| Wrong chain / asset / payee | `PaymentPolicyError`, nothing signed |
| Price above the call's price or the remaining budget | `BudgetError`, nothing signed |
| Free endpoint unexpectedly asks for payment | `BiqError`, free calls never pay |
| Missing or malformed wallet config | `WalletConfigError` with what to fix (the key itself is never printed) |

## Secrets

- The wallet key is read only from `SOLANA_KEYPAIR_PATH` or `SOLANA_PRIVATE_KEY` at run time, kept in memory as a
  non-extractable WebCrypto key, and the raw bytes are zeroed after import. Only the public address is printed.
- `.env`, keypair files and `receipts/` are git-ignored; `.env.example` holds placeholders only.
- `npm run check-secrets` scans every tracked file for keypair arrays, base58 secrets, API keys and PEM keys.

## Tests

`npm test` runs 36 offline tests with an in-memory Blockchain IQ mock that issues real x402 `PAYMENT-REQUIRED` /
`PAYMENT-RESPONSE` headers and a fake signer, so no key and no money are involved. They cover the full
402 -> pay -> retry flow, rail selection, price, payee and asset refusal, per-call and session budgets,
concurrency, refused payments, no-retry-after-payment, transient retries, the AI SDK tools, and an agent run with
the AI SDK mock language model.

```bash
npm test
npm run typecheck
npm run check-secrets
```

## Project layout

```
src/
  client.ts     x402 client: policy, price check, budget, retries, receipts
  budget.ts     exact USDC arithmetic (bigint) and the spend ledger
  wallet.ts     signer from env, Solana exact scheme
  tools.ts      Vercel AI SDK tools
  agent.ts      the weather agent (generateText + tools + stopWhen)
  weather.ts    deterministic market weather renderer
  compact.ts    shrinks free dashboards for model context
  cli/          free-check, paid-call, agent, check-secrets
test/           vitest suites + Blockchain IQ mock
CATALOG.md      all 60 Blockchain IQ x402 resources with prices
```

## License

MIT. Market data from Blockchain IQ. Not investment advice.
