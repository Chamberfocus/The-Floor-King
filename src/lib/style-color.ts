/**
 * Color of a job, kept apart from the catalog style.
 *
 * Mill price books are often one row per style. The catalog product is that
 * style (price, mill, SKU). The color is written on the estimate line so
 * sales, the warehouse, and customer history can find it without cloning a
 * product per colorway.
 */
import {
  familyFromCatalogCategory,
  familyTakesJobColor,
} from "@/lib/flooring-knowledge/families";

export function colorKey(color: string | null | undefined): string {
  return (color ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** The spelling we have seen most often, so "Seagull" and "seagull" stay one color. */
export function preferredColorLabel(spellings: string[]): string {
  const counts = new Map<string, { label: string; n: number }>();
  for (const raw of spellings) {
    const label = raw.trim().replace(/\s+/g, " ");
    if (!label) continue;
    const key = label.toLowerCase();
    const cur = counts.get(key);
    if (!cur) counts.set(key, { label, n: 1 });
    else {
      cur.n += 1;
      if (label !== label.toLowerCase() && cur.label === cur.label.toLowerCase()) {
        cur.label = label;
      }
    }
  }
  let best: { label: string; n: number } | null = null;
  for (const cur of counts.values()) {
    if (!best || cur.n > best.n) best = cur;
  }
  return best?.label ?? "";
}

export function uniqueColorLabels(spellings: string[]): string[] {
  const byKey = new Map<string, string[]>();
  for (const raw of spellings) {
    const key = colorKey(raw);
    if (!key) continue;
    const list = byKey.get(key) ?? [];
    list.push(raw);
    byKey.set(key, list);
  }
  return [...byKey.values()]
    .map((group) => preferredColorLabel(group))
    .sort((a, b) => a.localeCompare(b));
}

export function categoryTakesJobColor(
  category: string | null | undefined,
): boolean {
  return familyTakesJobColor(familyFromCatalogCategory(category));
}
