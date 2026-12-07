import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getEstimate, listLineSuggestions } from "@/lib/data/estimates";
import { listAddonCatalog } from "@/lib/data/addon-defaults";
import { getCustomer } from "@/lib/data/customers";
import { listCustomerAreas } from "@/lib/data/customer-areas";
import { getOrgSettings } from "@/lib/data/org";
import { getBusinessSettings } from "@/lib/data/business-settings";
import { createClient } from "@/lib/supabase/server";
import { getEstimateBuilderDraft } from "../../actions";
import { EstimateBuilder } from "../../estimate-builder";

export const metadata: Metadata = { title: "Edit estimate" };

export default async function EditEstimatePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ print?: string }>;
}) {
  const { id } = await params;
  const estimate = await getEstimate(id);
  if (!estimate) notFound();

  // The catalog unit of each linked product — so the builder can flag a line
  // that's priced by area when its product is really sold by the each/bag.
  const productIds = [
    ...new Set(
      (estimate.options ?? [])
        .flatMap((o) => o.line_items ?? [])
        .map((l) => l.product_id)
        .filter(Boolean) as string[],
    ),
  ];
  // The property this estimate is for — printed on the customer's copy from
  // inside the builder too, not just from the estimate page.
  const svcId =
    (estimate as { service_address_id?: string | null }).service_address_id ?? null;
  const supabase = await createClient();
  const [customer, org, biz, suggestions, addonCatalog, sp, builderDraft, productResult, addressResult, customerAreas] =
    await Promise.all([
      getCustomer(estimate.customer_id),
      getOrgSettings(),
      getBusinessSettings(),
      listLineSuggestions(),
      listAddonCatalog(),
      searchParams,
      getEstimateBuilderDraft(id),
      productIds.length
        ? supabase
            .from("products")
            .select("id, unit, material_rate, labor_rate, category, sqft_per_box")
            .in("id", productIds)
        : Promise.resolve({ data: [] as { id: string; unit: string | null; material_rate: number | null; labor_rate: number | null; category: string | null; sqft_per_box: number | string | null }[] }),
      svcId
        ? supabase
            .from("service_addresses")
            .select("label, street, city, state, zip")
            .eq("id", svcId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      listCustomerAreas(estimate.customer_id),
    ]);
  const autoPrint = sp.print === "1";
  const productUnits: Record<string, string> = {};
  const productDefaults: Record<
    string,
    {
      material_rate: number;
      labor_rate: number;
      unit: string;
      category?: string | null;
      sqft_per_box?: number | string | null;
    }
  > = {};
  for (const p of productResult.data ?? []) {
    const unit = (p.unit as string) ?? "";
    productUnits[p.id as string] = unit;
    productDefaults[p.id as string] = {
      material_rate: Number(p.material_rate) || 0,
      labor_rate: Number(p.labor_rate) || 0,
      unit,
      category: (p.category as string) ?? null,
      sqft_per_box: p.sqft_per_box,
    };
  }
  const sa = addressResult.data;
  const siteAddress = sa
    ? [
        sa.label,
        [sa.street, [sa.city, sa.state].filter(Boolean).join(", "), sa.zip]
          .filter(Boolean)
          .join(", "),
      ]
        .filter(Boolean)
        .join(" — ")
    : "";

  return (
    <EstimateBuilder
      estimate={estimate}
      customerName={customer?.full_name ?? "customer"}
      customer={customer}
      org={org}
      fuelFee={biz.job_fuel_fee}
      fuelCharge={biz.job_fuel_charge}
      carAllowance={biz.job_car_allowance}
      commissionPct={biz.job_commission_pct}
      autoPrint={autoPrint}
      colorSuggestions={suggestions.colors}
      manufacturerSuggestions={suggestions.manufacturers}
      addonCatalog={addonCatalog}
      productUnits={productUnits}
      productDefaults={productDefaults}
      builderDraft={builderDraft}
      siteAddress={siteAddress}
      savedAreaNames={customerAreas.map((area) => area.name.trim()).filter(Boolean)}
      savedAreas={customerAreas.map((area) => ({
        name: area.name,
        length_in: area.length_in,
        width_in: area.width_in,
        sqft: area.sqft,
      }))}
    />
  );
}
