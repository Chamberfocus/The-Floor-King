-- Estimate line totals are quantity × rate, rounded to the cent.
-- Mirrors src/lib/estimate-totals.ts.
-- Fuel is its own line when business_settings.job_fuel_charge is set and
-- the flooring subtotal is above zero. Car allowance and commission are
-- internal costs and are not added to line prices, the subtotal, or the total.
-- Discount is computed on the flooring subtotal only, then fuel is added,
-- then tax. Do not edit 0178; this replaces the two functions in place.

create or replace function public.estimate_approval_line_total(
  p_line_type text,
  p_category text,
  p_unit text,
  p_quantity numeric,
  p_sqft numeric,
  p_length_in numeric,
  p_width_in numeric,
  p_measure_unit text,
  p_material_rate numeric,
  p_labor_rate numeric,
  p_installed_rate numeric,
  p_flat_amount numeric,
  p_waste_pct numeric
) returns numeric
language plpgsql
immutable
set search_path = public
as $$
declare
  v_qty numeric;
  v_billed numeric;
  v_rate numeric;
  v_labor_only boolean;
begin
  if coalesce(p_line_type, '') = 'flat' then
    return round(public.estimate_approval_num(p_flat_amount), 2);
  end if;
  if coalesce(p_line_type, '') not in ('mat_labor', 'installed') then
    return 0;
  end if;

  v_qty := public.estimate_approval_line_qty(
    p_unit, p_quantity, p_sqft, p_length_in, p_width_in, p_measure_unit
  );
  v_billed := v_qty * (1 + (public.estimate_approval_num(p_waste_pct) / 100.0));
  v_labor_only := lower(coalesce(p_category, '')) = 'labor';

  if p_line_type = 'installed' then
    v_rate := public.estimate_approval_num(p_installed_rate);
  else
    v_rate :=
      (case when v_labor_only then 0 else public.estimate_approval_num(p_material_rate) end)
      + public.estimate_approval_num(p_labor_rate);
  end if;

  return round(v_billed * v_rate, 2);
end;
$$;

create or replace function public.build_estimate_approval_payload_live(
  p_estimate_id uuid,
  p_option_id uuid
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_est public.estimates%rowtype;
  v_opt public.estimate_options%rowtype;
  v_lines jsonb := '[]'::jsonb;
  v_line record;
  v_line_total numeric;
  v_flooring numeric := 0;
  v_subtotal numeric := 0;
  v_discount numeric := 0;
  v_tax numeric := 0;
  v_total numeric := 0;
  v_fuel numeric := 0;
  v_tax_rate numeric;
  v_disc_kind text;
  v_disc_val numeric;
  v_line_obj jsonb;
begin
  if p_estimate_id is null or p_option_id is null then
    raise exception 'APPROVAL_PAYLOAD_ARGS: estimate_id and option_id required.'
      using errcode = 'P0001';
  end if;

  select * into v_est from public.estimates where id = p_estimate_id;
  if not found then
    raise exception 'APPROVAL_NOT_FOUND: estimate missing.' using errcode = 'P0001';
  end if;

  select * into v_opt
  from public.estimate_options
  where id = p_option_id and estimate_id = p_estimate_id;
  if not found then
    raise exception 'APPROVAL_BAD_OPTION: option not on estimate.' using errcode = 'P0001';
  end if;

  for v_line in
    select *
    from public.estimate_line_items
    where option_id = p_option_id
    order by position asc, id asc
  loop
    v_line_total := public.estimate_approval_line_total(
      v_line.line_type::text,
      v_line.category::text,
      v_line.unit,
      v_line.quantity,
      v_line.sqft,
      v_line.length_in,
      v_line.width_in,
      v_line.measure_unit,
      v_line.material_rate,
      v_line.labor_rate,
      v_line.installed_rate,
      v_line.flat_amount,
      v_line.waste_pct
    );
    v_flooring := v_flooring + v_line_total;

    v_line_obj := jsonb_build_object(
      'id', v_line.id,
      'position', v_line.position,
      'room', v_line.room,
      'description', v_line.description,
      'note', v_line.note,
      'line_type', v_line.line_type,
      'category', v_line.category,
      'sqft', v_line.sqft,
      'length_in', v_line.length_in,
      'width_in', v_line.width_in,
      'measure_unit', v_line.measure_unit,
      'material_rate', v_line.material_rate,
      'labor_rate', v_line.labor_rate,
      'installed_rate', v_line.installed_rate,
      'flat_amount', v_line.flat_amount,
      'waste_pct', v_line.waste_pct,
      'product_id', v_line.product_id,
      'manufacturer', v_line.manufacturer,
      'style', v_line.style,
      'color', v_line.color,
      'item_no', v_line.item_no,
      'quantity', v_line.quantity,
      'unit', v_line.unit,
      'measurements', coalesce(v_line.measurements, 'null'::jsonb),
      'line_total', v_line_total,
      'sqft_per_box', v_line.sqft_per_box,
      'roll_width_ft', v_line.roll_width_ft,
      'order_as_roll', v_line.order_as_roll,
      'from_stock', coalesce(v_line.from_stock, false),
      'is_fill', coalesce(v_line.is_fill, false)
    );
    v_lines := v_lines || jsonb_build_array(v_line_obj);
  end loop;

  v_flooring := round(v_flooring, 2);
  v_tax_rate := public.estimate_approval_num(v_est.tax_rate);
  v_disc_kind := case when v_est.discount_kind = 'percent' then 'percent' else 'amount' end;
  v_disc_val := public.estimate_approval_num(v_est.discount_value);

  if v_disc_val > 0 and v_flooring > 0 then
    if v_disc_kind = 'percent' then
      v_discount := least(round((v_flooring * v_disc_val) / 100.0, 2), v_flooring);
    else
      v_discount := least(round(v_disc_val, 2), v_flooring);
    end if;
  end if;

  if v_flooring > 0 then
    select round(coalesce(job_fuel_charge, 0), 2) into v_fuel
    from public.business_settings
    where id = 'default';
    if v_fuel is null or v_fuel < 0 then
      v_fuel := 0;
    end if;
  end if;

  if v_fuel > 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'id', 'fuel-charge',
      'position', 100000,
      'room', null,
      'description', 'Fuel charge',
      'note', null,
      'line_type', 'flat',
      'category', null,
      'sqft', null,
      'length_in', null,
      'width_in', null,
      'measure_unit', 'sqft',
      'material_rate', null,
      'labor_rate', null,
      'installed_rate', null,
      'flat_amount', v_fuel,
      'waste_pct', 0,
      'product_id', null,
      'manufacturer', null,
      'style', null,
      'color', null,
      'item_no', null,
      'quantity', 1,
      'unit', 'ea',
      'measurements', 'null'::jsonb,
      'line_total', v_fuel
    ));
  end if;

  v_subtotal := round(v_flooring + v_fuel, 2);
  v_tax := round((v_subtotal - v_discount) * (v_tax_rate / 100.0), 2);
  v_total := round((v_subtotal - v_discount) + v_tax, 2);

  return jsonb_build_object(
    'schema_version', 1,
    'estimate_id', v_est.id,
    'customer_id', v_est.customer_id,
    'title', v_est.title,
    'presentation', coalesce(v_est.presentation, 'detailed'),
    'show_project_details', coalesce(v_est.show_project_details, true),
    'job_description', v_est.job_description,
    'notes', v_est.notes,
    'accepted_option_id', v_opt.id,
    'option', jsonb_build_object(
      'id', v_opt.id,
      'name', v_opt.name,
      'notes', v_opt.notes,
      'lines', v_lines
    ),
    'tax_rate', v_tax_rate,
    'discount_kind', v_disc_kind,
    'discount_value', v_disc_val,
    'discount_amount', v_discount,
    'subtotal', v_subtotal,
    'tax_amount', v_tax,
    'total', v_total
  );
end;
$$;

comment on function public.estimate_approval_line_total(
  text, text, text, numeric, numeric, numeric, numeric, text,
  numeric, numeric, numeric, numeric, numeric
) is
  'Billed quantity times sell rate, rounded to the cent. Fuel, car allowance, and commission are not inside the line.';
