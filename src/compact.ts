/**
 * Free dashboards are ~170 KB of chart points: far too much for a model context.
 * Keep each panel's title, analyst read and latest reading(s) only.
 */
interface Point { t: string; v: number | null }
interface Panel {
  panelSlug: string;
  title: string;
  kind: string;
  analyst_read?: string | null;
  data?: {
    asOf?: string;
    unit?: string;
    series?: { name: string; points: Point[] }[];
    bars?: { label: string; value: number; detail?: string }[];
  };
}

export interface CompactPanel {
  panel: string;
  title: string;
  asOf: string | null;
  unit: string | null;
  latest: { name: string; value: number | null; at: string | null }[];
  read: string | null;
}

export function compactDashboard(body: unknown, maxReadChars = 400): { title: string; panels: CompactPanel[] } {
  const data = (body as { data?: { dashboard?: { title?: string }; panels?: Panel[] } })?.data ?? {};
  const panels = (data.panels ?? []).map((p): CompactPanel => {
    const latest: CompactPanel["latest"] = [];
    for (const s of p.data?.series ?? []) {
      const last = [...s.points].reverse().find((pt) => pt.v != null);
      latest.push({ name: s.name, value: last?.v ?? null, at: last?.t?.slice(0, 10) ?? null });
    }
    for (const b of (p.data?.bars ?? []).slice(0, 10)) latest.push({ name: b.label, value: b.value, at: null });
    const read = p.analyst_read ?? null;
    return {
      panel: p.panelSlug,
      title: p.title,
      asOf: p.data?.asOf ?? null,
      unit: p.data?.unit ?? null,
      latest,
      read: read && read.length > maxReadChars ? read.slice(0, maxReadChars) + "..." : read,
    };
  });
  return { title: data.dashboard?.title ?? "", panels };
}
