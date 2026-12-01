import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSignerFromEnv, WalletConfigError } from "../src/wallet.js";

describe("wallet config", () => {
  it("explains what is missing", async () => {
    await expect(loadSignerFromEnv({})).rejects.toBeInstanceOf(WalletConfigError);
  });
  it("rejects a malformed keypair file without echoing its contents", async () => {
    const dir = await mkdtemp(join(tmpdir(), "biq-"));
    const f = join(dir, "bad.json");
    await writeFile(f, "[1,2,3]");
    const err = await loadSignerFromEnv({ SOLANA_KEYPAIR_PATH: f }).catch((e) => e);
    expect(err).toBeInstanceOf(WalletConfigError);
    expect(String(err.message)).not.toContain("1,2,3");
  });
  it("rejects a bad base58 key", async () => {
    await expect(loadSignerFromEnv({ SOLANA_PRIVATE_KEY: "0OIl" })).rejects.toBeInstanceOf(WalletConfigError);
  });
  it("loads a throwaway keypair file", async () => {
    // Fresh random key generated in the test, never funded, never stored.
    const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const pk8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey));
    const seed = pk8.slice(-32);
    const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
    const dir = await mkdtemp(join(tmpdir(), "biq-"));
    const f = join(dir, "kp.json");
    await writeFile(f, JSON.stringify([...seed, ...pub]));
    const signer = await loadSignerFromEnv({ SOLANA_KEYPAIR_PATH: f });
    expect(signer.address).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  });
});
