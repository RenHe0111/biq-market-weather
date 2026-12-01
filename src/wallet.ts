import { readFile } from "node:fs/promises";
import { createKeyPairSignerFromBytes, getBase58Encoder, type KeyPairSigner } from "@solana/kit";
import { ExactSvmScheme, toClientSvmSigner } from "@x402/svm";

export class WalletConfigError extends Error {
  override name = "WalletConfigError";
}

/**
 * Load the payer from the environment. The key is read into memory only;
 * it is never printed, logged or written anywhere.
 *
 * - SOLANA_KEYPAIR_PATH: path to a Solana CLI keypair file (JSON array of 64 bytes)
 * - SOLANA_PRIVATE_KEY:  base58-encoded 64-byte secret key (Phantom-style export)
 */
export async function loadSignerFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<KeyPairSigner> {
  let bytes: Uint8Array;
  if (env.SOLANA_KEYPAIR_PATH) {
    let raw: string;
    try {
      raw = await readFile(env.SOLANA_KEYPAIR_PATH, "utf8");
    } catch (e) {
      throw new WalletConfigError(`Cannot read SOLANA_KEYPAIR_PATH (${(e as NodeJS.ErrnoException).code ?? "error"}).`);
    }
    let arr: unknown;
    try {
      arr = JSON.parse(raw);
    } catch {
      throw new WalletConfigError("SOLANA_KEYPAIR_PATH is not a JSON keypair file.");
    }
    if (!Array.isArray(arr) || arr.length !== 64 || !arr.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      throw new WalletConfigError("SOLANA_KEYPAIR_PATH must contain a JSON array of 64 bytes.");
    }
    bytes = Uint8Array.from(arr as number[]);
  } else if (env.SOLANA_PRIVATE_KEY) {
    try {
      bytes = new Uint8Array(getBase58Encoder().encode(env.SOLANA_PRIVATE_KEY.trim()));
    } catch {
      throw new WalletConfigError("SOLANA_PRIVATE_KEY is not valid base58.");
    }
    if (bytes.length !== 64) throw new WalletConfigError("SOLANA_PRIVATE_KEY must decode to 64 bytes.");
  } else {
    throw new WalletConfigError("No wallet: set SOLANA_KEYPAIR_PATH or SOLANA_PRIVATE_KEY (see .env.example).");
  }
  try {
    return await createKeyPairSignerFromBytes(bytes);
  } finally {
    bytes.fill(0);
  }
}

/** x402 "exact" scheme client for Solana, signing with the given keypair. */
export function solanaScheme(signer: KeyPairSigner, rpcUrl = process.env.SOLANA_RPC_URL) {
  return new ExactSvmScheme(toClientSvmSigner(signer), rpcUrl ? { rpcUrl } : undefined);
}
