import { describe, expect, it } from "vitest";
import { Budget } from "../src/budget.js";
import { BiqClient } from "../src/client.js";
import { fakeScheme, mockBiq, noSleep } from "./mock-biq.js";

function capturing(partnerTag?: string) {
  const api = mockBiq();
  const seen: (string | null)[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input as RequestInfo, init);
    seen.push(req.headers.get("x-biq-partner"));
    return api.fetch(req);
  };
  const s = fakeScheme();
  const client = new BiqClient({
    fetch,
    solanaScheme: s.scheme,
    budget: new Budget({ sessionMaxUsd: "$0.10", perCallMaxUsd: "$0.05" }),
    sleep: noSleep,
    ...(partnerTag === undefined ? {} : { partnerTag }),
  });
  return { client, seen };
}

describe("Listing Partner tag", () => {
  it("sends x-biq-partner: renhe on the 402 probe and on the paid retry", async () => {
    const { client, seen } = capturing();
    await client.getPaid("/api/x402/v1/brief", "$0.01");
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every((v) => v === "renhe")).toBe(true);
  });

  it("sends the tag on free calls too", async () => {
    const { client, seen } = capturing();
    await client.getFree("/api/x402/v1/sample");
    expect(seen).toEqual(["renhe"]);
  });

  it("can be overridden or turned off", async () => {
    const a = capturing("someone-else");
    await a.client.getFree("/api/x402/v1/sample");
    expect(a.seen).toEqual(["someone-else"]);
    const b = capturing("");
    await b.client.getFree("/api/x402/v1/sample");
    expect(b.seen).toEqual([null]);
  });
});
