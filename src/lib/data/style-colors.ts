import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/paginate";
import { listJobs } from "@/lib/data/jobs";
import { lineQty, type CalcLine } from "@/lib/estimate-calc";
import { colorKey, uniqueColorLabels } from "@/lib/style-color";

/**
 * Colors already quoted on this catalog style — including jobs that have
 * not sold yet — so the next estimate can pick Seagull instead of retyping.
 */
export async function listColorsForProduct(
  productId: string,
): Promise<string[]> {
  const id = productId.trim();
  if (!id) return [];
  const supabase = await createClient();
  const [{ data: product }, { data: lines }] = await Promise.all([
    supabase.from("products").select("color").eq("id", id).maybeSingle(),
    supabase
      .from("estimate_line_items")
      .select("color")
      .eq("product_id", id)
      .not("color", "is", null)
      .limit(500),
  ]);
  const spellings = [
    (product?.color as string | null) ?? "",
    ...((lines ?? []) as { color: string | null }[]).map((r) => r.color ?? ""),
  ];
  return uniqueColorLabels(spellings);
}

export interface ColorwayCustomer {
  id: string;
  name: string;
}

export interface ColorwaySale {
  productId: string;
  name: string;
  manufacturer: string | null;
  style: string | null;
  color: string;
  colorKey: string;
  jobs: number;
  units: number;
  lineUnits: string[];
  customers: ColorwayCustomer[];
}

interface ColorLine extends CalcLine {
  product_id: string | null;
  color: string | null;
  option_id: string;
}

/**
 * How much of each color actually sold, and which customers have it.
 * Groups by catalog style + color on the line — never by cloning products.
 */
export async function getColorwaySales(): Promise<ColorwaySale[]> {
  const supabase = await createClient();
  const jobs = (await listJobs()).filter((j) => j.option_id);
  if (!jobs.length) return [];

  const optionIds = [...new Set(jobs.map((j) => j.option_id))] as string[];
  const jobsForOption = new Map<
    string,
    { customerId: string; customerName: string }[]
  >();
  for (const j of jobs) {
    if (!j.option_id) continue;
    const list = jobsForOption.get(j.option_id) ?? [];
    list.push({
      customerId: j.customer_id,
      customerName: (j.customer_name ?? "").trim() || "Customer",
    });
    jobsForOption.set(j.option_id, list);
  }

  const rows = await fetchAll<ColorLine>((from, to) =>
    supabase
      .from("estimate_line_items")
      .select(
        "option_id, product_id, color, line_type, sqft, length_in, width_in, measure_unit, material_rate, labor_rate, installed_rate, flat_amount, waste_pct, material_cost, labor_cost, quantity, unit",
      )
      .in("option_id", optionIds)
      .not("product_id", "is", null)
      .not("color", "is", null)
      .range(from, to),
  );
  if (!rows.length) return [];

  const ids = [...new Set(rows.map((r) => r.product_id).filter(Boolean))] as string[];
  const { data: prods } = await supabase
    .from("products")
    .select("id, name, manufacturer, style")
    .in("id", ids);
  const meta = new Map<
    string,
    { name: string; manufacturer: string | null; style: string | null }
  >();
  for (const p of prods ?? []) {
    meta.set(p.id as string, {
      name: (p.name as string) ?? "Product",
      manufacturer: (p.manufacturer as string) ?? null,
      style: (p.style as string) ?? null,
    });
  }

  const agg = new Map<
    string,
    ColorwaySale & { customerIds: Set<string>; optionIds: Set<string> }
  >();
  for (const r of rows) {
    const pid = r.product_id;
    const key = colorKey(r.color);
    if (!pid || !key) continue;
    const mapKey = `${pid}::${key}`;
    const m = meta.get(pid);
    const cur =
      agg.get(mapKey) ??
      ({
        productId: pid,
        name: m?.name ?? "Product",
        manufacturer: m?.manufacturer ?? null,
        style: m?.style ?? null,
        color: (r.color ?? "").trim(),
        colorKey: key,
        jobs: 0,
        units: 0,
        lineUnits: [],
        customers: [],
        customerIds: new Set<string>(),
        optionIds: new Set<string>(),
      } satisfies ColorwaySale & {
        customerIds: Set<string>;
        optionIds: Set<string>;
      });
    cur.units += lineQty(r);
    cur.lineUnits.push((r.unit || "").trim());
    if (!cur.optionIds.has(r.option_id)) {
      cur.optionIds.add(r.option_id);
      const related = jobsForOption.get(r.option_id) ?? [];
      cur.jobs += related.length || 1;
      for (const job of related) {
        if (cur.customerIds.has(job.customerId)) continue;
        cur.customerIds.add(job.customerId);
        cur.customers.push({ id: job.customerId, name: job.customerName });
      }
    }
    agg.set(mapKey, cur);
  }

  return [...agg.values()]
    .map(({ customerIds: _c, optionIds: _o, ...row }) => ({
      ...row,
      customers: row.customers.sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => b.units - a.units || a.color.localeCompare(b.color));
}
