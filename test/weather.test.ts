import { describe, expect, it } from "vitest";
import { pressure, renderWeather, skyFor, windFor } from "../src/weather.js";
import { BRIEF } from "./mock-biq.js";

describe("market weather", () => {
  it("maps moves to skies and wind", () => {
    expect(skyFor(4)).toBe("CLEAR");
    expect(skyFor(0.5)).toBe("FAIR");
    expect(skyFor(-1)).toBe("OVERCAST");
    expect(skyFor(-5)).toBe("SQUALLS");
    expect(skyFor(-9)).toBe("STORM");
    expect(skyFor(null)).toBe("NO DATA");
    expect(windFor(-13)).toBe("gale-force headwind");
    expect(windFor(1)).toBe("calm");
  });
  it("counts high-importance events as fronts", () => {
    expect(pressure(BRIEF.events).level).toBe("RISING");
    expect(pressure([...BRIEF.events, { ...BRIEF.events[0]! }]).level).toBe("HIGH");
  });
  it("renders a stable report", () => {
    const out = renderWeather(BRIEF);
    expect(out).toContain("BTC");
    expect(out).toContain("SQUALLS");
    expect(out).toContain("FRONT 2026-12-02 10:00 ET  ISM Manufacturing PMI");
    expect(out).toContain("Advisories:");
  });
});
