"use server";

import { revalidatePath } from "next/cache";

/** Spec columns stored as numbers; the rest are graded text (AC3, PEI IV…). */
const NUMERIC_SPECS = new Set([
  "wear_layer_mil",
  "thickness_mm",
  "face_weight_oz",
  "roll_width_ft",
  "sqft_per_box",
  "piece_length_in",
]);
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertRole } from "@/lib/auth";
import { searchCatalog } from "@/lib/data/products";
import { catalogToLineMeasure, redactCatalogCost, roleMaySeeCatalogSell, hydrateCatalogPricing, type CatalogPricePurpose } from "@/lib/catalog-pricing";
import { boxedCartonAreaTakeoffAllowed, familyFromCatalogCategory, type InstallSystem } from "@/lib/flooring-knowledge";
import { getProfile } from "@/lib/auth";
import { catalogUnitFactor, pickedProductUnit } from "@/lib/units";
import {
  catalogProductCategory,
  isLaborCategory,
  LABOR_NOT_A_PRODUCT,
  type Product,
  type ProductCategory,
} from "@/lib/types";
import { reorderAlertsFor, type ReorderAlert } from "@/lib/data/stock-rolls";
import { listColorsForProduct } from "@/lib/data/style-colors";

/** Live catalog search for the estimate material picker. Includes inactive
 *  products (ranked after active) so a discontinued item you know is there is
 *  still findable, and returns a larger, relevance-ranked result set. */
export async function searchCatalogProducts(
  query: string,
  opts: {
    purpose?: CatalogPricePurpose;
    /** Narrow to these categories. Omitted searches the whole catalog. */
    categories?: string[] | null;
    /** Empty-browse words. Not a compatibility rule. */
    browseTokens?: string[] | null;
  } = {},
): Promise<Product[]> {
  const purpose = opts.purpose ?? "sell";
  const [rows, profile] = await Promise.all([
    searchCatalog(query, {
      limit: 60,
      categories: opts.categories,
      browseTokens: opts.browseTokens,
    }),
    getProfile(),
  ]);
  const role = profile?.role ?? null;
  return rows.map((p) => {
    const priced = redactCatalogCost(p, role, purpose);
    if (roleMaySeeCatalogSell(role)) return priced;
    return { ...priced, catalog_sell: null, clearance_price: null };
  });
}

/** Colors already quoted on this catalog style. Empty until the style is used. */
export async function listProductColorways(productId: string): Promise<string[]> {
  const profile = await getProfile();
  if (!profile) return [];
  const id = (productId ?? "").trim();
  if (!id) return [];
  return listColorsForProduct(id);
}

/** Remnant units for catalog picker on-hand mixed-product SUM hide. Default
 *  createClient — office / warehouse / sales can read what RLS allows. */
export async function catalogRemnantAlertsFor(
  productIds: string[],
): Promise<Record<string, ReorderAlert>> {
  const ids = [...new Set((productIds ?? []).filter(Boolean))];
  if (!ids.length) return {};
  try {
    return await reorderAlertsFor(ids);
  } catch {
    return {};
  }
}

export interface ProductFormState {
  error: string | null;
  ok?: boolean;
}

function str(v: FormDataEntryValue | null): string {
  return typeof v === "string" ? v.trim() : "";
}
function money(v: FormDataEntryValue | null): { ok: true; value: number } | { ok: false; error: string } {
  const raw = str(v);
  if (!raw) return { ok: true, value: 0 };
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return { ok: false, error: "Prices must be a number." };
  if (n < 0) return { ok: false, error: "Prices cannot be negative." };
  return { ok: true, value: Math.round(n * 100) / 100 };
}

function readFields(formData: FormData) {
  const material = money(formData.get("material_rate"));
  const labor = money(formData.get("labor_rate"));
  if (!material.ok) return { error: material.error } as const;
  if (!labor.ok) return { error: labor.error } as const;
  const rollRaw = str(formData.get("roll_rate"));
  let rollRate: number | null = null;
  if (rollRaw) {
    const n = parseFloat(rollRaw);
    if (!Number.isFinite(n)) return { error: "Roll price must be a number." } as const;
    if (n < 0) return { error: "Roll price cannot be negative." } as const;
    rollRate = n === 0 ? null : Math.round(n * 100) / 100;
  }
  const rawCategory = str(formData.get("category"));
  if (isLaborCategory(rawCategory)) return { error: LABOR_NOT_A_PRODUCT } as const;
  const category = catalogProductCategory(rawCategory);
  if (!category) return { error: LABOR_NOT_A_PRODUCT } as const;
  return {
    error: null as string | null,
    name: str(formData.get("name")),
    category: category as ProductCategory,
    unit: pickedProductUnit(str(formData.get("unit")), str(formData.get("category"))),
    material_rate: material.value,
    roll_rate: rollRate,
    labor_rate: labor.value,
    sku: str(formData.get("sku")) || null,
    manufacturer: str(formData.get("manufacturer")) || null,
    style: str(formData.get("style")) || null,
    color: str(formData.get("color")) || null,
    supplier: str(formData.get("supplier")) || null,
    notes: str(formData.get("notes")) || null,
    // Vendor-unit helpers (auto-fill onto a PO): hard-surface carton coverage +
    // carpet broadloom width.
    sqft_per_box: (() => { const n = parseFloat(str(formData.get("sqft_per_box"))); return Number.isFinite(n) && n > 0 ? n : null; })(),
    roll_width_ft: (() => { const n = parseFloat(str(formData.get("roll_width_ft"))); return Number.isFinite(n) && n > 0 ? n : null; })(),
    // Prep goods: SF a bag covers, and the reference pour thickness that coverage
    // is stated at (blank = flat coverage that doesn't scale with thickness).
    coverage_sqft: (() => { const n = parseFloat(str(formData.get("coverage_sqft"))); return Number.isFinite(n) && n > 0 ? n : null; })(),
    coverage_thickness_in: (() => { const n = parseFloat(str(formData.get("coverage_thickness_in"))); return Number.isFinite(n) && n > 0 ? n : null; })(),
    /**
     * The category's own specs (0153). Read unconditionally: a field the form
     * didn't render simply isn't in the FormData and lands as null, which is
     * exactly right — switching a product from carpet to LVP should clear the
     * face weight rather than leave it attached to a plank.
     */
    wear_layer_mil: numOrNullOf(formData.get("wear_layer_mil")),
    thickness_mm: numOrNullOf(formData.get("thickness_mm")),
    face_weight_oz: numOrNullOf(formData.get("face_weight_oz")),
    piece_length_in: numOrNullOf(formData.get("piece_length_in")),
    fiber: str(formData.get("fiber")) || null,
    wear_rating: str(formData.get("wear_rating")) || null,
    species: str(formData.get("species")) || null,
  };
}

/** A positive number, or null for blank / unparseable. */
function numOrNullOf(v: FormDataEntryValue | null): number | null {
  const n = parseFloat(str(v));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function vendorCostError(formData: FormData): string | null {
  let rows: { cost?: string }[] = [];
  try {
    rows = JSON.parse(str(formData.get("vendors_json")) || "[]");
  } catch {
    return null;
  }
  for (const r of rows ?? []) {
    if (!r?.cost && r.cost !== "0") continue;
    const c = parseFloat(String(r.cost));
    if (Number.isFinite(c) && c < 0) return "Vendor costs cannot be negative.";
  }
  return null;
}

type SupabaseServer = Awaited<ReturnType<typeof createClient>>;

/**
 * Replace a product's vendor list (who we buy it from, each at its own cost) and
 * sync the product's primary vendor (`supplier_id` + name) to the first row.
 * Best-effort: if product_vendors isn't there yet (pre-0114), the product still
 * saves. Manufacturer is never touched here — it's a separate product attribute.
 */
async function saveProductVendors(
  supabase: SupabaseServer,
  productId: string,
  formData: FormData,
  materialRate: number,
): Promise<void> {
  let rows: { vendorId: string; cost: string; sku: string }[] = [];
  try {
    rows = JSON.parse(str(formData.get("vendors_json")) || "[]");
  } catch {
    rows = [];
  }
  rows = (rows ?? []).filter((r) => r && r.vendorId);
  try {
    await supabase.from("product_vendors").delete().eq("product_id", productId);
    if (rows.length) {
      const insertRows = rows.map((r, i) => {
        const c = parseFloat(r.cost);
        if (Number.isFinite(c) && c < 0) {
          throw new Error("VENDOR_COST_NEGATIVE");
        }
        return {
          product_id: productId,
          vendor_id: r.vendorId,
          cost: Number.isFinite(c) ? Math.round(c * 100) / 100 : i === 0 ? materialRate : null,
          vendor_sku: r.sku?.trim() || null,
          position: i,
        };
      });
      await supabase.from("product_vendors").insert(insertRows);
    }
    const primaryId = rows[0]?.vendorId ?? null;
    let primaryName: string | null = null;
    if (primaryId) {
      const { data } = await supabase.from("suppliers").select("name").eq("id", primaryId).maybeSingle();
      primaryName = (data?.name as string) ?? null;
    }
    await supabase
      .from("products")
      .update({ supplier_id: primaryId, supplier: primaryName })
      .eq("id", productId);
  } catch {
    // product_vendors table not present yet → skip; product itself is saved.
  }
}

export async function createProduct(
  _prev: ProductFormState,
  formData: FormData,
): Promise<ProductFormState> {
  const parsed = readFields(formData);
  if (parsed.error) return { error: parsed.error };
  const { error: _err, ...fields } = parsed;
  if (!fields.name) return { error: "A product name is required." };
  const vendorErr = vendorCostError(formData);
  if (vendorErr) return { error: vendorErr };

  const supabase = await createClient();
  let { data, error } = await supabase.from("products").insert(fields).select("id").single();
  if (error && /roll_rate/i.test(error.message ?? "")) {
    // 0509 isn't applied yet. Keep a typed roll price in the notes.
    const { roll_rate: roll, ...rest } = fields;
    const kept =
      roll == null
        ? rest
        : { ...rest, notes: [rest.notes, `Roll $${roll}`].filter(Boolean).join(" · ") };
    ({ data, error } = await supabase.from("products").insert(kept).select("id").single());
  }
  if (error) {
    // Fallback for before the vendor-unit (0099) / prep-coverage (0106) columns.
    const { sqft_per_box: _s, roll_width_ft: _r, coverage_sqft: _cs, coverage_thickness_in: _ct, roll_rate: _roll, ...legacy } = fields;
    ({ data, error } = await supabase.from("products").insert(legacy).select("id").single());
  }
  if (error || !data) return { error: error?.message ?? "Couldn't save the product." };
  await saveProductVendors(supabase, data.id as string, formData, fields.material_rate);

  revalidatePath("/catalog");
  redirect("/catalog");
}

/**
 * Create a product and return it — used by the estimate wizard's "add new
 * product" so a material entered on a line is saved to the catalog and linked.
 */
export async function createProductInline(input: {
  name: string;
  category?: string;
  unit?: string;
  material_rate?: number | string;
  labor_rate?: number | string;
  sku?: string;
  manufacturer?: string;
  style?: string;
  color?: string;
  coverage_sqft?: number | string | null;
  coverage_thickness_in?: number | string | null;
  /** unit='each': stick length in inches, so a measured run converts to pieces. */
  piece_length_in?: number | string | null;
  /** The specs that pertain to this KIND of product, keyed by column — carpet
   *  carries face weight and fibre, LVP a wear layer. See specFieldsFor(). */
  specs?: Record<string, string> | null;
}): Promise<{ error: string | null; product?: Product }> {
  const name = input.name?.trim();
  if (!name) return { error: "A product name is required." };
  if (isLaborCategory(input.category)) return { error: LABOR_NOT_A_PRODUCT };
  const category = catalogProductCategory(input.category);
  if (!category) return { error: LABOR_NOT_A_PRODUCT };

  // Salespeople build estimates and must be able to add an off-catalog product
  // on the fly — but the catalog is read-only for them under RLS. Verify the
  // caller is an estimate-builder role, then write with the service role (the
  // same elevate-after-check pattern used across the app).
  try {
    await assertRole(["admin", "office", "sales_manager", "salesman"]);
  } catch {
    return { error: "You don't have permission to add catalog products." };
  }

  const numOr0 = (v: number | string | undefined) => {
    const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
    return Number.isFinite(n) ? n : 0;
  };
  if (numOr0(input.material_rate) < 0 || numOr0(input.labor_rate) < 0) {
    return { error: "Prices cannot be negative." };
  }
  const numOrNull = (v: number | string | null | undefined) => {
    const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  let supabase;
  try {
    supabase = createAdminClient();
  } catch {
    return { error: "Catalog isn't configured on the server." };
  }
  const row = {
    name,
    category,
    unit: pickedProductUnit(input.unit, input.category),
    material_rate: numOr0(input.material_rate),
    labor_rate: numOr0(input.labor_rate),
    sku: input.sku?.trim() || null,
    manufacturer: input.manufacturer?.trim() || null,
    style: input.style?.trim() || null,
    color: input.color?.trim() || null,
    coverage_sqft: numOrNull(input.coverage_sqft),
    coverage_thickness_in: numOrNull(input.coverage_thickness_in),
    piece_length_in:
      input.unit === "each" || input.unit === "pc"
        ? numOrNull(input.piece_length_in)
        : null,
    // Only the specs this category actually asked for, and only the ones filled
    // in — a blank box shouldn't write an empty string over a real value.
    ...Object.fromEntries(
      Object.entries(input.specs ?? {})
        .filter(([, v]) => String(v ?? "").trim() !== "")
        .map(([k, v]) => [
          k,
          NUMERIC_SPECS.has(k) ? numOrNull(v) : String(v).trim(),
        ]),
    ),
  };
  let { data, error } = await supabase.from("products").insert(row).select("*").single();
  if (error) {
    // Fallback for before the prep-coverage migration (0106) is run.
    const {
      coverage_sqft: _cs,
      coverage_thickness_in: _ct,
      piece_length_in: _pl,
      // 0153 columns — a database without them shouldn't fail the whole insert.
      wear_layer_mil: _wl,
      thickness_mm: _tm,
      face_weight_oz: _fw,
      fiber: _fb,
      wear_rating: _wr,
      species: _sp,
      ...legacy
    } = row as Record<string, unknown>;
    ({ data, error } = await supabase.from("products").insert(legacy).select("*").single());
  }
  if (error) return { error: error.message };

  revalidatePath("/catalog");
  const [priced] = hydrateCatalogPricing([data as Product], {
    targetMarginPct: 40,
    freightMarkupPct: 0,
  });
  return { error: null, product: priced };
}

export async function updateProduct(
  _prev: ProductFormState,
  formData: FormData,
): Promise<ProductFormState> {
  const id = str(formData.get("id"));
  if (!id) return { error: "Missing product id." };
  const parsed = readFields(formData);
  if (parsed.error) return { error: parsed.error };
  const { error: _err, ...fields } = parsed;
  if (!fields.name) return { error: "A product name is required." };
  const vendorErr = vendorCostError(formData);
  if (vendorErr) return { error: vendorErr };

  const supabase = await createClient();
  const active = str(formData.get("active")) === "on";
  let { error } = await supabase
    .from("products")
    .update({ ...fields, active })
    .eq("id", id);
  if (error && /roll_rate/i.test(error.message ?? "")) {
    const { roll_rate: roll, ...rest } = fields;
    const kept =
      roll == null
        ? rest
        : { ...rest, notes: [rest.notes, `Roll $${roll}`].filter(Boolean).join(" · ") };
    ({ error } = await supabase.from("products").update({ ...kept, active }).eq("id", id));
  }
  if (error) {
    // Fallback for before the vendor-unit (0099) / prep-coverage (0106) columns.
    const { sqft_per_box: _s, roll_width_ft: _r, coverage_sqft: _cs, coverage_thickness_in: _ct, roll_rate: _roll, ...legacy } = fields;
    ({ error } = await supabase
      .from("products")
      .update({ ...legacy, active })
      .eq("id", id));
  }
  if (error) return { error: error.message };
  await saveProductVendors(supabase, id, formData, fields.material_rate);

  revalidatePath("/catalog");
  revalidatePath("/inventory");
  return { error: null, ok: true };
}

/**
 * "Use always" — write an estimate line's edited cost back to its catalog
 * product's saved default rate. The line prices in its billing unit (e.g. carpet
 * per sq yd) while the product stores its own unit (e.g. per sq ft), so the cost
 * is converted back through the SAME factor the picker used. Only ever called
 * when the user opts in per line; "use once" never reaches here.
 */
export async function saveProductRate(input: {
  productId: string;
  materialCost: number | string;
  laborCost: number | string;
  measureUnit: "sqft" | "sqyd";
  /** Wrap / count How many stays 1:1 — catalog box rate onto an area line is $/coverage, not 1:1. */
  count?: boolean;
  /**
   * Exclusive carpet-tile Builder boxed rate onto that area line is $/coverage.
   * Do not infer exclusive tile from unit=box — omit unless the line is modular coverage.
   */
  carpetInstallSystems?: InstallSystem[] | null;
}): Promise<{ error: string | null }> {
  if (!input.productId) return { error: "Missing product." };
  let actor: string | null = null;
  try {
    actor = (await assertRole(["admin", "office", "sales_manager", "salesman"])).id;
  } catch {
    return { error: "You don't have permission to update catalog rates." };
  }
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { error: "Catalog isn't configured on the server." };
  }
  const { data: p } = await admin
    .from("products")
    .select("unit, material_rate, category, sqft_per_box")
    .eq("id", input.productId)
    .maybeSingle();
  if (!p) return { error: "Product not found." };

  const num = (v: number | string) => {
    const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
    return Number.isFinite(n) ? n : 0;
  };
  const r2 = (n: number) => Math.round(n * 100) / 100;
  // Convert using the line's printed billing unit, not leftover measure_unit.
  // Count catalog units stay 1:1. SY catalog vs sq-yd line is 1, not ÷9.
  // Catalog box rate onto an area line is $/coverage, not 1:1.
  // Exclusive carpet-tile Builder boxed rate onto that area line is $/coverage, not 1:1 —
  // mixed stretch-in + tile and unanswered carpet stay How many. Wrap / count How many stays 1:1.
  // Do not invent coverage. Do not infer exclusive tile from unit=box.
  const boxedArea = boxedCartonAreaTakeoffAllowed({
    family: familyFromCatalogCategory((p.category as string) ?? "other"),
    productUnit: p.unit as string,
    sqftPerBox: Number(p.sqft_per_box) > 0 ? Number(p.sqft_per_box) : null,
    carpetInstallSystems: input.count ? undefined : input.carpetInstallSystems,
  });
  const countFactor = catalogUnitFactor(p.unit as string, input.measureUnit === "sqyd");
  const materialFactor =
    input.count || !boxedArea
      ? countFactor
      : catalogToLineMeasure({
          unit: p.unit as string,
          category: p.category as string,
          sqft_per_box: p.sqft_per_box,
          carpetInstallSystems: input.count ? undefined : input.carpetInstallSystems,
        }).factor;
  const material_rate = r2(num(input.materialCost) / materialFactor);
  const labor_rate = r2(num(input.laborCost) / countFactor);

  const { error } = await admin
    .from("products")
    .update({ material_rate, labor_rate })
    .eq("id", input.productId);
  if (error) return { error: error.message };

  // Log it the same way a supplier feed does. Price history is only worth
  // anything if EVERY cost change is in it — an estimator saving a new default
  // from the builder moves the cost just as surely as a price catalog does.
  const oldCost = p.material_rate == null ? null : Number(p.material_rate);
  if (oldCost !== material_rate) {
    try {
      await admin.from("product_price_history").insert({
        product_id: input.productId,
        old_cost: oldCost,
        new_cost: material_rate,
        source: "manual",
        changed_by: actor,
      });
    } catch {
      /* product_price_history may not exist yet (migration 0140 not run) */
    }
  }

  revalidatePath("/catalog");
  revalidatePath("/inventory");
  return { error: null };
}

type DedupeRow = {
  id: string;
  name: string | null;
  sku: string | null;
  manufacturer: string | null;
  style: string | null;
  color: string | null;
  on_hand: number | null;
  reserved: number | null;
  notes: string | null;
  supplier: string | null;
  created_at: string;
};

const dedupeNorm = (v: string | null) =>
  (v ?? "").toString().normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const dedupeTight = (v: string | null) => dedupeNorm(v).replace(/\s+/g, "");
/** A SKU we trust as an identity: ≥3 chars, alphanumeric, not all one char. */
function trustySku(sku: string | null): string {
  const s = dedupeTight(sku);
  return s.length >= 3 && /[a-z0-9]/.test(s) && !/^(.)\1*$/.test(s) ? s : "";
}
/**
 * The duplicate signature: same SKU **and same color** = same product; else the
 * same normalized name.
 *
 * The color is load-bearing. Vendors reuse ONE SKU across an entire color line —
 * e0947 is 42 different colors of DYERSBURG CLASSIC 12', and every color-matched
 * trim in a line shares its line's SKU. Keying on the SKU alone would fold all 42
 * into a single row (re-pointing their estimate and PO lines at the survivor
 * first, so the loss is silent and unrecoverable). Colors distinguish them.
 */
function dedupeSignature(r: DedupeRow): string | null {
  const sku = trustySku(r.sku);
  const color = dedupeNorm(r.color);
  if (sku) return `s:${sku}|${color}`;
  const name = dedupeNorm(r.name);
  return name ? `n:${name}|${color}` : null;
}
/** How "complete" a record is — the keeper should be the richest one. */
function dedupeScore(r: DedupeRow): number {
  return [r.sku, r.manufacturer, r.style, r.color, r.notes, r.supplier].filter(
    (v) => (v ?? "").toString().trim(),
  ).length;
}

/**
 * Intelligently merge duplicate products. Two products are the same item when
 * they share a trustworthy SKU, or (failing that) the same normalized name —
 * so re-imported lists collapse even if a manufacturer/color was entered
 * differently. For each set we keep ONE record (the one with stock, then the
 * most complete, then the oldest), fold the others' inventory into it, re-point
 * any estimate/PO lines at the keeper so nothing loses its link, then delete
 * the extras. Runs with the service-role client and reports the REAL number
 * removed (the old tool counted attempts, so it claimed success even when RLS
 * silently blocked the delete).
 */
export async function dedupeProducts(): Promise<{
  error: string | null;
  removed?: number;
  groups?: number;
}> {
  try {
    await assertRole(["admin", "office", "sales_manager"]);
  } catch {
    return { error: "You don't have permission to clean up the catalog." };
  }
  const admin = createAdminClient();

  // Page through the WHOLE catalog (Supabase caps a select at 1000 rows).
  const all: DedupeRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("products")
      .select(
        "id, name, sku, manufacturer, style, color, on_hand, reserved, notes, supplier, created_at",
      )
      .order("created_at", { ascending: true })
      .range(from, from + 999);
    if (error) return { error: error.message };
    const batch = (data ?? []) as DedupeRow[];
    all.push(...batch);
    if (batch.length < 1000) break;
  }

  // Group by signature (rows already oldest-first, so the first seen is oldest).
  const groups = new Map<string, DedupeRow[]>();
  for (const r of all) {
    const key = dedupeSignature(r);
    if (!key) continue;
    const arr = groups.get(key);
    if (arr) arr.push(r);
    else groups.set(key, [r]);
  }

  // For each duplicate set: pick the keeper, fold stock, re-point references.
  const dupIds: string[] = [];
  let mergedGroups = 0;
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    mergedGroups += 1;

    const keeper = rows.reduce((best, r) => {
      const bStock = (Number(best.on_hand) || 0) + (Number(best.reserved) || 0);
      const rStock = (Number(r.on_hand) || 0) + (Number(r.reserved) || 0);
      if (rStock !== bStock) return rStock > bStock ? r : best;
      const bs = dedupeScore(best);
      const rs = dedupeScore(r);
      if (rs !== bs) return rs > bs ? r : best;
      return best; // tie → keep the earlier (oldest) record
    });

    const groupDupIds: string[] = [];
    let foldOnHand = 0;
    let foldReserved = 0;
    for (const r of rows) {
      if (r.id === keeper.id) continue;
      groupDupIds.push(r.id);
      foldOnHand += Number(r.on_hand) || 0;
      foldReserved += Number(r.reserved) || 0;
    }
    if (!groupDupIds.length) continue;

    // Preserve inventory: roll the duplicates' stock into the keeper.
    if (foldOnHand || foldReserved) {
      await admin
        .from("products")
        .update({
          on_hand: (Number(keeper.on_hand) || 0) + foldOnHand,
          reserved: (Number(keeper.reserved) || 0) + foldReserved,
        })
        .eq("id", keeper.id);
    }

    // Keep estimates & POs linked: move their lines to the keeper before delete
    // (the FK is ON DELETE SET NULL, so without this they'd lose the product).
    await admin
      .from("estimate_line_items")
      .update({ product_id: keeper.id })
      .in("product_id", groupDupIds);
    await admin
      .from("po_items")
      .update({ product_id: keeper.id })
      .in("product_id", groupDupIds);

    dupIds.push(...groupDupIds);
  }

  if (!dupIds.length) return { error: null, removed: 0, groups: 0 };

  // Delete the extras and COUNT WHAT ACTUALLY WENT (via .select()).
  let removed = 0;
  for (let i = 0; i < dupIds.length; i += 200) {
    const batch = dupIds.slice(i, i + 200);
    const { data, error } = await admin
      .from("products")
      .delete()
      .in("id", batch)
      .select("id");
    if (error) return { error: error.message, removed };
    removed += data?.length ?? 0;
  }

  revalidatePath("/catalog");
  revalidatePath("/inventory");
  return { error: null, removed, groups: mergedGroups };
}

/** Delete every product (estimate lines keep their copied prices). */
export async function clearCatalog(): Promise<{
  error: string | null;
  removed?: number;
}> {
  try {
    await assertRole(["admin", "office", "sales_manager"]);
  } catch {
    return { error: "You don't have permission to clear the catalog." };
  }
  const admin = createAdminClient();
  // Delete in batches and count what actually went, so the result is truthful
  // even on a large catalog.
  let removed = 0;
  for (;;) {
    const { data: ids, error: selErr } = await admin
      .from("products")
      .select("id")
      .limit(1000);
    if (selErr) return { error: selErr.message, removed };
    const batch = (ids ?? []).map((r) => r.id as string);
    if (!batch.length) break;
    const { data, error } = await admin
      .from("products")
      .delete()
      .in("id", batch)
      .select("id");
    if (error) return { error: error.message, removed };
    removed += data?.length ?? 0;
    if ((data?.length ?? 0) < batch.length) break; // nothing more deletable
  }
  revalidatePath("/catalog");
  revalidatePath("/inventory");
  return { error: null, removed };
}

export async function deleteProduct(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  if (!id) return;
  const supabase = await createClient();
  await supabase.from("products").delete().eq("id", id);
  revalidatePath("/catalog");
  redirect("/catalog");
}
