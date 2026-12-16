-- One-time repair: customers whose Salesperson reads "Unassigned" although a
-- salesperson is already working them.
--
-- Until this release, booking an estimate visit with a rep, Quick Estimate,
-- and assigning the file to the owner (admin) did not set customers.assigned_to.
-- The app now sets it on all of those paths (src/lib/data/customer-salesperson.ts,
-- assignmentSetsSalesperson in src/lib/lead-intake.ts). This fills the gap for
-- files created before that.
--
-- Only fills an EMPTY salesperson, only with a selling role (admin, salesman,
-- sales_manager), and only from evidence on the file:
--   1. the rep on the most recent non-cancelled estimate visit, else
--   2. whoever created the most recent estimate.
-- Files with neither (e.g. a website lead nobody has picked up) stay
-- Unassigned on purpose. Lead acceptance is not touched. Safe to re-run.

with visit_rep as (
  select distinct on (a.customer_id)
    a.customer_id,
    a.salesperson_id as rep_id
  from public.appointments a
  join public.profiles p on p.id = a.salesperson_id
  where a.kind = 'estimate'
    and a.status <> 'cancelled'
    and a.customer_id is not null
    and p.role in ('admin', 'salesman', 'sales_manager')
  order by a.customer_id, a.starts_at desc
),
estimate_rep as (
  select distinct on (e.customer_id)
    e.customer_id,
    e.created_by as rep_id
  from public.estimates e
  join public.profiles p on p.id = e.created_by
  where e.customer_id is not null
    and p.role in ('admin', 'salesman', 'sales_manager')
  order by e.customer_id, e.created_at desc
),
pick as (
  select c.id as customer_id,
         coalesce(v.rep_id, er.rep_id) as rep_id
  from public.customers c
  left join visit_rep v on v.customer_id = c.id
  left join estimate_rep er on er.customer_id = c.id
  where c.assigned_to is null
)
update public.customers c
set assigned_to = pick.rep_id
from pick
where c.id = pick.customer_id
  and pick.rep_id is not null
  and c.assigned_to is null;
