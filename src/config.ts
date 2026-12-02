/**
 * Static facts about the Blockchain IQ x402 API that this project relies on.
 * Source: the public catalog at https://www.blockchainiq.co/api/x402/v1
 */

export const BIQ_BASE_URL = "https://www.blockchainiq.co";

/**
 * Blockchain IQ Listing Partner tag for this project. Sent as the
 * `x-biq-partner` header on every request; it never changes the price.
 * Override with BIQ_PARTNER_TAG, or set it to an empty string to send none.
 */
export const BIQ_PARTNER_TAG = "renhe";
export const BIQ_PARTNER_HEADER = "x-biq-partner";

/** CAIP-2 id of Solana mainnet, as used by x402 v2. */
export const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";

/** Circle USDC mint on Solana mainnet. */
export const USDC_SOLANA_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** USDC has 6 decimals on every chain Blockchain IQ accepts. */
export const USDC_DECIMALS = 6;

/**
 * Blockchain IQ's published Solana payTo address. A 402 that asks us to pay
 * anyone else is refused before anything is signed. Blockchain IQ rotated this
 * address in its catalog (paymentRails) by 2026-12-02; the previous one was
 * 473o2o4QaubXvvAFr9jikTCEirA6xhpzMSBxJpbTocLf. If paid calls start being refused,
 * compare with https://www.blockchainiq.co/api/x402/v1 and update here.
 */
export const BIQ_SOLANA_PAY_TO = "HJF8qQWbgwHM3yzVSnsGDupTaZ2mfpjwwyzUfgqwvZUu";

export const SOLSCAN_TX = (signature: string) => `https://solscan.io/tx/${signature}`;

/** Resources this project knows about, with the catalog price we expect to be asked. */
export const RESOURCES = {
  sample: { path: "/api/x402/v1/sample", price: "free" },
  freeDashboards: { path: "/api/x402/v1/free/dashboards", price: "free" },
  freeDashboard: (slug: string) => ({ path: `/api/x402/v1/free/dashboards/${encodeURIComponent(slug)}`, price: "free" }),
  brief: { path: "/api/x402/v1/brief", price: "$0.01" },
  eventRisk: { path: "/api/x402/v1/event-risk", price: "$0.05" },
  macro: { path: "/api/x402/v1/macro", price: "$0.05" },
  network: (chain: string) => ({ path: `/api/x402/v1/network/${encodeURIComponent(chain)}`, price: "$0.03" }),
} as const;
