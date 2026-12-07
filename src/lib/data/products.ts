import { createClient } from "@/lib/supabase/server";
import { catalogUnitCost, hydrateCatalogPricing } from "@/lib/catalog-pricing";
import { isPadSearchQuery, rankCatalogProducts, rankPadCatalog } from "@/lib/catalog-search";
import { attachMillFacts } from "@/lib/data/supplier-facts";
import type { Product, ProductVendor, SupplierKind } from "@/lib/types";

/**
 * Catalog product columns that `authenticated` may SELECT after 0176.
 * Never include avg_unit_cost / inventory_carrying_value — PostgREST `select *`
 * requests those revoked columns and the whole query fails, which is why
 * pickers could search names but not show prices.
 */
export const CATALOG_PRODUCT_COLUMNS = [
  "id",
  "name",
  "category",
  "unit",
  "material_rate",
  "roll_rate",
  "labor_rate",
  "sku",
  "manufacturer",
  "style",
  "color",
  "supplier",
  "supplier_id",
  "notes",
  "active",
  "track_stock",
  "on_hand",
  "on_order",
  "reorder_point",
  "bin_location",
  "stock_kind",
  "reserved",
  "clearance",
  "clearance_price",
  "last_movement_at",
  "created_at",
  "updated_at",
  "sqft_per_box",
  "roll_width_ft",
  "coverage_sqft",
  "coverage_thickness_in",
  "wear_layer_mil",
  "thickness_mm",
  "face_weight_oz",
  "piece_length_in",
  "fiber",
  "wear_rating",
  "species",
  "accessory_program_id",
  "accessory_type_id",
  "accessory_variant",
  "accessory_origin",
  "search_text",
  "price_override",
].join(", ");

/**
 * Until 0509 is applied, selecting roll_rate fails the whole catalog read.
 * Drop it for the rest of this process and retry the query.
 */
let omitRollRate = false;
function catalogColumns(): string {
  if (!omitRollRate) return CATALOG_PRODUCT_COLUMNS;
  return CATALOG_PRODUCT_COLUMNS.split(", ")
    .filter((column) => column !== "roll_rate")
    .join(", ");
}

async function withCatalogColumns<T>(
  run: (columns: string) => PromiseLike<{ data: T; error: { message?: string } | null }>,
): Promise<{ data: T; error: { message?: string } | null }> {
  const first = await run(catalogColumns());
  if (
    first.error &&
    /roll_rate/i.test(first.error.message ?? "") &&
    !omitRollRate
  ) {
    omitRollRate = true;
    return run(catalogColumns());
  }
  return first;
}

const PAGE = 1000; // Supabase caps a single request at 1000 rows.

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Attach each product's vendor list (who we buy it from, with each vendor's
 * cost). Best-effort: if the product_vendors table isn't there yet (pre-0114),
 * products keep working with their single supplier_id — nothing breaks.
 */
async function attachProductVendors(db: Db, products: Product[]): Promise<Product[]> {
  if (!products.length) return products;
  try {
    const ids = products.map((p) => p.id);
    const byProduct = new Map<string, ProductVendor[]>();
    // Page through in case there are many vendor rows across a big catalog.
    for (let i = 0; i < ids.length; i += 300) {
      const chunk = ids.slice(i, i + 300);
      const { data, error } = await db
        .from("product_vendors")
        .select("id, product_id, vendor_id, cost, vendor_sku, position, vendor:suppliers(name, kind)")
        .in("product_id", chunk)
        .order("position", { ascending: true });
      if (error) return products; // table missing → leave products as-is
      for (const r of data ?? []) {
        const rawVendor = (r as {
          vendor?: { name: string; kind: string } | { name: string; kind: string }[] | null;
        }).vendor;
        const v = Array.isArray(rawVendor) ? rawVendor[0] : rawVendor;
        const row: ProductVendor = {
          id: r.id as string,
          product_id: r.product_id as string,
          vendor_id: r.vendor_id as string,
          cost: r.cost == null ? null : Number(r.cost),
          vendor_sku: (r.vendor_sku as string) ?? null,
          position: (r.position as number) ?? 0,
          vendor_name: v?.name ?? null,
          vendor_kind: (v?.kind as SupplierKind) ?? null,
        };
        const arr = byProduct.get(row.product_id) ?? [];
        arr.push(row);
        byProduct.set(row.product_id, arr);
      }
    }
    for (const p of products) p.vendors = byProduct.get(p.id) ?? [];
    return products;
  } catch {
    return products;
  }
}

/** Margin and freight change rarely. A picker keystroke must not re-read both rows. */
let pricingMemo: {
  at: number;
  value: { targetMarginPct: number; freightMarkupPct: number };
} | null = null;
const PRICING_MEMO_MS = 60_000;

async function catalogPricingContext(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: { from: (t: string) => any },
): Promise<{ targetMarginPct: number; freightMarkupPct: number }> {
  if (pricingMemo && Date.now() - pricingMemo.at < PRICING_MEMO_MS) return pricingMemo.value;
  let targetMarginPct = 40;
  let freightMarkupPct = 0;
  try {
    const [biz, org] = await Promise.all([
      supabase
        .from("business_settings")
        .select("target_gross_margin_pct")
        .eq("id", "default")
        .maybeSingle(),
      supabase
        .from("org_settings")
        .select("freight_markup_pct")
        .eq("id", "default")
        .maybeSingle(),
    ]);
    targetMarginPct = Number(biz?.data?.target_gross_margin_pct) || 40;
    freightMarkupPct = Number(org?.data?.freight_markup_pct) || 0;
  } catch {
    /* defaults */
  }
  const value = { targetMarginPct, freightMarkupPct };
  pricingMemo = { at: Date.now(), value };
  return value;
}

/** Vendor costs + computed catalog_cost / catalog_sell. Fail-open. */
export async function enrichCatalogProducts(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: { from: (t: string) => any },
  products: Product[],
): Promise<Product[]> {
  const withVendors = await attachProductVendors(db as Awaited<ReturnType<typeof createClient>>, products);
  const withFacts = await attachMillFacts(db, withVendors);
  const ctx = await catalogPricingContext(db);
  return hydrateCatalogPricing(withFacts, ctx);
}

/**
 * Load products. The catalog can exceed Supabase's 1000-row request cap, so we
 * page through with .range() until every row is fetched.
 */
/**
 * The product catalog — physical goods you buy, stock and sell.
 *
 * LABOR IS NOT A PRODUCT and is excluded by default. It has no SKU, no maker,
 * no carton, no roll width and nothing to stock; it sits in this table only
 * because it shares a rate and a unit. Listing it as a catalog item invited the
 * fault already found there — labor rows carrying a material cost, which then
 * billed material the job never bought — and would sweep labor into supplier
 * price feeds that match on SKU.
 *
 * Labor rates live on the estimate line (and in Settings → Pricing). The
 * includeLabor flag is only for a direct lookup of leftover rows. The catalog
 * UI, the picker, and import never treat those rows as products.
 */
export async function listProducts(
  opts: { activeOnly?: boolean; includeLabor?: boolean } = {},
): Promise<Product[]> {
  const supabase = await createClient();
  const all: Product[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await withCatalogColumns((cols) => {
      let query = supabase
        .from("products")
        .select(cols)
        .order("category", { ascending: true })
        .order("name", { ascending: true })
        .range(from, from + PAGE - 1);
      if (opts.activeOnly) query = query.eq("active", true);
      return query;
    });
    if (error) throw new Error(error.message ?? "Couldn't load the catalog.");
    const batch = (data ?? []) as unknown as Product[];
    all.push(...batch);
    if (batch.length < PAGE) break;
  }
  // Labor is dropped HERE, not in SQL. `category <> 'labor'` matches almost
  // every row, so Postgres gains nothing from it and — with an index on
  // (active, category) — can be talked into walking that index instead of
  // scanning, which cost 2.4s on 13,558 products and timed the PO page out.
  // Fourteen rows filtered in memory is free.
  const rows = opts.includeLabor ? all : all.filter((p) => p.category !== "labor");
  return enrichCatalogProducts(supabase, rows);
}

// Text fields a catalog search does a partial (ilike) match across — including
// the vendor/supplier name. Category is an ENUM (can't be ilike'd), so it's
// matched separately by equality when a token names a category (see below).
const SEARCH_COLS = [
  "name",
  "sku",
  "manufacturer",
  "style",
  "color",
  "supplier",
  "notes",
] as const;

/** Columns a scoped or identity search matches. search_text already folds
 *  style, color, and sku; notes holds the color number. */
const TEXT_MATCH_COLS = [
  "search_text",
  "name",
  "sku",
  "manufacturer",
  "style",
  "color",
  "notes",
] as const;

/**
 * Styles whose color was typed on an estimate, even when the catalog row
 * has no color. Searching "Seagull" should still find that carpet style.
 */
async function productsQuotedInColor(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: { from: (t: string) => any },
  tokens: string[],
  displayLimit: number,
  opts: CatalogSearchOpts,
): Promise<Product[]> {
  const colorTokens = tokens.filter((t) => t.trim().length >= 3);
  if (!colorTokens.length) return [];
  const orFilter = colorTokens.map((t) => `color.ilike.${likePattern(t)}`).join(",");
  let lines: { product_id: string | null }[] | null = null;
  try {
    const { data, error } = await supabase
      .from("estimate_line_items")
      .select("product_id")
      .not("product_id", "is", null)
      .or(orFilter)
      .limit(80);
    if (error || !Array.isArray(data)) return [];
    lines = data as { product_id: string | null }[];
  } catch {
    return [];
  }
  if (!lines?.length) return [];
  const ids = [
    ...new Set(lines.map((r) => r.product_id).filter(Boolean)),
  ] as string[];
  if (!ids.length) return [];
  const { data, error: prodError } = await withCatalogColumns((cols) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let q: any = supabase.from("products").select(cols).in("id", ids).limit(displayLimit);
    if (opts.activeOnly !== false) q = q.eq("active", true);
    const cats = (opts.categories ?? []).map((c) => c.trim()).filter(Boolean);
    if (cats.length === 1) q = q.eq("category", cats[0]);
    else if (cats.length > 1) q = q.in("category", cats);
    return q;
  });
  if (prodError || !Array.isArray(data)) return [];
  return (data as Product[]).filter(
    (p) => opts.includeLabor || p.category !== "labor",
  );
}

async function mergeQuotedColorHits(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: { from: (t: string) => any },
  query: string,
  tokens: string[],
  rows: Product[],
  displayLimit: number,
  opts: CatalogSearchOpts,
): Promise<Product[]> {
  if (!tokens.length) return rows;
  let extra: Product[] = [];
  try {
    extra = await productsQuotedInColor(supabase, tokens, displayLimit, opts);
  } catch {
    return rows;
  }
  if (!extra.length) return rows;
  const seen = new Set(rows.map((p) => p.id));
  const fresh = extra.filter((p) => !seen.has(p.id));
  if (!fresh.length) return rows;
  const enriched = await enrichCatalogProducts(supabase, fresh);
  const merged = [...enriched, ...rows];
  return rankCatalogProducts(merged, query).slice(0, displayLimit);
}

function tokenColumnOr(token: string, cols: readonly string[]): string {
  const parts: string[] = [];
  for (const alias of tokenAliases(token)) {
    const pat = alias === token ? likePattern(token) : likePattern(alias);
    for (const c of cols) parts.push(`${c}.ilike.${pat}`);
  }
  return parts.join(",");
}

// Category enum values + a few natural-language synonyms, so a token like
// "carpet", "lvp", "tile", or "pad" also matches by category — not just text.
const CATEGORY_VALUES = [
  "carpet",
  "lvp",
  "hardwood",
  "laminate",
  "tile",
  "vinyl",
  "underlayment",
  "trim",
] as const;
const CATEGORY_SYNONYMS: Record<string, string> = {
  pad: "underlayment",
  pads: "underlayment",
  padding: "underlayment",
  // What the trade says vs what the catalog says. "cushion" returned nothing.
  cushion: "underlayment",
  cushions: "underlayment",
  underlay: "underlayment",
  plank: "lvp",
  planks: "lvp",
  vinyl: "lvp",
  lvt: "lvp",
  wood: "hardwood",
  timber: "hardwood",
  ceramic: "tile",
  porcelain: "tile",
  molding: "trim",
  moulding: "trim",
  transition: "trim",
  transitions: "trim",
};
/** The category a search token names (exact/prefix or synonym), else null. */
function tokenCategory(token: string): string | null {
  const t = token.toLowerCase();
  if (CATEGORY_SYNONYMS[t]) return CATEGORY_SYNONYMS[t];
  return CATEGORY_VALUES.find((c) => c === t || c.startsWith(t)) ?? null;
}

/**
 * Build a PostgREST `.ilike` pattern for one search token that is safe for
 * special characters. LIKE wildcards (`%` `_`) and backslashes are escaped so
 * they're literal, and the whole pattern is double-quoted so fractions and
 * punctuation (e.g. "1/2", "3/4", "(t-mold)") don't break the request.
 */
function likePattern(token: string): string {
  const esc = token.replace(/[\\%_]/g, (m) => `\\${m}`);
  return `"%${esc}%"`;
}

/**
 * Extra spellings of a search token that mean the same thing to a flooring
 * person but not to a database.
 *
 * Padding is the case that prompted this: "1/2 8" is how you say half-inch
 * eight-pound pad out loud, but the catalog might spell it 0.5" 8lb, .5 8#, or
 * 1/2in 8 lbs. Typing the obvious thing found nothing.
 */
export function tokenAliases(token: string): string[] {
  const out = new Set<string>([token]);
  const t = token.trim().toLowerCase();

  // Fractions <-> decimals: 1/2 <-> 0.5 <-> .5
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (frac) {
    const v = Number(frac[1]) / Number(frac[2]);
    if (Number.isFinite(v) && v > 0) {
      out.add(String(v));            // 0.5
      out.add(String(v).replace(/^0/, "")); // .5
    }
  }
  const dec = /^0?\.(\d+)$/.exec(t);
  if (dec) {
    const v = Number(`0.${dec[1]}`);
    for (const d of [2, 4, 8, 16]) {
      const n = v * d;
      if (Math.abs(n - Math.round(n)) < 1e-9) out.add(`${Math.round(n)}/${d}`);
    }
  }

  // Pound weight: 8 <-> 8lb <-> 8lbs <-> 8# — how pad density is written.
  const wt = /^(\d+(?:\.\d+)?)\s*(?:lbs?|#)$/.exec(t);
  const bare = /^(\d+(?:\.\d+)?)$/.exec(t);
  const n = wt?.[1] ?? bare?.[1];
  if (n) {
    out.add(`${n}lb`);
    out.add(`${n} lb`);
    out.add(`${n}lbs`);
    out.add(`${n}#`);
    if (wt) out.add(n);
  }
  return [...out];
}

/**
 * Smart, server-side product search. Splits the query into words and requires
 * EVERY word to appear somewhere in the name / sku / manufacturer / style /
 * color / notes (in any order) — so "coretec mustang", "oak reducer 94",
 * "1/2 cheers", and a fragment of a style number or color number all match.
 * Case-insensitive; handles fractions & special characters.
 * Empty query returns the first `limit` by name.
 */
export interface CatalogSearchOpts {
  activeOnly?: boolean;
  limit?: number;
  includeLabor?: boolean;
  /**
   * When set, search these categories with equality — do not score the
   * whole catalog. Null/omitted keeps the unscoped search_products path.
   */
  categories?: string[] | null;
  /** Empty-browse words OR'd against name / sku / search_text. Not compatibility. */
  browseTokens?: string[] | null;
}

export async function searchCatalog(
  query: string,
  opts: CatalogSearchOpts = {},
): Promise<Product[]> {
  return searchCatalogWith(await createClient(), query, opts);
}

/**
 * The search itself, against an injected client. Exported so the exact query the
 * PO and estimate pickers run can also be exercised outside a request (tests,
 * verification) — a check that re-implements the query proves nothing about the
 * query that ships.
 */
export async function searchCatalogWith(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: { from: (t: string) => any; rpc?: (fn: string, args: object) => any },
  query: string,
  opts: CatalogSearchOpts = {},
): Promise<Product[]> {
  const displayLimit = opts.limit ?? 50;
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  // "7/16" is a pad thickness. Stay on the underlayment category instead of
  // scoring every product in the catalog.
  const searchOpts =
    isPadSearchQuery(query) && !(opts.categories ?? []).filter(Boolean).length
      ? { ...opts, categories: ["underlayment"], browseTokens: null }
      : opts;

  let scoped: Product[] | null = null;
  try {
    scoped = await searchCatalogScoped(supabase, query, tokens, displayLimit, searchOpts);
  } catch {
    scoped = null;
  }
  if (scoped) {
    return mergeQuotedColorHits(
      supabase,
      query,
      tokens,
      scoped,
      displayLimit,
      searchOpts,
    );
  }

  /**
   * Search and rank in Postgres, where the trigram index can be used.
   *
   * The old path below ORed an ILIKE across six columns per token, pulled 400
   * rows back and ranked them here. That cost 200-430ms on 13,574 products and,
   * worse, ANDed the tokens as literal substrings — so "cushion", "1/2 8lb" and
   * "anso nylon" all returned nothing at all. search_products does strict
   * matching first and falls back to similarity rather than showing an empty
   * list. (Migration 0143.)
   */
  if (supabase.rpc) {
    try {
      /**
       * A token can name a CATEGORY rather than appear in any product's text.
       * "cushion" returns nothing on words alone — the catalog's 102 padding
       * products are named "Underlayment", "Moisture Block", "Quiet Walk". The
       * function searches text; the category match is added here so both count.
       */
      const cats = [
        ...new Set(tokens.map(tokenCategory).filter(Boolean) as string[]),
      ];
      const [byText, byCat, byIdentity] = await Promise.all([
        supabase.rpc("search_products", {
          q: query,
          lim: displayLimit,
          include_labor: !!opts.includeLabor,
          active_only: opts.activeOnly !== false,
        }),
        cats.length
          ? withCatalogColumns((cols) => {
              let cq = supabase
                .from("products")
                .select(cols)
                .in("category", cats)
                .order("name", { ascending: true })
                .limit(displayLimit * 4);
              if (opts.activeOnly !== false) cq = cq.eq("active", true);
              return cq;
            })
          : Promise.resolve({ data: [], error: null }),
        tokens.length
          ? searchCatalogIdentity(supabase, tokens, displayLimit, opts)
          : Promise.resolve([] as Product[]),
      ]);
      if (!byText.error && Array.isArray(byText.data)) {
        const seen = new Set<string>();
        const merged: Product[] = [];
        for (const p of byText.data as Product[]) {
          if (!opts.includeLabor && p.category === "labor") continue;
          if (seen.has(p.id)) continue;
          seen.add(p.id);
          merged.push(p);
        }
        // Notes (color numbers) are not in search_text until 0503 is applied.
        // Pull those matches in here so a fragment still finds the product.
        for (const p of byIdentity) {
          if (seen.has(p.id)) continue;
          seen.add(p.id);
          merged.push(p);
        }
        // Category hits fill in behind the text matches, ranked against the
        // words that AREN'T the category name ("8lb" in "8lb cushion").
        const rest = tokens.filter((tk) => !tokenCategory(tk));
        const catRows = ((byCat.data ?? []) as Product[]).filter(
          (p) => !seen.has(p.id) && (opts.includeLabor || p.category !== "labor"),
        );
        const textRanked = tokens.length ? rankCatalogProducts(merged, query) : merged;
        const catRanked = rest.length ? rankCatalogProducts(catRows, rest.join(" ")) : catRows;
        return mergeQuotedColorHits(
          supabase,
          query,
          tokens,
          await enrichCatalogProducts(
            supabase,
            [...textRanked, ...catRanked].slice(0, displayLimit),
          ),
          displayLimit,
          searchOpts,
        );
      }
    } catch {
      // Falls through to the original path — see below.
    }
  }

  // Fallback: the pre-0143 behaviour, so the picker still works on a database
  // where the migration hasn't been run yet.
  const pool = tokens.length ? Math.max(displayLimit * 8, 400) : displayLimit;
  const { data } = await withCatalogColumns((cols) => {
    let q = supabase
      .from("products")
      .select(cols)
      .order("name", { ascending: true })
      .limit(pool);
    if (opts.activeOnly) q = q.eq("active", true);
    for (const token of tokens) {
      const parts = [tokenColumnOr(token, SEARCH_COLS)];
      const cat = tokenCategory(token);
      if (cat) parts.push(`category.eq.${cat}`);
      q = q.or(parts.join(","));
    }
    return q;
  });
  const rows = ((data ?? []) as Product[]).filter(
    (p) => opts.includeLabor || p.category !== "labor",
  );
  if (!tokens.length) {
    return enrichCatalogProducts(supabase, rows.slice(0, displayLimit));
  }
  return mergeQuotedColorHits(
    supabase,
    query,
    tokens,
    await enrichCatalogProducts(
      supabase,
      rankCatalogProducts(rows, query).slice(0, displayLimit),
    ),
    displayLimit,
    searchOpts,
  );
}

/**
 * Direct match on style, color, sku, and notes. Merged with search_products
 * so a color number kept in notes is found before migration 0503 is applied,
 * and a fragment of the style or color still matches when the RPC ranks a
 * name hit ahead of it.
 */
async function searchCatalogIdentity(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: { from: (t: string) => any },
  tokens: string[],
  displayLimit: number,
  opts: CatalogSearchOpts,
): Promise<Product[]> {
  if (!tokens.length) return [];
  const pool = Math.min(Math.max(displayLimit, 40), 80);
  const { data, error } = await withCatalogColumns((cols) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let q: any = supabase.from("products").select(cols).limit(pool);
    if (opts.activeOnly !== false) q = q.eq("active", true);
    for (const token of tokens) q = q.or(tokenColumnOr(token, TEXT_MATCH_COLS));
    return q;
  });
  if (error || !Array.isArray(data)) return [];
  return (data as Product[]).filter(
    (p) => opts.includeLabor || p.category !== "labor",
  );
}

/**
 * Category (or adhesive-word) search. Skips search_products, which scores
 * every row in the catalog with similarity. Equality on category uses the
 * category index. Ranking then runs only on this small set.
 * Returns null when the caller did not narrow the catalog.
 */
async function searchCatalogScoped(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: { from: (t: string) => any },
  query: string,
  tokens: string[],
  displayLimit: number,
  opts: CatalogSearchOpts,
): Promise<Product[] | null> {
  const categories = (opts.categories ?? []).map((c) => c.trim()).filter(Boolean);
  const browse = (opts.browseTokens ?? []).map((t) => t.trim()).filter(Boolean);
  if (!categories.length && !browse.length) return null;

  const padBrowse =
    isPadSearchQuery(query) && categories.length === 1 && categories[0] === "underlayment";
  const pool = padBrowse
    ? 200
    : tokens.length
      ? Math.min(Math.max(displayLimit * 3, 80), 150)
      : displayLimit;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q: any = supabase
    .from("products")
    .select(catalogColumns())
    .order("name", { ascending: true })
    .limit(pool);
  if (opts.activeOnly !== false) q = q.eq("active", true);
  if (categories.length === 1) q = q.eq("category", categories[0]);
  else if (categories.length > 1) q = q.in("category", categories);

  if (!tokens.length && browse.length) {
    const parts = browse.map((token) => tokenColumnOr(token, TEXT_MATCH_COLS));
    q = q.or(parts.join(","));
  }
  // A thickness like 7/16 is ranked in memory against the whole padding
  // category. An ILIKE that misses one spelling used to return nothing.
  if (!padBrowse) {
    for (const token of tokens) {
      q = q.or(tokenColumnOr(token, TEXT_MATCH_COLS));
    }
  }

  const { data, error } = await q;
  if (error && /roll_rate/i.test(error.message ?? "") && !omitRollRate) {
    omitRollRate = true;
    return searchCatalogScoped(supabase, query, tokens, displayLimit, opts);
  }
  if (error) return null;
  let rows = ((data ?? []) as Product[]).filter(
    (p) => opts.includeLabor || p.category !== "labor",
  );
  if (padBrowse) {
    rows = rankPadCatalog(rows, query);
    return enrichCatalogProducts(supabase, rows.slice(0, Math.max(displayLimit, 120)));
  }
  if (tokens.length) rows = rankCatalogProducts(rows, query);
  else if (browse.length) rows = rankCatalogProducts(rows, browse[0]);
  if (!tokens.length && browse.length && !rows.length && categories.length) {
    return searchCatalogScoped(supabase, query, tokens, displayLimit, {
      ...opts,
      browseTokens: null,
    });
  }
  return enrichCatalogProducts(supabase, rows.slice(0, displayLimit));
}

export async function productCount(): Promise<number> {
  const supabase = await createClient();
  const { count } = await supabase
    .from("products")
    .select("id", { count: "exact", head: true });
  // Labor is a rounding error against the catalog and not worth a second query;
  // the list itself excludes it.
  return count ?? 0;
}

/**
 * Primary catalog/vendor unit cost keyed by product id. Used by PO builders so
 * vendor COST is never confused with customer sell (`estimate_line_items.material_rate`).
 */
export async function primaryCatalogCostByProductIds(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: { from: (t: string) => any },
  productIds: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = [...new Set(productIds)].filter(Boolean);
  if (!ids.length) return out;
  const { data: prods } = await db
    .from("products")
    .select("id, material_rate")
    .in("id", ids);
  const vendorsByProduct = new Map<string, ProductVendor[]>();
  try {
    for (let i = 0; i < ids.length; i += 300) {
      const { data: vendors, error } = await db
        .from("product_vendors")
        .select("id, product_id, vendor_id, cost, vendor_sku, position")
        .in("product_id", ids.slice(i, i + 300))
        .order("position", { ascending: true });
      if (error) break;
      for (const r of vendors ?? []) {
        const row: ProductVendor = {
          id: r.id as string,
          product_id: r.product_id as string,
          vendor_id: r.vendor_id as string,
          cost: r.cost == null ? null : Number(r.cost),
          vendor_sku: (r.vendor_sku as string) ?? null,
          position: (r.position as number) ?? 0,
        };
        const arr = vendorsByProduct.get(row.product_id) ?? [];
        arr.push(row);
        vendorsByProduct.set(row.product_id, arr);
      }
    }
  } catch {
    /* product_vendors missing → material_rate only */
  }
  for (const p of prods ?? []) {
    const c = catalogUnitCost({
      material_rate: p.material_rate,
      vendors: vendorsByProduct.get(p.id as string),
    });
    if (!c.missing && c.amount != null) out.set(p.id as string, c.amount);
  }
  return out;
}

export async function getProduct(id: string): Promise<Product | null> {
  const supabase = await createClient();
  const { data } = await withCatalogColumns((cols) =>
    supabase.from("products").select(cols).eq("id", id).maybeSingle(),
  );
  if (!data) return null;
  const [p] = await enrichCatalogProducts(supabase, [data as unknown as Product]);
  return p;
}
