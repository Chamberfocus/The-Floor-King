import type { WorkflowStageOutcome } from "@/lib/customer-lifecycle";

export type { WorkflowStageOutcome };

/** Roles that govern what a signed-in user can see and do. */
export type UserRole =
  | "admin"
  | "office"
  | "sales_manager"
  | "salesman"
  | "scheduler"
  | "crew"
  | "warehouse"
  | "customer";

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  title: string | null;
  role: UserRole;
  customer_id: string | null;
  created_at: string;
}

export interface OrgSettings {
  id: string;
  company_name: string;
  logo_url: string | null;
  primary_color: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  website: string | null;
  financing_url: string | null;
  google_review_url: string | null;
  card_processing_url: string | null; // external card processor / virtual terminal
  ach_destination_routing?: string | null;
  ach_company_id?: string | null;
  ach_odfi_routing?: string | null;
  ach_company_name?: string | null;
  fuel_surcharge_pct: number;
  freight_markup_pct: number; // single all-in freight & fees markup on material cost
  quote_valid_days: number;
  freight_disclaimer: string | null;
  updated_at: string;
}

export type SupplierKind = "manufacturer" | "distributor";

export const SUPPLIER_KIND_LABELS: Record<SupplierKind, string> = {
  manufacturer: "Manufacturer",
  distributor: "Distributor",
};

/** A vendor that carries a product, with THAT vendor's cost. Manufacturer stays
 *  on the product; this is the "who we buy it from" side. */
export interface ProductVendor {
  id: string;
  product_id: string;
  vendor_id: string;
  cost: number | null;
  vendor_sku: string | null;
  position: number;
  /** Joined vendor fields (name/kind) when loaded with the product. */
  vendor_name?: string | null;
  vendor_kind?: SupplierKind | null;
}

export interface Supplier {
  id: string;
  name: string;
  kind: SupplierKind;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  account_number: string | null;
  payment_terms: string | null;
  active: boolean;
  freight_pct: number;
  freight_per_unit: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface SchedulingSettings {
  id: string;
  work_days: string; // "1,2,3,4,5,6" (0=Sun..6=Sat)
  day_start: string;
  day_end: string;
  estimate_duration_min: number;
  travel_buffer_min: number;
  cap_carpet_yd: number;
  cap_lvt_sf: number;
  cap_laminate_sf: number;
  cap_hardwood_sf: number;
  cap_tile_teardown_sf: number;
  cap_subfloor_sheets: number;
  cap_selflevel_sf: number;
  /** Steps one crew can finish in a day (carpet steps and hard-surface stair install). */
  cap_stair_steps: number;
  default_origin: string | null;
  arrival_windows: string; // "HH:MM-HH:MM,HH:MM-HH:MM" customizable arrival windows
  updated_at: string;
}

export interface CustomerDocument {
  id: string;
  customer_id: string | null;
  po_id: string | null;
  uploaded_by: string | null;
  name: string;
  path: string;
  mime: string | null;
  kind: string;
  created_at: string;
  url?: string | null;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: "Administrator",
  office: "Office Staff",
  sales_manager: "Sales Manager",
  salesman: "Salesman",
  scheduler: "Scheduler",
  crew: "Installer",
  warehouse: "Warehouse",
  customer: "Customer",
};

/**
 * Job-duty pools — which roles do which work. Used to scope people-pickers so a
 * search only offers people whose duty fits the task (e.g. only salespeople
 * appear when picking the rep for an estimate, not crew/warehouse).
 */
export const SALES_ROLES: UserRole[] = [
  "admin",
  "office",
  "sales_manager",
  "salesman",
];
// Installers are the field crew. Admins/office are managers — they can still
// book & reschedule installs, but they are NOT themselves installers, so they
// don't appear as installer resources (grid rows, pickers, availability).
export const INSTALL_ROLES: UserRole[] = ["crew"];
export const SCHEDULER_ROLES: UserRole[] = ["admin", "office", "scheduler"];
/** Who sees the Team Schedule / work-days board — office, sales, warehouse,
 *  admin. Installers (crew) are excluded. */
export const SCHEDULE_ROLES: UserRole[] = [
  "admin",
  "office",
  "sales_manager",
  "salesman",
  "warehouse",
];

/** A workflow stage can declare which DUTY owns it; the owner-picker for that
 *  stage then only offers people with that duty. Empty = anyone. */
export const DUTY_ROLES: Record<string, UserRole[]> = {
  sales: SALES_ROLES,
  install: INSTALL_ROLES,
  schedule: SCHEDULER_ROLES,
  office: ["admin", "office"],
  warehouse: ["admin", "warehouse"],
};
export const DUTY_LABELS: Record<string, string> = {
  sales: "Salesperson",
  install: "Installer / crew",
  schedule: "Scheduler",
  office: "Office",
  warehouse: "Warehouse",
};

/**
 * Infer which job-duty owns a stage from its auto-action (then its name), so an
 * owner/assignee picker can offer only the right people even when a stage has no
 * duty explicitly configured. Returns a DUTY_ROLES key, or null for "anyone".
 * (e.g. booking an estimate → sales; scheduling an install → crew.)
 */
export function inferStageDuty(
  stage: { auto_action?: string | null; name?: string | null } | null,
): keyof typeof DUTY_ROLES | null {
  if (!stage) return null;
  switch (stage.auto_action) {
    case "schedule_estimate":
    case "build_quote":
    case "collect_deposit":
      return "sales";
    case "schedule_install":
      return "install";
  }
  const name = (stage.name ?? "").toLowerCase();
  if (/material|warehouse|stag|order/.test(name)) return "warehouse";
  if (/install/.test(name)) return "install";
  if (/estimate|quote|deposit|sale/.test(name)) return "sales";
  return null;
}

// --- Leads & Customers ------------------------------------------------------

export type LeadStage =
  | "new"
  | "contacted"
  | "estimate_scheduled"
  | "quoted"
  | "won"
  | "lost";

export type LeadSource =
  | "referral"
  | "google"
  | "website"
  | "angi"
  | "facebook"
  | "repeat"
  | "walk_in"
  | "other";

export type ActivityType =
  | "note"
  | "call"
  | "text"
  | "email"
  | "stage_change"
  | "system";

/** A manageable "How did you hear about us?" source (Settings-editable). */
export type LeadSourceDetailMode = "none" | "options" | "referrer";
export interface LeadSourceDetailOption {
  id: string;
  source_id: string;
  label: string;
  active: boolean;
  position: number;
}
export interface LeadSourceRow {
  id: string;
  key: string | null;
  label: string;
  active: boolean;
  position: number;
  detail_mode: LeadSourceDetailMode;
  detail_label: string | null;
  detail_required: boolean;
  details?: LeadSourceDetailOption[];
}
export interface LeadSourceSpendRow {
  id: string;
  source_id: string;
  detail_id: string | null;
  period: string; // YYYY-MM
  amount: number;
}

export interface Customer {
  id: string;
  full_name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  stage: LeadStage;
  source: LeadSource | null; // legacy enum — kept for backfill; source_id is the source of truth
  source_id: string | null; // → lead_sources
  source_detail_id: string | null; // → lead_source_details (drill-down)
  source_detail_text: string | null; // referrer / group name (free text, only where needed)
  referred_by_customer_id: string | null; // referral: link to the existing customer who referred
  notes: string | null;
  assigned_to: string | null;
  /** pending until the assigned salesperson accepts. Null on older rows. */
  lead_acceptance?: "pending" | "accepted" | "declined" | null;
  lead_acceptance_note?: string | null;
  lead_acceptance_at?: string | null;
  lead_assigned_by?: string | null;
  workflow_stage_id: string | null;
  workflow_owner_id: string | null;
  next_action_due: string | null;
  qualified: boolean | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  // Geocode + cached property data (house value & details).
  latitude?: number | null;
  longitude?: number | null;
  property_value?: number | null;
  property_beds?: number | null;
  property_baths?: number | null;
  property_sqft?: number | null;
  property_year?: number | null;
  property_type?: string | null;
  property_checked_at?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface QualifyingQuestion {
  id: string;
  label: string;
  help: string | null;
  section: string;
  options: string[] | null;
  required: boolean;
  position: number;
  active: boolean;
  created_at: string;
}

export interface Activity {
  id: string;
  customer_id: string;
  user_id: string | null;
  type: ActivityType;
  body: string | null;
  created_at: string;
}

// --- Data-driven estimate questionnaire ------------------------------------
// Questions live in `estimate_questions` and are managed in Settings. Each
// question's `kind` decides how it's answered; `config` decides how the answer
// maps into estimate line items (so the flow + pricing are code-free to edit).
export type EstimateQuestionKind =
  | "areas" // list rooms with measurements → the area that feeds quantities
  | "floor_map" // assign a flooring product to each measured room (mixed jobs)
  | "product" // pick a catalog product → a material line (unit-correct)
  | "yesno" // toggle → optionally emit one line
  | "number" // a count/amount → qty × rate line (optional rate choices)
  | "choice" // single/multi choice → each picked option can emit a line
  | "text" // free note → appended to the job notes
  // Smart auto-calc kinds — the questionnaire does the math:
  | "cuts" // carpet/sheet cuts (length × roll width) → order qty; carpet tile uses this step to pick the SKU, not a cut plan
  | "stairs" // step count + type (waterfall/upholstered) → labor + carpet yd
  | "hs_stairs" // hard-surface stairs → step count + trim EACH; wrap sq ft is not automatic
  | "subfloor" // thickness → sheets = ceil(area ÷ 32)
  | "selflevel"; // self-leveler → bags from area + pour thickness

/** How one answer (or one chosen option) becomes a line item. */
export interface EstimateEmit {
  role: "material" | "labor"; // material → PO-eligible; labor → work order
  category: string; // ProductCategory for material, "labor" for labor
  description: string; // the line label on the estimate
  unit: string; // "sqft" | "sqyd" | "lnft" | "each" | "step" | "flat"
  per?: "area" | "flat" | "each"; // area → qty from measurements; flat → 1 charge; each → typed Amount
  cost: number; // our per-unit cost (sells at the target margin)
}

/** Why a guided-estimate question exists. */
export type QuestionPurpose =
  | "MEASUREMENT"
  | "MATERIAL"
  | "LABOR"
  | "PREP"
  | "ACCESSORY"
  | "PRICE"
  | "SCOPE"
  | "SCHEDULING"
  | "PURCHASING"
  | "WAREHOUSE"
  | "INSTALLATION"
  | "WARNING";

/**
 * Show this question when…
 * - `{ key, in }` — the keyed question's answer is one of `in`
 * - `{ all }` — every nested clause matches
 * - `{ any }` — at least one nested clause matches
 */
export type ShowIfClause =
  | { key: string; in: string[] }
  | { all: ShowIfClause[] }
  | { any: ShowIfClause[] };

/** One overlay clause — AND of families, systems, and/or substrate. */
export interface KnowledgeWhenClause {
  families?: string[];
  systems?: string[];
  /**
   * Positive substrate match (e.g. Concrete). Unanswered does not satisfy
   * an OR branch on its own — same as SQL `{ key: "substrate", in: [...] }`.
   */
  substrate?: string[];
  /**
   * Positive match on `subfloor_condition` labels (e.g. Moisture concerns).
   * Unanswered does not satisfy an OR branch on its own.
   */
  subfloor?: string[];
  /**
   * Positive match on existing-flooring / `hs_demo` labels (e.g. Carpet).
   * Unanswered does not satisfy an OR branch on its own. Removal follow-ups
   * belong to what is coming up, not only the new product family.
   */
  demo?: string[];
}

/**
 * Domain overlay on top of `show_if`. Unanswered gates do not hide.
 *
 * `families` / `systems` AND together. `any` is an OR of those clauses
 * (hardwood OR glue-down — not the intersection). Hide only when every
 * applicable clause fails with positive evidence.
 */
export interface KnowledgeWhen extends KnowledgeWhenClause {
  /** OR of family/system clauses. Matches 0190 `{ any: [hardwood, glue] }` show_if. */
  any?: KnowledgeWhenClause[];
  require?: { key: string; in: string[] };
  attachedPad?: "yes" | "no" | "any";
  purpose?: QuestionPurpose;
}

export interface EstimateQuestionConfig {
  // product
  category?: string; // catalog category to bias the picker + billing unit
  ask_source?: boolean; // ask Stock vs Order (+ vendor) for this material
  allow_additional?: boolean; // let one step add extra products for specific areas
  // yesno / number / choice
  emit?: EstimateEmit | null;
  default?: boolean; // yesno: preselect Yes
  rate_options?: { label: string; cost: number }[]; // number: pick the rate
  multi?: boolean; // choice: allow multiple
  // choice options; smart kinds also read `cost` (per-unit $) and `carpet_sqft`
  // (stairs: carpet allowance per step) off each option.
  options?: { label: string; emit?: EstimateEmit | null; cost?: number; carpet_sqft?: number }[];
  // Smart auto-calc knobs (all optional, editable per question in Settings):
  install_yd?: number; // carpet install labor $/sq yd (cuts + floor_map) — Settings only, never a hidden $6
  install_ft?: number; // hard-surface install labor $/sq ft (floor_map) — Settings only, never a hidden $2
  widths?: number[]; // cuts: selectable roll widths (default [12, 15])
  sheet_sqft?: number; // subfloor: coverage per sheet (4×8 = 32)
  coverage_sqft?: number; // selflevel: SF per bag at the reference thickness
  coverage_thickness_in?: number; // selflevel: reference pour thickness (0 = flat)
  default_thickness_in?: number; // selflevel: default pour thickness
  bag_cost?: number; // selflevel: our cost per bag
  labor_per_sqft?: number; // selflevel: self-leveling labor $/sq ft
  labor_per_step?: number; // hs_stairs: stair-install labor $/step (never × 8 sq ft)
  carpet_cost_per_yd?: number; // stairs: our cost per sq yd of stair carpet
  note?: boolean; // record the answer as a job condition on the work order
  /**
   * Conditional visibility. The common form is `{ key, in }` (show when that
   * question's answer is one of the listed values). Compound `{ all }` / `{ any }`
   * lets a question require more than one prior answer without a JSX maze.
   * Absent = always shown (until the flooring-knowledge overlay hides it).
   */
  show_if?: ShowIfClause | null;
  /**
   * Flooring-domain gate (family / install system / purpose). Overlay only
   * HIDES when prior answers prove the question is irrelevant.
   */
  knowledge_when?: KnowledgeWhen | null;
  /** Why this question exists — unused questions should be challenged. */
  purpose?: QuestionPurpose | null;
  // Per-room prep: answered once as the job default, with per-room overrides for
  // rooms flagged as "different prep" in the areas step.
  per_room?: boolean;
  // A choice step where each selected option is repeated with its own area
  // (e.g. multiple demo types, each with the sq ft it covers).
  per_area?: boolean;
  // A product step rendered as a repeatable list of trims/moldings — each a real
  // product with its own quantity, unit and stock/order source.
  trim_list?: boolean;
}

export interface EstimateQuestion {
  id: string;
  section: string;
  label: string;
  help: string | null;
  kind: EstimateQuestionKind;
  config: EstimateQuestionConfig;
  key: string | null; // stable slug for conditional references (show_if)
  required: boolean;
  active: boolean;
  position: number;
  created_at: string;
}

/** A saved room/area measurement for a customer (drives the sq ft calculator
 *  and the customer's Areas & measurements card). */
export interface CustomerArea {
  id: string;
  customer_id: string;
  position: number;
  name: string;
  length_in: number | null;
  width_in: number | null;
  sqft: number | null;
  note: string | null;
  differs: boolean; // needs different prep than the job default
  created_at: string;
}

export const LEAD_STAGE_LABELS: Record<LeadStage, string> = {
  new: "New",
  contacted: "Contacted",
  estimate_scheduled: "Estimate Scheduled",
  quoted: "Quoted",
  won: "Won",
  lost: "Lost",
};

/** Display order for the pipeline board / dropdowns. */
export const LEAD_STAGE_ORDER: LeadStage[] = [
  "new",
  "contacted",
  "estimate_scheduled",
  "quoted",
  "won",
  "lost",
];

/** Tailwind classes for each stage's badge. */
export const LEAD_STAGE_BADGE: Record<LeadStage, string> = {
  new: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  contacted: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  estimate_scheduled:
    "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300",
  quoted: "bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300",
  won: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  lost: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
};

/** Stages still "in play" (an open lead, not yet won/lost). */
export const OPEN_STAGES: LeadStage[] = [
  "new",
  "contacted",
  "estimate_scheduled",
  "quoted",
];

export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = {
  referral: "Referral",
  google: "Google / Search",
  website: "Website",
  angi: "Angi / HomeAdvisor",
  facebook: "Facebook",
  repeat: "Repeat Customer",
  walk_in: "Walk-in",
  other: "Other",
};

// --- Products / Estimates ---------------------------------------------------

export type ProductCategory =
  | "carpet"
  | "lvp"
  | "hardwood"
  | "laminate"
  | "tile"
  | "vinyl"
  | "underlayment"
  | "trim"
  | "labor"
  | "other";

/**
 * Roll goods — carpet and sheet vinyl — come off a wide roll, are sold by the
 * square yard, and are cut to size (so each piece has a cut dimension). Hard
 * surface (LVP, hardwood, laminate, tile) ships in cartons, is sold by the
 * square foot, and has NO cuts. This distinction drives cut/roll UI and the
 * work-order cut sizes.
 */
export const ROLL_GOOD_CATEGORIES: ProductCategory[] = ["carpet", "vinyl"];
export function isRollGoodCategory(
  category: string | null | undefined,
): boolean {
  // Carpet and sheet vinyl come off a roll and get a cut list. Pad also bills by
  // the square yard (see SQYD_CATEGORIES in src/lib/units.ts) but isn't cut to a
  // room's shape, so it is deliberately NOT a roll good here — the two lists
  // answer different questions and only overlap on the billing unit.
  return category === "carpet" || category === "vinyl";
}

/** Hard surface — LVP, hardwood, laminate, tile — ships in cartons, sold by the
 *  square foot, no cuts. The boxed-goods counterpart to roll goods. */
export const HARD_SURFACE_CATEGORIES: ProductCategory[] = [
  "lvp",
  "hardwood",
  "laminate",
  "tile",
];
export function isHardSurfaceCategory(
  category: string | null | undefined,
): boolean {
  return (
    category === "lvp" ||
    category === "hardwood" ||
    category === "laminate" ||
    category === "tile"
  );
}

/**
 * THE single classifier the field documents (staging sheet, work order, PO)
 * branch on, so carpet and hard-surface jobs always produce product-appropriate
 * content. "roll" = carpet/sheet vinyl (sq yd, cuts, pad); "hard" = boxed goods
 * (sq ft → cartons, lot/dye, subfloor prep); the rest are accessories/labor.
 */
export type MaterialClass = "roll" | "hard" | "pad" | "trim" | "labor" | "other";
export function materialClass(
  category: string | null | undefined,
): MaterialClass {
  if (isRollGoodCategory(category)) return "roll";
  if (isHardSurfaceCategory(category)) return "hard";
  if (category === "underlayment") return "pad";
  if (category === "trim") return "trim";
  if (category === "labor") return "labor";
  return "other";
}

export type EstimateStatus =
  | "draft"
  | "sent"
  | "approved"
  | "declined"
  | "changes_requested";

/** How the customer sees the quote: itemized vs a single lump-sum total. */
export type EstimatePresentation = "detailed" | "summary";

/** How a single estimate line is priced. */
export type LineType = "mat_labor" | "installed" | "flat";

/** Whether a line is measured/priced by square foot or square yard (carpet). */
export type MeasureUnit = "sqft" | "sqyd";

export const MEASURE_UNIT_LABELS: Record<MeasureUnit, string> = {
  sqft: "sq ft",
  sqyd: "sq yd",
};

export interface Product {
  id: string;
  name: string;
  category: ProductCategory;
  unit: string;
  material_rate: number;
  /**
   * Full-roll price when a mill prices a roll differently from a cut.
   * Estimates and purchase orders use material_rate (the cut). Null when the
   * sheet has only one price.
   */
  roll_rate?: number | null;
  labor_rate: number;
  sku: string | null;
  manufacturer: string | null;
  style: string | null;
  color: string | null;
  supplier: string | null;
  supplier_id: string | null;
  vendors?: ProductVendor[]; // who we buy it from (0/1 = simple; 2+ = multi-vendor)
  notes: string | null;
  active: boolean;
  track_stock: boolean;
  on_hand: number;
  on_order?: number; // placed on a stock PO, not yet received
  reorder_point: number;
  bin_location: string | null;
  stock_kind?: StockKind; // discrete (counted) | rolled (measured)
  reserved?: number;
  /** Moving weighted average unit cost (F6-P4). Null until first valued receive. */
  avg_unit_cost?: number | null;
  /**
   * Computed at read time (not a column): primary vendor cost, else material_rate.
   * Null when the catalog has no usable cost (default-0 with no vendor cost).
   */
  catalog_cost?: number | null;
  /**
   * Computed at read time (not a column): clearance sell, else target-margin sell
   * from catalog_cost. Null when sell cannot be derived (PRICE NEEDED).
   */
  catalog_sell?: number | null;
  clearance: boolean;
  clearance_price: number | null;
  sqft_per_box?: number | null; // hard surface: coverage per carton (vendor unit)
  roll_width_ft?: number | null; // carpet: broadloom roll width
  coverage_sqft?: number | null; // prep goods: SF a bag/unit covers (at ref thickness)
  coverage_thickness_in?: number | null; // reference pour thickness; null = flat coverage
  // Accessory provenance — set on trim items that belong to an accessory program.
  accessory_program_id?: string | null;
  accessory_type_id?: string | null;
  accessory_variant?: string | null; // the color/size key this item was generated for
  accessory_origin?: AccessoryOrigin | null;
  price_override?: number | null; // when set, regeneration leaves material_rate alone
  piece_length_in?: number | null; // unit='each': stick length for lnft → pieces. Null = TBD, never a hidden 94".
  /** Catalog spec columns — optional because older loads may omit them. */
  species?: string | null;
  wear_rating?: string | null;
  fiber?: string | null;
  wear_layer_mil?: number | null;
  thickness_mm?: number | null;
  face_weight_oz?: number | null;
  /**
   * Latest mill or distributor report. Not warehouse on_hand, and not a cost.
   * Attached at read time from supplier_item_facts.
   */
  mill_available?: number | null;
  mill_uom?: string | null;
  mill_spec_url?: string | null;
  mill_width_ft?: number | null;
  mill_length_ft?: number | null;
  mill_description?: string | null;
  mill_checked_at?: string | null;
  last_movement_at: string | null;
  created_at: string;
  updated_at: string;
}

// --- Accessory programs (generated trim / transition items) ------------------

/** What a type varies by. `size` millwork (baseboard) is primed, not color-matched. */
export type AccessoryAxis = "color" | "size" | "none";
export type AccessoryUnit = "each" | "lnft";

/**
 * `adopted` — an existing vendor row reverse-engineered into a program. Its
 * price, name, and SKU are the vendor's; regeneration never touches it.
 * `generated` — created by the generator, and therefore owned by it.
 */
export type AccessoryOrigin = "adopted" | "generated";

export interface AccessoryType {
  id: string;
  name: string;
  unit: AccessoryUnit;
  axis: AccessoryAxis;
  sizes: string[];
  piece_length_in: number | null;
  default_price: number;
  sort: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

/** A trim line bound to a flooring source — the colors come from real floors. */
export interface AccessoryProgram {
  id: string;
  name: string;
  manufacturer: string | null;
  style: string | null;
  color_source: "line" | "manufacturer" | "manual";
  manual_colors: string[];
  active: boolean;
  last_generated_at: string | null;
  created_at: string;
  updated_at: string;
}

/** program × type → THE price. One price, every color inherits it. */
export interface AccessoryProgramType {
  id: string;
  program_id: string;
  type_id: string;
  price: number;
  unit: AccessoryUnit | null; // overrides the type's unit
  piece_length_in: number | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export type StockKind = "discrete" | "rolled";

export type StockMovementKind =
  | "receive"
  | "pull"
  | "adjust"
  | "return"
  | "reserve"
  | "release";

export const STOCK_MOVEMENT_LABELS: Record<string, string> = {
  receive: "Received",
  pull: "Pulled / cut for job",
  adjust: "Adjustment",
  return: "Returned to stock",
  reserve: "Reserved for job",
  release: "Reservation released",
};

export interface StockMovement {
  id: string;
  product_id: string;
  qty: number;
  kind: string;
  job_id: string | null;
  customer_id: string | null;
  roll_id?: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
}

/** A physical roll OR a remnant (offcut) of a rolled product. */
export interface StockRoll {
  id: string;
  product_id: string;
  kind: "roll" | "remnant";
  unit: string; // sqyd | lnft
  width_ft: number | null;
  initial_qty: number;
  remaining_qty: number;
  location: string | null;
  status: "available" | "depleted" | "scrapped";
  usable: boolean | null;
  needs_shelving: boolean;
  source_roll_id: string | null;
  source_po_id: string | null;
  job_id: string | null;
  scrap_reason: string | null;
  note: string | null;
  dye_lot?: string | null;
  roll_number?: string | null;
  /** Job this roll is staged for. Distinct from job_id, which records the cut that created a remnant. */
  assigned_job_id?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** One measured piece of a flooring line — an area (and, for carpet, a cut off
 *  the roll). A line carries a list of these; they sum to its square footage. */
export interface LineMeasurement {
  label?: string | null; // room / area name (also the cut's room on the staging sheet)
  length_in: number; // inches
  width_in: number; // inches
  op?: "add" | "subtract" | null; // add (default) or subtract a cutout
}

export interface EstimateLineItem {
  id: string;
  option_id: string;
  position: number;
  room: string | null;
  description: string;
  note: string | null; // plain-language "what we're doing" note (customer scope + work order)
  line_type: LineType;
  sqft: number | null;
  length_in: number | null;
  width_in: number | null;
  measure_unit: MeasureUnit;
  material_rate: number | null;
  labor_rate: number | null;
  installed_rate: number | null;
  flat_amount: number | null;
  waste_pct: number | null;
  product_id: string | null;
  manufacturer: string | null;
  style: string | null;
  color: string | null;
  item_no: string | null;
  material_cost: number | null;
  labor_cost: number | null;
  quantity: number | null;
  unit: string | null;
  category: ProductCategory | null;
  from_stock?: boolean; // pulled from our stock → excluded from the PO
  margin_pct?: number | null; // per-line margin override (%); null = follow overall
  order_as_roll?: boolean; // PO shows one roll; work order keeps the cut sizes
  roll_width_ft?: number | null; // broadloom width (12 / 15) for the roll math
  sqft_per_box?: number | null; // hard surface: coverage per carton → carton count
  is_fill?: boolean; // carpet: a fill/seam piece (extra cut off the roll for an area)
  is_optional?: boolean; // an optional add-on within its option (owner-side marker)
  coverage_sqft?: number | null; // prep: SF per bag/unit at the reference thickness (snapshot)
  coverage_thickness_in?: number | null; // prep: reference thickness; null = flat coverage
  prep_thickness_in?: number | null; // prep: the pour thickness the bag calc used
  prep_key?: string | null; // links a prep material line to its auto-populated labor line
  measurements?: LineMeasurement[] | null; // the measured pieces (areas / carpet cuts)
}

export interface EstimateOption {
  id: string;
  estimate_id: string;
  name: string;
  position: number;
  notes: string | null;
  created_at: string;
  line_items?: EstimateLineItem[];
}

export interface Estimate {
  id: string;
  customer_id: string;
  title: string | null;
  status: EstimateStatus;
  presentation: EstimatePresentation; // "detailed" = itemized (price per line); "summary" = one lump sum
  show_project_details: boolean; // show the captured questionnaire answers on the customer copy
  tax_rate: number;
  discount_kind: "amount" | "percent";
  discount_value: number;
  target_margin: number | null; // estimate-wide gross-margin default (%)
  /** Manual commission %; null = use org `job_commission_pct`. */
  commission_override_pct?: number | null;
  /** Manual commission $; when set, wins over percent. Null = not a $ override. */
  commission_override_amount?: number | null;
  commission_overridden_at?: string | null;
  commission_overridden_by?: string | null;
  notes: string | null;
  job_description: string | null;
  customer_response_note: string | null;
  /** Set when the customer clicks that they want to discuss this estimate. */
  discussion_requested_at?: string | null;
  /** Optional note left with a discussion request. */
  discussion_note?: string | null;
  valid_until: string | null;
  sent_at: string | null;
  thankyou_sent_at: string | null;
  viewed_at: string | null;
  accepted_option_id: string | null;
  recommended_option_id: string | null; // owner-flagged option to highlight to the customer
  /** When the current commercial approval was recorded (Step 6). Null on legacy. */
  approved_at?: string | null;
  approval_source?: "staff" | "portal" | null;
  approved_by_user_id?: string | null;
  approved_by_customer_id?: string | null;
  current_approval_snapshot_id?: string | null;
  /** Live commercial content changed after latest approval — needs reapproval. */
  approval_stale?: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  options?: EstimateOption[];
}

export const PRODUCT_CATEGORY_LABELS: Record<ProductCategory, string> = {
  carpet: "Carpet",
  lvp: "Luxury Vinyl Plank",
  hardwood: "Hardwood",
  laminate: "Laminate",
  tile: "Tile",
  vinyl: "Sheet Vinyl",
  underlayment: "Underlayment",
  trim: "Trim / Molding",
  labor: "Labor",
  other: "Other",
};

export const PRODUCT_CATEGORY_ORDER: ProductCategory[] = [
  "carpet",
  "lvp",
  "hardwood",
  "laminate",
  "tile",
  "vinyl",
  "underlayment",
  "trim",
  "labor",
  "other",
];

/**
 * What a catalog product may be. Labor is work on an estimate — its own line,
 * its own cost — and is never a SKU you stock, search, or import.
 */
export const CATALOG_PRODUCT_CATEGORIES = PRODUCT_CATEGORY_ORDER.filter(
  (c): c is Exclude<ProductCategory, "labor"> => c !== "labor",
);

export function isLaborCategory(category: string | null | undefined): boolean {
  return (category ?? "").trim().toLowerCase() === "labor";
}

export function isCatalogProductCategory(
  category: string | null | undefined,
): category is Exclude<ProductCategory, "labor"> {
  return (CATALOG_PRODUCT_CATEGORIES as readonly string[]).includes(
    (category ?? "").trim(),
  );
}

/**
 * Category to store on a catalog row. Labor returns null so the importer
 * skips the row instead of filing install work under Other.
 * Anything else unknown becomes Other.
 */
export function catalogProductCategory(
  category: string | null | undefined,
): Exclude<ProductCategory, "labor"> | null {
  if (isLaborCategory(category)) return null;
  const c = (category ?? "").trim().toLowerCase();
  if ((CATALOG_PRODUCT_CATEGORIES as readonly string[]).includes(c)) {
    return c as Exclude<ProductCategory, "labor">;
  }
  return "other";
}

export const LABOR_NOT_A_PRODUCT =
  "Labor is not a product. Add it as a labor line on the estimate.";

export const ESTIMATE_STATUS_LABELS: Record<EstimateStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  approved: "Approved",
  declined: "Declined",
  changes_requested: "Changes Requested",
};

export const ESTIMATE_STATUS_BADGE: Record<EstimateStatus, string> = {
  draft: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  sent: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  approved: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  declined: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
  changes_requested:
    "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
};

export const ESTIMATE_PRESENTATION_LABELS: Record<EstimatePresentation, string> = {
  detailed: "Itemized (line by line)",
  summary: "Lump sum (single total)",
};

export const LINE_TYPE_LABELS: Record<LineType, string> = {
  mat_labor: "Material + Labor",
  installed: "Installed / sq ft",
  flat: "Flat amount",
};

// --- Estimate Wizard (configurable questions) -------------------------------

export type WizardQuestionKind = "detail" | "addon";
export type WizardQuestionInput = "text" | "yesno" | "number";

export interface WizardQuestion {
  id: string;
  label: string;
  help: string | null;
  kind: WizardQuestionKind;
  input: WizardQuestionInput;
  options: string[] | null;
  section: string;
  required: boolean;
  default_amount: number | null;
  position: number;
  active: boolean;
  created_at: string;
}

/** Canonical journey order for wizard sections; unknown sections sort last. */
export const WIZARD_SECTIONS: string[] = [
  "The customer & project",
  "The space",
  "Existing floor & subfloor",
  "Product & style",
  "Installation logistics",
  "Add-ons & extras",
  "Job details",
];

export function wizardSectionRank(section: string): number {
  const i = WIZARD_SECTIONS.indexOf(section);
  return i === -1 ? WIZARD_SECTIONS.length : i;
}

export const WIZARD_KIND_LABELS: Record<WizardQuestionKind, string> = {
  detail: "Detail (adds to job description)",
  addon: "Add-on (adds a line item)",
};

export const WIZARD_INPUT_LABELS: Record<WizardQuestionInput, string> = {
  text: "Text",
  yesno: "Yes / No",
  number: "Number",
};

// --- Jobs & Work Orders -----------------------------------------------------

export type JobStatus =
  | "unscheduled"
  | "scheduled"
  | "in_progress"
  | "completed"
  | "cancelled";

export interface ServiceAddress {
  id: string;
  customer_id: string;
  label: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** One line: "Label — 123 Main St, City ST 00000" (label optional). */
export function formatServiceAddress(a: {
  label?: string | null;
  street?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
}): string {
  const line = [a.street, [a.city, a.state].filter(Boolean).join(", "), a.zip]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (a.label && line) return `${a.label} — ${line}`;
  return a.label || line || "Address";
}

export interface Job {
  id: string;
  customer_id: string;
  estimate_id: string | null;
  option_id: string | null;
  service_address_id?: string | null;
  title: string | null;
  migrated?: boolean; // carried over from prior system at go-live
  status: JobStatus;
  /** Stamped when status first becomes completed (jobs.completed_at). */
  completed_at?: string | null;
  scheduled_date: string | null;
  scheduled_end: string | null;
  arrival_window?: string | null; // install arrival window "HH:MM-HH:MM" (migration 0066)
  assigned_to: string | null;
  assigned_crew_id?: string | null; // managed install crew (parallel to assigned_to)
  site_street: string | null;
  site_city: string | null;
  site_state: string | null;
  site_zip: string | null;
  notes: string | null;
  delivery_type: JobDeliveryType;
  /** Where THIS job stands (migration 0150). The stage lives on the job so an
   *  account with several running can hold several positions at once; the
   *  customer keeps its own for the phase before any job exists. See
   *  src/lib/work-stage.ts. */
  workflow_stage_id?: string | null;
  workflow_owner_id?: string | null;
  next_action_due?: string | null;
  warehouse_status: WarehouseStatus;
  // Warehouse staging lifecycle (migration 0060)
  warehouse_submitted_at?: string | null;
  warehouse_assigned_to?: string | null;
  warehouse_accepted_at?: string | null;
  warehouse_ack_at?: string | null;
  staging_location?: string | null;
  warehouse_ready_at?: string | null;
  open_for_claim: boolean;
  /** requested = date held, customer not told it is locked. confirmed = told. */
  install_hold?: "requested" | "confirmed" | null;
  /** Mill or installer claim. Stays on the balance. Left out of sales totals. */
  is_claim?: boolean;
  // Job-board target (migration 0088): when you want it done + expected days.
  board_wanted_start?: string | null;
  board_wanted_end?: string | null;
  board_expected_days?: number | null;
  // Job-board targeting (migration 0089): null/empty = everyone; else only these
  // installer ids see it on the board.
  board_installer_ids?: string[] | null;
  reminder_sent_at: string | null;
  /** What the job REALLY cost, recorded at close-out. Null ≠ zero: null means
   *  nobody has said yet, and closed_out_at is what distinguishes them. */
  estimated_material_cost?: number | null;
  estimated_labor_cost?: number | null;
  actual_material_cost?: number | null;
  actual_labor_cost?: number | null;
  actual_other_cost?: number | null;
  closeout_notes?: string | null;
  closed_out_at?: string | null;
  closed_out_by?: string | null;
  show_prices?: boolean; // show prices on this work order
  installer_collects_balance?: boolean | null; // per-job override; null = inherit global
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type JobDeliveryType =
  | "cash_carry"
  | "deliver"
  | "installer_pickup"
  | "deliver_acclimate";
export type WarehouseStatus =
  | "pending"
  | "staged"
  | "out_for_delivery"
  | "delivered"
  | "picked_up";
export type JobApplicationStatus = "applied" | "accepted" | "declined";

export interface JobApplication {
  id: string;
  job_id: string;
  installer_id: string;
  status: JobApplicationStatus;
  note: string | null;
  created_at: string;
}

export const JOB_DELIVERY_LABELS: Record<JobDeliveryType, string> = {
  deliver: "Deliver to site",
  installer_pickup: "Installer pick-up",
  deliver_acclimate: "Deliver for acclimation",
  cash_carry: "Cash & Carry",
};

export const WAREHOUSE_STATUS_LABELS: Record<WarehouseStatus, string> = {
  pending: "Not started",
  staged: "Staged",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  picked_up: "Picked up",
};

export const WAREHOUSE_STATUS_ORDER: WarehouseStatus[] = [
  "pending",
  "staged",
  "out_for_delivery",
  "delivered",
  "picked_up",
];

export const WAREHOUSE_STATUS_BADGE: Record<WarehouseStatus, string> = {
  pending: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  staged: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  out_for_delivery:
    "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  delivered: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  picked_up: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
};

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  unscheduled: "Unscheduled",
  scheduled: "Scheduled",
  in_progress: "In Progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const JOB_STATUS_ORDER: JobStatus[] = [
  "unscheduled",
  "scheduled",
  "in_progress",
  "completed",
  "cancelled",
];

export const JOB_STATUS_BADGE: Record<JobStatus, string> = {
  unscheduled: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  scheduled: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  in_progress:
    "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  completed: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  cancelled: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
};

// --- Purchase Orders --------------------------------------------------------

// Lifecycle: Draft (no number yet) → Ordered (issued, number stamped) →
// Received → Closed. Void is terminal and keeps its number. "cancelled" is the
// legacy value kept for old rows; new voids use "void".
export type PoStatus =
  | "draft"
  | "ordered"
  | "received"
  | "closed"
  | "void"
  | "cancelled";

export interface PoItem {
  id: string;
  po_id: string;
  product_id: string | null;
  position: number;
  description: string;
  quantity: number | null;
  unit: string;
  unit_cost: number | null;
  manufacturer: string | null;
  style: string | null;
  color: string | null;
  item_no: string | null;
  // Attribution when the line is for a different job/client than the PO header
  // (a shared order). Null = belongs to the PO's own customer/job.
  for_job_id: string | null;
  for_customer_id: string | null;
  note: string | null;
  // Operational job material line this item covers (Step 4 / P8). Null on
  // legacy/manual rows — those do not auto-satisfy per-line coverage.
  job_line_id: string | null;
  received_qty: number | null;
  received_at: string | null;
  received_by: string | null;
  receiving_note: string | null;
  // Vendor-unit helpers: product category (for carpet-vs-hard rendering), hard
  // surface / exclusive carpet tile → carton count = ceil(sq ft / sqft_per_box)
  // (sq yd × 9 first); exclusive carpet-tile boxed $/box onto sq yd is $/coverage;
  // hard-surface boxed $/box onto sq ft is $/coverage;
  // carpet roll goods → broadloom roll width. Null when not applicable.
  category: string | null;
  sqft_per_box: number | null;
  roll_width_ft: number | null;
}

// Where a PO's materials come from. Manufacturer/Distributor = an outside order;
// "stock" = pulled from our own inventory.
export type PoSourceType = "manufacturer" | "distributor" | "stock";

export const PO_SOURCE_LABELS: Record<PoSourceType, string> = {
  manufacturer: "Manufacturer",
  distributor: "Distributor",
  stock: "From stock",
};

export const PO_SOURCE_BADGE: Record<PoSourceType, string> = {
  manufacturer: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  distributor: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  stock: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
};

export interface PurchaseOrder {
  id: string;
  po_number: number | null;
  customer_id: string | null;
  estimate_id: string | null;
  job_id: string | null;
  supplier: string | null;
  supplier_id: string | null;
  source_type: PoSourceType | null;
  status: PoStatus;
  notes: string | null;
  eta_date: string | null;
  backordered: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  items?: PoItem[];
}

export const PO_STATUS_LABELS: Record<PoStatus, string> = {
  draft: "Draft",
  ordered: "Ordered",
  received: "Received",
  closed: "Closed",
  void: "Void",
  cancelled: "Void",
};

// The forward lifecycle a PO moves through (Void is terminal, applied separately).
export const PO_STATUS_ORDER: PoStatus[] = [
  "draft",
  "ordered",
  "received",
  "closed",
];

export const PO_STATUS_BADGE: Record<PoStatus, string> = {
  draft: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  ordered: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  received: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  closed: "bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200",
  void: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 line-through",
  cancelled: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 line-through",
};

/** Human-readable PO number, e.g. "PO-1047". Null until the PO is issued. */
export function formatPoNumber(n: number | null | undefined): string {
  return n == null ? "Draft" : `PO-${n}`;
}

/** Statuses that carry a permanent, issued PO number. */
export const PO_ISSUED_STATUSES: PoStatus[] = ["ordered", "received", "closed"];

// --- Client orders (cash-and-carry / pickup) --------------------------------

export type OrderStatus = "submitted" | "approved" | "declined" | "cancelled";

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  submitted: "Needs review",
  approved: "Approved",
  declined: "Declined",
  cancelled: "Cancelled",
};

export const ORDER_STATUS_BADGE: Record<OrderStatus, string> = {
  submitted: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  approved: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  declined: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
  cancelled: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
};

/** One measured cut on an order line: 12' wide x 14'6" long. */
export interface OrderCutRow {
  width_ft: number;
  length_ft: number;
  length_in: number;
}

export interface OrderItem {
  id: string;
  order_id: string;
  product_id: string | null;
  position: number;
  description: string;
  color: string | null;
  style: string | null;
  quantity: number | null;
  unit: string;
  cut_notes: string | null;
  /** The cuts as data (migration 0148). cut_notes holds the same as text. */
  cuts: OrderCutRow[] | null;
  retail_price: number | null; // unit retail the customer was shown
  requested_price: number | null; // unit price the customer asked to pay
}

/** What was promised to the customer at approval (migration 0151). */
export type OrderReadyKind = "from_stock" | "on_order";

export type OrderStockStatus =
  | "unknown"
  | "in_stock"
  | "out_of_stock"
  | "partial";

export const ORDER_STOCK_LABELS: Record<OrderStockStatus, string> = {
  unknown: "Stock: not checked",
  in_stock: "In stock",
  out_of_stock: "Out of stock",
  partial: "Partial",
};

export const ORDER_STOCK_BADGE: Record<OrderStockStatus, string> = {
  unknown: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  in_stock: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  out_of_stock: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
  partial: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
};

export interface Order {
  id: string;
  customer_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  status: OrderStatus;
  source: "portal" | "public";
  /** When the customer needs it (yyyy-mm-dd). Asked on the order form. */
  date_needed: string | null;
  notes: string | null;
  decline_reason: string | null;
  stock_status: OrderStockStatus;
  stock_note: string | null;
  /** The pickup date promised at approval, and which promise it was. Optional
   *  because they arrive in migration 0151. */
  ready_date?: string | null;
  ready_kind?: OrderReadyKind | null;
  stock_checked_by?: string | null;
  stock_checked_at: string | null;
  customer_stock_notified_at: string | null;
  invoice_id: string | null;
  job_id: string | null;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
  items?: OrderItem[];
}

// --- Invoicing & Payments ---------------------------------------------------

export type InvoiceStatus = "draft" | "sent" | "partial" | "paid" | "void";

/** How an estimate-derived invoice relates to approved commercial history. */
export type InvoiceCommercialKind =
  | "original"
  | "replacement"
  | "supplemental";

export type PaymentMethod =
  | "card"
  | "cash"
  | "check"
  | "echeck"
  | "financing"
  | "link"
  | "other";

export interface InvoiceItem {
  id: string;
  invoice_id: string;
  position: number;
  description: string;
  quantity: number | null;
  unit: string;
  rate: number | null;
}

export type PaymentRecordStatus = "active" | "void";

export interface Payment {
  id: string;
  invoice_id: string;
  amount: number;
  method: PaymentMethod;
  reference: string | null;
  paid_at: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  /** active | void — void payments do not reduce balance. Legacy null = active. */
  status?: PaymentRecordStatus | null;
  voided_at?: string | null;
  voided_by?: string | null;
  void_reason?: string | null;
  idempotency_key?: string | null;
}

export type CreditMemoKind = "commercial" | "manual";
export type CreditMemoStatus = "issued" | "void";
export type CreditApplicationStatus = "active" | "void";
export type RefundRecordStatus = "active" | "void";

export interface CreditMemo {
  id: string;
  customer_id: string;
  estimate_id: string | null;
  job_id: string | null;
  approval_snapshot_id: string | null;
  amount: number;
  reason: string;
  notes: string | null;
  kind: CreditMemoKind;
  status: CreditMemoStatus;
  issued_at: string;
  created_at: string;
  created_by: string | null;
  voided_at?: string | null;
  voided_by?: string | null;
  void_reason?: string | null;
  idempotency_key?: string | null;
  applications?: CreditApplication[];
  refunds?: CustomerRefund[];
}

export interface CreditApplication {
  id: string;
  credit_memo_id: string;
  invoice_id: string;
  amount: number;
  status: CreditApplicationStatus;
  created_at: string;
  created_by: string | null;
  voided_at?: string | null;
  voided_by?: string | null;
  void_reason?: string | null;
  idempotency_key?: string | null;
}

export interface CustomerRefund {
  id: string;
  customer_id: string;
  credit_memo_id: string;
  amount: number;
  method: PaymentMethod;
  reference: string | null;
  refunded_at: string | null;
  notes: string | null;
  status: RefundRecordStatus;
  created_at: string;
  created_by: string | null;
  voided_at?: string | null;
  voided_by?: string | null;
  void_reason?: string | null;
  idempotency_key?: string | null;
}

export interface Invoice {
  id: string;
  customer_id: string;
  job_id: string | null;
  estimate_id: string | null;
  /** Approval snapshot this estimate-derived invoice billed; null = legacy/unlinked. */
  approval_snapshot_id?: string | null;
  /** original | replacement | supplemental — null for blank/non-estimate invoices. */
  commercial_kind?: InvoiceCommercialKind | null;
  number: string | null;
  migrated?: boolean; // carried over from prior system at go-live
  status: InvoiceStatus;
  presentation: EstimatePresentation;
  issue_date: string | null;
  due_date: string | null;
  tax_rate: number;
  notes: string | null;
  terms: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** Walk-in / counter sale paid at the register (migration 0144). */
  counter_sale?: boolean;
  items?: InvoiceItem[];
  payments?: Payment[];
  creditApplications?: CreditApplication[];
  /** Active deposit applications (sum attached in data loaders). */
  appliedDeposits?: number;
  /** Active write-offs (sum attached in data loaders). */
  appliedWriteOffs?: number;
}

export const INVOICE_COMMERCIAL_KIND_LABELS: Record<
  InvoiceCommercialKind,
  string
> = {
  original: "Original",
  replacement: "Replacement",
  supplemental: "Change order",
};

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  partial: "Partially Paid",
  paid: "Paid",
  void: "Void",
};

export const INVOICE_STATUS_ORDER: InvoiceStatus[] = [
  "draft",
  "sent",
  "partial",
  "paid",
  "void",
];

export const INVOICE_STATUS_BADGE: Record<InvoiceStatus, string> = {
  draft: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  sent: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  partial: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  paid: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  void: "bg-zinc-100 text-zinc-500 line-through dark:bg-zinc-800",
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  card: "Credit Card",
  cash: "Cash",
  check: "Check",
  echeck: "eCheck / ACH",
  financing: "Financing",
  link: "Online Payment Link",
  other: "Other",
};

// --- Job files (photos + signature) -----------------------------------------

export type JobFileKind = "photo" | "signature";

export interface JobFile {
  id: string;
  job_id: string;
  path: string;
  kind: JobFileKind;
  caption: string | null;
  signer_name: string | null;
  uploaded_by: string | null;
  created_at: string;
}

export interface JobFileWithUrl extends JobFile {
  url: string | null;
}

// --- Messaging --------------------------------------------------------------

export type MessageChannel = "internal" | "client";

export interface Message {
  id: string;
  customer_id: string;
  channel: MessageChannel;
  /** office = sales and the office. shop = the shared Shop talk thread. */
  audience?: "office" | "shop";
  author_id: string | null;
  body: string;
  created_at: string;
}

export interface MessageWithAuthor extends Message {
  author_name: string;
}

// --- Expenses / Finance -----------------------------------------------------

export type ExpenseCategory =
  | "materials"
  | "labor"
  | "subcontractor"
  | "vehicle"
  | "fuel"
  | "rent"
  | "utilities"
  | "insurance"
  | "marketing"
  | "tools"
  | "payroll"
  | "office"
  | "other";

export interface Expense {
  id: string;
  date: string;
  category: ExpenseCategory;
  amount: number;
  vendor: string | null;
  note: string | null;
  job_id: string | null;
  created_by: string | null;
  created_at: string;
}

export type LaborBasis = "flat" | "per_sqft" | "per_sqyd";

export const LABOR_BASIS_LABELS: Record<LaborBasis, string> = {
  flat: "Flat (per job)",
  per_sqft: "Per sq ft",
  per_sqyd: "Per sq yd",
};

/** A subcontractor / crew payout recorded against a job (the real labor cost). */
export interface JobLabor {
  id: string;
  job_id: string;
  payee: string | null;
  basis: LaborBasis;
  rate: number | null;
  area: number | null;
  amount: number;
  paid: boolean;
  paid_on: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BusinessSettings {
  id: string;
  target_gross_margin_pct: number;
  monthly_revenue_goal: number;
  sample_loan_days: number;
  sample_reminder_lead_days: number;
  sample_default_deposit: number;
  sample_max_out: number; // 0 = no limit
  installer_collects_balance: boolean; // installers can collect the balance on site
  notify_staff: boolean; // texts/emails to staff, installers, warehouse, sales
  notify_customers: boolean; // texts/emails to customers (off until ready)
  // Fuel is its own line on the customer bill. Car allowance and commission
  // are internal costs and are not added to line prices. The salesperson's
  // gas is their share of the fuel charge — it is not taken off the cost.
  job_fuel_charge: number; // fuel line on the customer bill
  job_fuel_fee: number; // of that fuel, the dollars that go to the salesperson
  job_car_allowance: number; // vehicle allowance, an internal cost
  job_commission_pct: number; // commission, as a percent of the flooring sale, an internal cost
  updated_at: string;
}

// --- Sample checkout / return ----------------------------------------------

export type SampleStatus = "out" | "returned" | "lost";

export interface SampleCheckoutItem {
  id: string;
  checkout_id: string;
  product_id: string | null;
  label: string;
  qty: number;
  returned: boolean;
  created_at: string;
}
export interface SampleCheckout {
  id: string;
  customer_id: string;
  status: SampleStatus;
  checked_out_at: string;
  due_date: string;
  returned_at: string | null;
  deposit: number | null;
  notes: string | null;
  last_reminder_on: string | null;
  created_at: string;
  items: SampleCheckoutItem[];
  customer_name?: string | null;
}

// --- Booking calendar -------------------------------------------------------

export type AppointmentColor =
  | "blue"
  | "green"
  | "amber"
  | "violet"
  | "rose"
  | "gray"
  | "teal";

export const APPOINTMENT_COLORS: AppointmentColor[] = [
  "blue",
  "green",
  "amber",
  "violet",
  "rose",
  "gray",
  "teal",
];

/** Tailwind classes per color token, for chips and calendar blocks. */
export const APPOINTMENT_COLOR_CLASSES: Record<
  AppointmentColor,
  { block: string; chip: string; dot: string }
> = {
  blue: { block: "border-blue-300 bg-blue-50 text-blue-900", chip: "bg-blue-500/10 text-blue-600", dot: "bg-blue-500" },
  green: { block: "border-emerald-300 bg-emerald-50 text-emerald-900", chip: "bg-emerald-500/10 text-emerald-600", dot: "bg-emerald-500" },
  amber: { block: "border-amber-300 bg-amber-50 text-amber-900", chip: "bg-amber-500/10 text-amber-600", dot: "bg-amber-500" },
  violet: { block: "border-violet-300 bg-violet-50 text-violet-900", chip: "bg-violet-500/10 text-violet-600", dot: "bg-violet-500" },
  rose: { block: "border-rose-300 bg-rose-50 text-rose-900", chip: "bg-rose-500/10 text-rose-600", dot: "bg-rose-500" },
  gray: { block: "border-gray-300 bg-gray-50 text-gray-900", chip: "bg-gray-500/10 text-gray-600", dot: "bg-gray-500" },
  teal: { block: "border-teal-300 bg-teal-50 text-teal-900", chip: "bg-teal-500/10 text-teal-600", dot: "bg-teal-500" },
};

export type AppointmentKind =
  | "showroom"
  | "in_home"
  | "measure"
  | "pickup"
  | "other";

export interface AppointmentType {
  id: string;
  name: string;
  duration_min: number;
  color: AppointmentColor;
  kind: AppointmentKind;
  requires_rep: boolean;
  active: boolean;
  position: number;
  created_at: string;
  updated_at: string;
}

export interface ShowroomSettings {
  id: string;
  open_days: string; // CSV of 0..6
  day_start: string; // HH:MM
  day_end: string; // HH:MM
  slot_interval_min: number;
  capacity: number;
  buffer_min: number;
  booking_enabled: boolean;
  booking_notice_hours: number;
  updated_at: string;
}

export type AppointmentStatus =
  | "pending"
  | "scheduled"
  | "completed"
  | "cancelled"
  | "no_show";

export interface Appointment {
  id: string;
  customer_id: string | null;
  estimate_id: string | null;
  salesperson_id: string | null;
  type_id: string | null;
  kind: string;
  starts_at: string;
  ends_at: string | null;
  address: string | null;
  drive_minutes: number | null;
  notes: string | null;
  status: AppointmentStatus;
  seq: number;
  is_block: boolean;
  title: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  source: string;
  created_by: string | null;
  created_at: string;
}

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  materials: "Materials",
  labor: "Labor",
  subcontractor: "Subcontractor",
  vehicle: "Vehicle",
  fuel: "Fuel",
  rent: "Rent",
  utilities: "Utilities",
  insurance: "Insurance",
  marketing: "Marketing",
  tools: "Tools",
  payroll: "Payroll",
  office: "Office",
  other: "Other",
};

export const EXPENSE_CATEGORY_ORDER: ExpenseCategory[] = [
  "materials",
  "labor",
  "subcontractor",
  "vehicle",
  "fuel",
  "rent",
  "utilities",
  "insurance",
  "marketing",
  "tools",
  "payroll",
  "office",
  "other",
];

// --- Workflow stages & handoffs --------------------------------------------

export type StageAutoAction =
  | "none"
  | "schedule_estimate"
  | "build_quote"
  | "collect_deposit"
  | "schedule_install";

export interface WorkflowStage {
  id: string;
  name: string;
  position: number;
  color: string;
  default_owner: string | null;
  owner_duty: string | null; // which duty owns this stage (scopes the owner picker); null = anyone
  auto_action: StageAutoAction;
  /** Lost/Parked authority. Null only before backfill. Labels do not write this. */
  outcome: WorkflowStageOutcome | null;
  next_action: string | null;
  sla_hours: number;
  created_at: string;
}

export const STAGE_AUTO_ACTION_LABELS: Record<StageAutoAction, string> = {
  none: "No auto-action",
  schedule_estimate: "Open estimate scheduler",
  build_quote: "Open quote builder",
  collect_deposit: "Open deposit invoice",
  schedule_install: "Open install scheduler",
};

export interface Handoff {
  id: string;
  customer_id: string;
  from_stage_id: string | null;
  to_stage_id: string | null;
  from_user: string | null;
  to_user: string | null;
  note: string | null;
  created_at: string;
}

/** Tailwind classes for a stage's color token. */
export const STAGE_COLOR_BADGE: Record<string, string> = {
  blue: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  cyan: "bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300",
  green: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  purple: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300",
  indigo: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300",
  teal: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300",
  rose: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
  zinc: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
};

export const STAGE_COLORS = [
  "blue",
  "amber",
  "cyan",
  "green",
  "purple",
  "indigo",
  "teal",
  "rose",
  "zinc",
];

// ── Cancellation reasons (why a deal/job fell through) ─────────────────────
export interface CancelReason {
  id: string;
  label: string;
  position: number;
  active: boolean;
}

// ── Installer bills (subcontractor labor billing) ──────────────────────────
export type InstallerBillStatus = "draft" | "approved" | "paid" | "void" | "cancelled";
export type BillLineSource = "from_work_order" | "manually_added";
export type InstallerWorkerKind = "employee" | "subcontractor" | "unknown";

export const INSTALLER_BILL_STATUS_LABELS: Record<InstallerBillStatus, string> = {
  draft: "Draft (committed, not actual)",
  approved: "Approved — owed",
  paid: "AP paid (subcontractor)",
  void: "Reversed",
  cancelled: "Cancelled",
};

export interface InstallerBill {
  id: string;
  job_id: string;
  installer_id: string | null;
  crew_id?: string | null;
  worker_kind?: InstallerWorkerKind | null;
  status: InstallerBillStatus;
  subtotal: number;
  adjustments: number;
  total: number;
  notes: string | null;
  service_date?: string | null;
  created_at: string;
  approved_at: string | null;
  approved_by?: string | null;
  paid_at: string | null;
  ap_bill_id?: string | null;
  ap_sync_status?: string | null;
  reversal_of_bill_id?: string | null;
  void_reason?: string | null;
  payroll_ops_status?: "none" | "recorded" | null;
}

export interface InstallerBillLine {
  id: string;
  bill_id: string;
  description: string;
  quantity: number | null;
  unit: string | null;
  rate: number | null;
  line_total: number;
  source: BillLineSource;
  is_modified: boolean;
  change_reason: string | null;
  position: number;
  job_line_id?: string | null;
}
