import { describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { runWeatherAgent } from "../src/agent.js";
import { Budget } from "../src/budget.js";
import { BiqClient } from "../src/client.js";
import { compactDashboard } from "../src/compact.js";
import { createBiqTools } from "../src/tools.js";
import { FAKE_TX, fakeScheme, mockBiq, noSleep } from "./mock-biq.js";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

function client(budget = new Budget({ sessionMaxUsd: "$0.10", perCallMaxUsd: "$0.05" })) {
  return new BiqClient({ fetch: mockBiq().fetch, solanaScheme: fakeScheme().scheme, budget, sleep: noSleep });
}

describe("AI SDK tools", () => {
  it("marketBrief returns data, price and receipt", async () => {
    const tools = createBiqTools(client());
    const out = await tools.marketBrief.execute!({}, { toolCallId: "t1", messages: [] } as never);
    expect(out).toMatchObject({ ok: true, paid: "$0.01", budgetLeft: "$0.09" });
    expect((out as { receipt: { transaction: string } }).receipt.transaction).toBe(FAKE_TX);
  });

  it("returns a readable, do-not-retry error instead of throwing when the budget is gone", async () => {
    const tools = createBiqTools(client(new Budget({ sessionMaxUsd: "$0.01", perCallMaxUsd: "$0.01" })));
    await tools.marketBrief.execute!({}, { toolCallId: "t1", messages: [] } as never);
    const out = await tools.eventRisk.execute!({ days: 7, minImportance: 2 }, { toolCallId: "t2", messages: [] } as never);
    expect(out).toMatchObject({ ok: false, kind: "BudgetError", doNotRetry: true });
  });

  it("compacts a dashboard to latest readings", () => {
    const c = compactDashboard({
      data: {
        dashboard: { title: "Macro and Rates" },
        panels: [
          {
            panelSlug: "p",
            title: "Policy",
            kind: "time_series",
            analyst_read: "x".repeat(1000),
            data: { asOf: "2026-11-27", unit: "percent", series: [{ name: "EFFR", points: [{ t: "2026-11-20T00:00:00Z", v: 3.8 }, { t: "2026-11-27T00:00:00Z", v: 3.88 }] }] },
          },
        ],
      },
    });
    expect(c.panels[0]!.latest).toEqual([{ name: "EFFR", value: 3.88, at: "2026-11-27" }]);
    expect(c.panels[0]!.read!.length).toBeLessThan(410);
  });
});

describe("weather agent (mock model, mock API)", () => {
  it("lets the model call the paid tool and ends with a report", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [{ type: "tool-call", toolCallId: "c1", toolName: "marketBrief", input: "{}" }],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [{ type: "text", text: "HEADLINE: Squalls over SOL." }],
          finishReason: { unified: "stop", raw: undefined },
          usage,
          warnings: [],
        },
      ] as never,
    });
    const c = client();
    const out = await runWeatherAgent({ model, client: c });
    expect(out.text).toContain("Squalls");
    expect(out.spent).toBe("$0.01");
    expect(out.receipts[0]!.transaction).toBe(FAKE_TX);
    expect(out.steps).toBe(2);
    // The model saw the prices and the tool result.
    const tools = (model.doGenerateCalls[0] as { tools?: { name: string; description?: string }[] }).tools ?? [];
    expect(tools.find((t) => t.name === "marketBrief")?.description).toContain("PAID $0.01");
  });
});
