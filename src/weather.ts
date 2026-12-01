/**
 * Deterministic "market weather" from the Blockchain IQ market brief.
 * No LLM involved: the same brief always gives the same forecast.
 */

export interface BriefCoin {
  coinId: string;
  symbol: string;
  price: number | null;
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
  marketCapRank: number | null;
}
export interface BriefEvent {
  date: string;
  time: string | null;
  title: string;
  category: string;
  importance: number;
}
export interface Brief {
  asOf: string;
  coins: BriefCoin[];
  events: BriefEvent[];
  flags: string[];
}

export type Sky = "CLEAR" | "FAIR" | "OVERCAST" | "SQUALLS" | "STORM" | "NO DATA";

/** 24h move sets the sky; a large 7d move raises the wind. */
export function skyFor(change24h: number | null): Sky {
  if (change24h == null || !Number.isFinite(change24h)) return "NO DATA";
  if (change24h >= 3) return "CLEAR";
  if (change24h >= 0) return "FAIR";
  if (change24h > -3) return "OVERCAST";
  if (change24h > -7) return "SQUALLS";
  return "STORM";
}

export function windFor(change7d: number | null): string {
  if (change7d == null || !Number.isFinite(change7d)) return "calm (no 7d data)";
  const a = Math.abs(change7d);
  const dir = change7d >= 0 ? "tailwind" : "headwind";
  if (a < 2) return "calm";
  if (a < 6) return `light ${dir}`;
  if (a < 12) return `strong ${dir}`;
  return `gale-force ${dir}`;
}

/** Each high-importance event in the next 48h is a pressure front. */
export function pressure(events: BriefEvent[]): { level: "HIGH" | "RISING" | "STEADY"; fronts: BriefEvent[] } {
  const fronts = events.filter((e) => e.importance >= 3);
  const level = fronts.length >= 2 ? "HIGH" : fronts.length === 1 || events.length >= 3 ? "RISING" : "STEADY";
  return { level, fronts };
}

const pct = (n: number | null) => (n == null ? "  n/a " : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`.padStart(7));
const usd = (n: number | null) =>
  n == null ? "n/a" : `$${n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 4 : 2 })}`;

export function renderWeather(brief: Brief): string {
  const lines: string[] = [];
  lines.push(`MARKET WEATHER  as of ${brief.asOf}`);
  lines.push("-".repeat(64));
  for (const c of brief.coins) {
    lines.push(
      `${c.symbol.toUpperCase().padEnd(4)} ${usd(c.price).padStart(12)}  24h ${pct(c.change24h)}  7d ${pct(c.change7d)}  ` +
        `${skyFor(c.change24h).padEnd(8)} ${windFor(c.change7d)}`,
    );
  }
  const p = pressure(brief.events);
  lines.push("");
  lines.push(`Pressure: ${p.level} (${brief.events.length} scheduled event(s) in the next 48h, ${p.fronts.length} high-importance)`);
  for (const e of brief.events.slice(0, 6)) {
    lines.push(`  ${e.importance >= 3 ? "FRONT" : "     "} ${e.date} ${e.time ?? "--:--"} ET  ${e.title} [${e.category}]`);
  }
  if (brief.flags.length) {
    lines.push("");
    lines.push("Advisories:");
    for (const f of brief.flags) lines.push(`  - ${f}`);
  }
  return lines.join("\n");
}
