-- ============================================================================
-- SupplyFlow V2.2 — Global Waves Limited
-- Additive PostgreSQL / Supabase Migration (Non-Destructive)
-- Preserves all V2.1 tables, records, suppliers, profiles, permissions & RLS.
-- Run as a single transaction in Supabase SQL Editor after taking a backup.
-- ============================================================================

begin;

-- 1. Helper: safe check for importer / employee staff vs supplier
create or replace function public.sf22_is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.role in ('importer', 'employee')
  );
$$;

create or replace function public.sf22_my_supplier_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.supplier_id
  from public.profiles p
  where p.id = auth.uid()
  limit 1;
$$;

create or replace function public.sf22_has_perm(cap text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  prof record;
  override_val boolean;
  defaults text[];
begin
  select * into prof from public.profiles where id = auth.uid();
  if not found then
    return false;
  end if;

  if prof.role = 'importer' and coalesce(prof.team_role, 'admin') = 'admin' then
    return true;
  end if;

  if prof.permissions is not null and (prof.permissions ? cap) then
    override_val := (prof.permissions ->> cap)::boolean;
    if prof.role = 'supplier' and cap in ('team','suppliers','orders','approve','payment_write','receipt') then
      return false;
    end if;
    return coalesce(override_val, false);
  end if;

  defaults := case coalesce(prof.team_role, case when prof.role = 'supplier' then 'sales' else 'purchasing' end)
    when 'admin' then array['team','suppliers','orders','approve','production','confirm','shipping','customs','payment_view','payment_write','receipt','claims','chat','files']
    when 'purchasing' then array['suppliers','orders','approve','production','confirm','customs','payment_view','payment_write','receipt','claims','chat','files']
    when 'accounts' then array['shipping','customs','payment_view','payment_write','receipt','claims','chat','files']
    when 'sales' then array['quote','confirm','customs','payment_confirm','claims','chat','files']
    when 'logistics' then array['production','confirm','shipping','customs','claims','chat','files']
    else array[]::text[]
  end;

  return cap = any(defaults);
end;
$$;

-- 2. Master Product Catalogue (with separate Internal SKU and Supplier SKU)
create table if not exists public.sf22_products (
  id uuid primary key default gen_random_uuid(),
  internal_sku text not null unique,
  supplier_sku text not null default '',
  name text not null,
  description text default '',
  supplier_id uuid references public.suppliers(id) on delete set null,
  unit text not null default 'pcs',
  default_currency text not null default 'USD' check (default_currency in ('USD','NZD','CNY')),
  last_unit_price numeric(18,4) not null default 0 check (last_unit_price >= 0),
  last_price_source text default '',
  last_price_date timestamptz,
  units_per_carton integer not null default 1 check (units_per_carton > 0),
  carton_cbm numeric(14,4) not null default 0 check (carton_cbm >= 0),
  carton_gross_kg numeric(14,2) not null default 0 check (carton_gross_kg >= 0),
  carton_net_kg numeric(14,2) not null default 0 check (carton_net_kg >= 0),
  status text not null default 'Active' check (status in ('Active','Inactive')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sf22_products_internal_sku on public.sf22_products (lower(internal_sku));
create index if not exists idx_sf22_products_supplier_sku on public.sf22_products (lower(supplier_sku));
create index if not exists idx_sf22_products_supplier_id on public.sf22_products (supplier_id);

-- 3. Automatic Product Unit Price History
create table if not exists public.sf22_product_price_history (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.sf22_products(id) on delete set null,
  internal_sku text not null,
  supplier_sku text default '',
  supplier_id uuid references public.suppliers(id) on delete set null,
  currency text not null default 'USD' check (currency in ('USD','NZD','CNY')),
  unit_price numeric(18,4) not null check (unit_price >= 0),
  source_type text not null check (source_type in ('Catalogue','RFQ','PO')),
  source_record_id uuid references public.records(id) on delete set null,
  source_ref text not null default '',
  recorded_by uuid references auth.users(id),
  recorded_at timestamptz not null default now()
);

create index if not exists idx_sf22_price_hist_sku on public.sf22_product_price_history (lower(internal_sku), recorded_at desc);

-- 4. Structured RFQ Line Approvals (supports individual & bulk approval + multi-RFQ transfer)
create table if not exists public.sf22_rfq_lines (
  id uuid primary key default gen_random_uuid(),
  rfq_id uuid not null references public.records(id) on delete cascade,
  line_no integer not null check (line_no > 0),
  product_id uuid references public.sf22_products(id) on delete set null,
  internal_sku text not null,
  supplier_sku text not null default '',
  description text not null,
  quantity numeric(18,4) not null check (quantity > 0),
  unit text not null default 'pcs',
  target_unit_price numeric(18,4), -- private to importer staff (enforced via view/RPC)
  quoted_unit_price numeric(18,4),
  lead_time text default '',
  units_per_carton integer not null default 1 check (units_per_carton > 0),
  carton_cbm numeric(14,4) not null default 0,
  carton_gross_kg numeric(14,2) not null default 0,
  carton_net_kg numeric(14,2) not null default 0,
  approval_status text not null default 'Pending' check (approval_status in ('Pending','Approved','Rejected','Negotiate')),
  approved_qty numeric(18,4),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  negotiation_note text default '',
  consolidated_po_id uuid references public.records(id) on delete set null,
  product_image jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (rfq_id, line_no)
);

alter table public.sf22_rfq_lines add column if not exists product_image jsonb;

create index if not exists idx_sf22_rfq_lines_rfq on public.sf22_rfq_lines (rfq_id);
create index if not exists idx_sf22_rfq_lines_approval on public.sf22_rfq_lines (approval_status);

-- 5. Normalized Purchase Order Lines (100+ product lines per PO)
create table if not exists public.sf22_po_lines (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.records(id) on delete cascade,
  line_no integer not null check (line_no > 0),
  source_rfq_id uuid references public.records(id) on delete set null,
  source_rfq_line_id uuid references public.sf22_rfq_lines(id) on delete set null,
  product_id uuid references public.sf22_products(id) on delete set null,
  internal_sku text not null,
  supplier_sku text not null default '',
  name text not null,
  quantity numeric(18,4) not null check (quantity > 0),
  unit text not null default 'pcs',
  unit_price numeric(18,4) not null default 0 check (unit_price >= 0),
  line_total numeric(18,2) generated always as (round(quantity * unit_price, 2)) stored,
  units_per_carton integer not null default 1 check (units_per_carton > 0),
  cartons_override integer check (cartons_override is null or cartons_override >= 0),
  cartons integer generated always as (coalesce(cartons_override, ceil(quantity / units_per_carton)::integer)) stored,
  carton_cbm numeric(14,4) not null default 0 check (carton_cbm >= 0),
  carton_gross_kg numeric(14,2) not null default 0 check (carton_gross_kg >= 0),
  carton_net_kg numeric(14,2) not null default 0 check (carton_net_kg >= 0),
  supplier_confirmed boolean not null default false,
  supplier_confirmed_by uuid references auth.users(id),
  supplier_confirmed_at timestamptz,
  importer_confirmed boolean not null default false,
  importer_confirmed_by uuid references auth.users(id),
  importer_confirmed_at timestamptz,
  remarks text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (po_id, line_no)
);

create index if not exists idx_sf22_po_lines_po on public.sf22_po_lines (po_id, line_no);
create index if not exists idx_sf22_po_lines_sku on public.sf22_po_lines (lower(internal_sku));

-- 6. Partial Shipments, Container & Air Freight Allocation
create table if not exists public.sf22_shipment_allocations (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.records(id) on delete cascade,
  freight_mode text not null default 'Container' check (freight_mode in ('Container', 'Air Freight')),
  container_id uuid, -- references sf21_entries(id) where category='container' (null for Air Freight)
  po_id uuid not null references public.records(id) on delete cascade,
  po_line_id uuid not null references public.sf22_po_lines(id) on delete cascade,
  allocated_qty numeric(18,4) not null check (allocated_qty > 0),
  cartons integer not null default 0 check (cartons >= 0),
  cbm numeric(14,4) not null default 0 check (cbm >= 0),
  gross_kg numeric(14,2) not null default 0 check (gross_kg >= 0),
  net_kg numeric(14,2) not null default 0 check (net_kg >= 0),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.sf22_shipment_allocations alter column container_id drop not null;
alter table public.sf22_shipment_allocations add column if not exists freight_mode text not null default 'Container';

create index if not exists idx_sf22_alloc_shipment on public.sf22_shipment_allocations (shipment_id);
create index if not exists idx_sf22_alloc_po_line on public.sf22_shipment_allocations (po_line_id);

-- Prevent over-allocation across partial shipments
create or replace function public.sf22_check_allocation_qty()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  ordered_qty numeric(18,4);
  already_allocated numeric(18,4);
begin
  select quantity into ordered_qty from public.sf22_po_lines where id = new.po_line_id;
  if ordered_qty is null then
    raise exception 'PO line % not found', new.po_line_id;
  end if;

  select coalesce(sum(allocated_qty), 0)
  into already_allocated
  from public.sf22_shipment_allocations
  where po_line_id = new.po_line_id
    and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);

  if (already_allocated + new.allocated_qty) > ordered_qty then
    raise exception 'Allocation exceeds ordered quantity (% + % > %)', already_allocated, new.allocated_qty, ordered_qty;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sf22_check_allocation_qty on public.sf22_shipment_allocations;
create trigger trg_sf22_check_allocation_qty
  before insert or update on public.sf22_shipment_allocations
  for each row execute function public.sf22_check_allocation_qty();

-- 7. Generated Trade Documents Registry (Commercial Invoice & Packing List)
create table if not exists public.sf22_documents (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null check (doc_type in ('Commercial Invoice','Packing List','PO Export','Catalogue Export')),
  doc_number text not null,
  record_id uuid references public.records(id) on delete set null,
  supplier_id uuid references public.suppliers(id) on delete set null,
  currency text default 'USD',
  total_amount numeric(18,2) default 0,
  total_cartons integer default 0,
  total_cbm numeric(14,4) default 0,
  total_gross_kg numeric(14,2) default 0,
  meta jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

-- 8. Automatic Date, Time, User & Respective Country Location Activity History
create table if not exists public.sf22_user_locations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  country text not null default 'New Zealand',
  timezone text not null default 'Pacific/Auckland',
  updated_at timestamptz not null default now()
);

create table if not exists public.sf22_activity_log (
  id uuid primary key default gen_random_uuid(),
  happened_at timestamptz not null default now(),
  actor_id uuid references auth.users(id),
  actor_name text not null default 'System',
  actor_role text not null default '',
  actor_country text not null default '',
  actor_timezone text not null default '',
  actor_local_datetime text not null default '',
  entity_type text not null,
  entity_id uuid,
  entity_ref text not null default '',
  action text not null,
  summary text not null,
  metadata jsonb not null default '{}'::jsonb
);

alter table public.sf22_activity_log add column if not exists actor_country text not null default '';
alter table public.sf22_activity_log add column if not exists actor_timezone text not null default '';
alter table public.sf22_activity_log add column if not exists actor_local_datetime text not null default '';

create index if not exists idx_sf22_activity_time on public.sf22_activity_log (happened_at desc);
create index if not exists idx_sf22_activity_entity on public.sf22_activity_log (entity_type, entity_id);

-- ============================================================================
-- 9. Row-Level Security (Strict Supplier Isolation)
-- ============================================================================
alter table public.sf22_products enable row level security;
alter table public.sf22_product_price_history enable row level security;
alter table public.sf22_rfq_lines enable row level security;
alter table public.sf22_po_lines enable row level security;
alter table public.sf22_shipment_allocations enable row level security;
alter table public.sf22_documents enable row level security;
alter table public.sf22_user_locations enable row level security;
alter table public.sf22_activity_log enable row level security;

drop policy if exists sf22_user_locations_select on public.sf22_user_locations;
create policy sf22_user_locations_select on public.sf22_user_locations
  for select to authenticated
  using (user_id = auth.uid() or public.sf22_is_staff());

drop policy if exists sf22_user_locations_upsert on public.sf22_user_locations;
create policy sf22_user_locations_upsert on public.sf22_user_locations
  for all to authenticated
  using (user_id = auth.uid() or public.sf22_has_perm('team'))
  with check (user_id = auth.uid() or public.sf22_has_perm('team'));

-- sf22_products: staff sees all; supplier sees only their own company's products
drop policy if exists sf22_products_select on public.sf22_products;
create policy sf22_products_select on public.sf22_products
  for select to authenticated
  using (public.sf22_is_staff() or supplier_id = public.sf22_my_supplier_id());

drop policy if exists sf22_products_write on public.sf22_products;
create policy sf22_products_write on public.sf22_products
  for all to authenticated
  using (public.sf22_is_staff() and (public.sf22_has_perm('orders') or public.sf22_has_perm('suppliers')))
  with check (public.sf22_is_staff() and (public.sf22_has_perm('orders') or public.sf22_has_perm('suppliers')));

-- sf22_product_price_history
drop policy if exists sf22_price_hist_select on public.sf22_product_price_history;
create policy sf22_price_hist_select on public.sf22_product_price_history
  for select to authenticated
  using (public.sf22_is_staff() or supplier_id = public.sf22_my_supplier_id());

drop policy if exists sf22_price_hist_insert on public.sf22_product_price_history;
create policy sf22_price_hist_insert on public.sf22_product_price_history
  for insert to authenticated
  with check (public.sf22_is_staff());

-- sf22_rfq_lines: supplier only sees own RFQs (use RPC to strip target_unit_price for suppliers)
drop policy if exists sf22_rfq_lines_select on public.sf22_rfq_lines;
create policy sf22_rfq_lines_select on public.sf22_rfq_lines
  for select to authenticated
  using (
    public.sf22_is_staff()
    or exists (
      select 1 from public.records r
      where r.id = rfq_id and r.supplier_id = public.sf22_my_supplier_id()
    )
  );

drop policy if exists sf22_rfq_lines_staff_write on public.sf22_rfq_lines;
create policy sf22_rfq_lines_staff_write on public.sf22_rfq_lines
  for all to authenticated
  using (public.sf22_is_staff() and public.sf22_has_perm('orders'))
  with check (public.sf22_is_staff() and public.sf22_has_perm('orders'));

-- sf22_po_lines: staff full access per permissions; supplier read-only on own POs (mutations via RPC)
drop policy if exists sf22_po_lines_select on public.sf22_po_lines;
create policy sf22_po_lines_select on public.sf22_po_lines
  for select to authenticated
  using (
    public.sf22_is_staff()
    or exists (
      select 1 from public.records r
      where r.id = po_id and r.supplier_id = public.sf22_my_supplier_id()
    )
  );

drop policy if exists sf22_po_lines_staff_write on public.sf22_po_lines;
create policy sf22_po_lines_staff_write on public.sf22_po_lines
  for all to authenticated
  using (public.sf22_is_staff() and public.sf22_has_perm('orders'))
  with check (public.sf22_is_staff() and public.sf22_has_perm('orders'));

-- sf22_shipment_allocations
drop policy if exists sf22_alloc_select on public.sf22_shipment_allocations;
create policy sf22_alloc_select on public.sf22_shipment_allocations
  for select to authenticated
  using (
    public.sf22_is_staff()
    or exists (
      select 1 from public.records r
      where r.id = shipment_id and r.supplier_id = public.sf22_my_supplier_id()
    )
  );

drop policy if exists sf22_alloc_write on public.sf22_shipment_allocations;
create policy sf22_alloc_write on public.sf22_shipment_allocations
  for all to authenticated
  using (public.sf22_is_staff() and public.sf22_has_perm('shipping'))
  with check (public.sf22_is_staff() and public.sf22_has_perm('shipping'));

-- sf22_documents
drop policy if exists sf22_docs_select on public.sf22_documents;
create policy sf22_docs_select on public.sf22_documents
  for select to authenticated
  using (public.sf22_is_staff() or supplier_id = public.sf22_my_supplier_id());

drop policy if exists sf22_docs_insert on public.sf22_documents;
create policy sf22_docs_insert on public.sf22_documents
  for insert to authenticated
  with check (public.sf22_is_staff() or supplier_id = public.sf22_my_supplier_id());

-- sf22_activity_log
drop policy if exists sf22_activity_select on public.sf22_activity_log;
create policy sf22_activity_select on public.sf22_activity_log
  for select to authenticated
  using (
    public.sf22_is_staff()
    or actor_id = auth.uid()
    or exists (
      select 1 from public.records r
      where r.id = entity_id and r.supplier_id = public.sf22_my_supplier_id()
    )
  );

drop policy if exists sf22_activity_insert on public.sf22_activity_log;
create policy sf22_activity_insert on public.sf22_activity_log
  for insert to authenticated
  with check (actor_id = auth.uid());

-- ============================================================================
-- 10. Security-Definer RPCs for V2.2 Workflows
-- ============================================================================

create or replace function public.sf22_log_activity(
  p_entity_type text,
  p_entity_id uuid,
  p_entity_ref text,
  p_action text,
  p_summary text,
  p_metadata jsonb default '{}'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  prof record;
  loc record;
  v_sup_country text;
  v_country text;
  v_timezone text;
  v_local_dt text;
  v_meta jsonb := coalesce(p_metadata, '{}'::jsonb);
  new_id uuid;
begin
  select name, role, supplier_id, coalesce(team_role, role) as display_role into prof
  from public.profiles where id = auth.uid();

  select country, timezone into loc
  from public.sf22_user_locations where user_id = auth.uid();

  if prof.supplier_id is not null then
    select country into v_sup_country from public.suppliers where id = prof.supplier_id;
  end if;

  v_country := coalesce(
    nullif(trim(v_meta ->> 'actor_country'), ''),
    nullif(trim(loc.country), ''),
    nullif(trim(v_sup_country), ''),
    case when prof.role = 'supplier' then 'China (Yiwu)' else 'New Zealand' end
  );

  v_timezone := coalesce(
    nullif(trim(v_meta ->> 'actor_timezone'), ''),
    nullif(trim(loc.timezone), ''),
    case when prof.role = 'supplier' or lower(v_country) like '%china%' or lower(v_country) like '%yiwu%' then 'Asia/Shanghai' else 'Pacific/Auckland' end
  );

  v_local_dt := coalesce(
    nullif(trim(v_meta ->> 'actor_local_datetime'), ''),
    to_char(now() at time zone v_timezone, 'YYYY-MM-DD HH24:MI:SS')
  );

  insert into public.sf22_activity_log(
    actor_id, actor_name, actor_role, actor_country, actor_timezone, actor_local_datetime,
    entity_type, entity_id, entity_ref, action, summary, metadata
  )
  values (
    auth.uid(),
    coalesce(prof.name, 'Authenticated User'),
    coalesce(prof.display_role, ''),
    v_country,
    v_timezone,
    v_local_dt,
    p_entity_type,
    p_entity_id,
    coalesce(p_entity_ref,''),
    p_action,
    p_summary,
    v_meta
  )
  returning id into new_id;

  return new_id;
end;
$$;

create or replace function public.sf22_upsert_products_bulk(p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  affected integer := 0;
  v_prod_id uuid;
begin
  if not (public.sf22_is_staff() and (public.sf22_has_perm('orders') or public.sf22_has_perm('suppliers'))) then
    raise exception 'Permission denied: staff catalogue access required';
  end if;

  for item in select * from jsonb_array_elements(p_items) loop
    insert into public.sf22_products(
      internal_sku, supplier_sku, name, description, supplier_id, unit,
      default_currency, last_unit_price, last_price_source, last_price_date,
      units_per_carton, carton_cbm, carton_gross_kg, carton_net_kg, status, created_by
    )
    values (
      trim(item ->> 'internal_sku'),
      coalesce(trim(item ->> 'supplier_sku'), ''),
      trim(item ->> 'name'),
      coalesce(item ->> 'description', ''),
      nullif(item ->> 'supplier_id', '')::uuid,
      coalesce(nullif(trim(item ->> 'unit'), ''), 'pcs'),
      coalesce(nullif(trim(item ->> 'default_currency'), ''), 'USD'),
      coalesce((item ->> 'last_unit_price')::numeric, 0),
      coalesce(item ->> 'last_price_source', 'CSV Import'),
      now(),
      greatest(1, coalesce((item ->> 'units_per_carton')::integer, 1)),
      coalesce((item ->> 'carton_cbm')::numeric, 0),
      coalesce((item ->> 'carton_gross_kg')::numeric, 0),
      coalesce((item ->> 'carton_net_kg')::numeric, 0),
      coalesce(nullif(item ->> 'status', ''), 'Active'),
      auth.uid()
    )
    on conflict (internal_sku) do update set
      supplier_sku = excluded.supplier_sku,
      name = excluded.name,
      description = excluded.description,
      supplier_id = coalesce(excluded.supplier_id, sf22_products.supplier_id),
      unit = excluded.unit,
      default_currency = excluded.default_currency,
      last_unit_price = excluded.last_unit_price,
      last_price_source = excluded.last_price_source,
      last_price_date = now(),
      units_per_carton = excluded.units_per_carton,
      carton_cbm = excluded.carton_cbm,
      carton_gross_kg = excluded.carton_gross_kg,
      carton_net_kg = excluded.carton_net_kg,
      updated_at = now()
    returning id into v_prod_id;

    if coalesce((item ->> 'last_unit_price')::numeric, 0) > 0 then
      insert into public.sf22_product_price_history(product_id, internal_sku, supplier_sku, supplier_id, currency, unit_price, source_type, source_ref, recorded_by)
      values (
        v_prod_id,
        trim(item ->> 'internal_sku'),
        coalesce(trim(item ->> 'supplier_sku'), ''),
        nullif(item ->> 'supplier_id', '')::uuid,
        coalesce(nullif(trim(item ->> 'default_currency'), ''), 'USD'),
        (item ->> 'last_unit_price')::numeric,
        'Catalogue',
        coalesce(item ->> 'last_price_source', 'CSV Import'),
        auth.uid()
      );
    end if;

    affected := affected + 1;
  end loop;

  perform public.sf22_log_activity('Catalogue', null, 'MASTER_CATALOGUE', 'BULK_UPSERT', format('Imported or updated %s catalogue products.', affected));
  return affected;
end;
$$;

create or replace function public.sf22_approve_rfq_lines(
  p_rfq_id uuid,
  p_line_ids uuid[],
  p_decision text,
  p_negotiation_note text default ''
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  cnt integer := 0;
  rfq_ref text;
begin
  if not (public.sf22_is_staff() and public.sf22_has_perm('approve')) then
    raise exception 'Permission denied: RFQ approval capability required';
  end if;
  if p_decision not in ('Approved', 'Rejected', 'Negotiate', 'Pending') then
    raise exception 'Invalid approval decision: %', p_decision;
  end if;

  select reference into rfq_ref from public.records where id = p_rfq_id and kind = 'RFQ';
  if rfq_ref is null then
    raise exception 'RFQ not found';
  end if;

  update public.sf22_rfq_lines
  set approval_status = p_decision,
      approved_qty = case when p_decision = 'Approved' then coalesce(approved_qty, quantity) else null end,
      negotiation_note = case when p_decision = 'Negotiate' then coalesce(nullif(trim(p_negotiation_note),''), negotiation_note) else negotiation_note end,
      approved_by = auth.uid(),
      approved_at = now(),
      updated_at = now()
  where rfq_id = p_rfq_id
    and id = any(p_line_ids);

  get diagnostics cnt = row_count;
  perform public.sf22_log_activity('RFQ', p_rfq_id, rfq_ref, 'RFQ_LINES_' || upper(p_decision), format('%s %s RFQ line(s) on %s.', p_decision, cnt, rfq_ref));
  return cnt;
end;
$$;

create or replace function public.sf22_consolidate_rfqs_to_po(
  p_supplier_id uuid,
  p_po_reference text,
  p_po_title text,
  p_currency text,
  p_lines jsonb
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_po_id uuid;
  item jsonb;
  idx integer := 0;
  v_total numeric(18,2) := 0;
  v_qty numeric(18,4);
  v_price numeric(18,4);
begin
  if not (public.sf22_is_staff() and public.sf22_has_perm('orders') and public.sf22_has_perm('approve')) then
    raise exception 'Permission denied: orders and approve permissions required';
  end if;

  insert into public.records(kind, reference, title, supplier_id, status, currency, progress, amount, sf21_source)
  values ('PO', trim(p_po_reference), trim(p_po_title), p_supplier_id, 'Draft', p_currency, 0, 0, 'rfq-multi')
  returning id into v_po_id;

  for item in select * from jsonb_array_elements(p_lines) loop
    idx := idx + 1;
    v_qty := (item ->> 'quantity')::numeric;
    v_price := (item ->> 'unit_price')::numeric;
    v_total := v_total + round(v_qty * v_price, 2);

    insert into public.sf22_po_lines(
      po_id, line_no, source_rfq_id, source_rfq_line_id, product_id,
      internal_sku, supplier_sku, name, quantity, unit, unit_price,
      units_per_carton, carton_cbm, carton_gross_kg, carton_net_kg, remarks
    ) values (
      v_po_id,
      idx,
      nullif(item ->> 'source_rfq_id', '')::uuid,
      nullif(item ->> 'source_rfq_line_id', '')::uuid,
      nullif(item ->> 'product_id', '')::uuid,
      trim(item ->> 'internal_sku'),
      coalesce(trim(item ->> 'supplier_sku'), ''),
      trim(item ->> 'name'),
      v_qty,
      coalesce(nullif(trim(item ->> 'unit'), ''), 'pcs'),
      v_price,
      greatest(1, coalesce((item ->> 'units_per_carton')::integer, 1)),
      coalesce((item ->> 'carton_cbm')::numeric, 0),
      coalesce((item ->> 'carton_gross_kg')::numeric, 0),
      coalesce((item ->> 'carton_net_kg')::numeric, 0),
      coalesce(item ->> 'remarks', '')
    );

    if nullif(item ->> 'source_rfq_line_id', '') is not null then
      update public.sf22_rfq_lines
      set consolidated_po_id = v_po_id, updated_at = now()
      where id = (item ->> 'source_rfq_line_id')::uuid;
    end if;

    insert into public.sf22_product_price_history(product_id, internal_sku, supplier_sku, supplier_id, currency, unit_price, source_type, source_record_id, source_ref, recorded_by)
    values (
      nullif(item ->> 'product_id', '')::uuid,
      trim(item ->> 'internal_sku'),
      coalesce(trim(item ->> 'supplier_sku'), ''),
      p_supplier_id,
      p_currency,
      v_price,
      'PO',
      v_po_id,
      trim(p_po_reference),
      auth.uid()
    );
  end loop;

  update public.records set amount = v_total, updated_at = now() where id = v_po_id;
  perform public.sf22_log_activity('PO', v_po_id, trim(p_po_reference), 'MULTI_RFQ_CONSOLIDATED', format('Created %s with %s product lines totaling %s %s.', trim(p_po_reference), idx, p_currency, v_total));
  return v_po_id;
end;
$$;

create or replace function public.sf22_confirm_po_lines(
  p_po_id uuid,
  p_line_ids uuid[],
  p_party text,
  p_confirmed boolean
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  po_rec record;
  cnt integer := 0;
begin
  select * into po_rec from public.records where id = p_po_id and kind = 'PO';
  if not found then
    raise exception 'Purchase order not found';
  end if;

  if p_party = 'supplier' then
    if public.sf22_is_staff() or po_rec.supplier_id <> public.sf22_my_supplier_id() or not public.sf22_has_perm('confirm') then
      raise exception 'Permission denied: only assigned supplier with confirm permission can confirm supplier lines';
    end if;
    update public.sf22_po_lines
    set supplier_confirmed = p_confirmed,
        supplier_confirmed_by = case when p_confirmed then auth.uid() else null end,
        supplier_confirmed_at = case when p_confirmed then now() else null end,
        updated_at = now()
    where po_id = p_po_id and id = any(p_line_ids);
  elsif p_party = 'importer' then
    if not (public.sf22_is_staff() and (public.sf22_has_perm('orders') or public.sf22_has_perm('confirm'))) then
      raise exception 'Permission denied: importer staff confirmation required';
    end if;
    update public.sf22_po_lines
    set importer_confirmed = p_confirmed,
        importer_confirmed_by = case when p_confirmed then auth.uid() else null end,
        importer_confirmed_at = case when p_confirmed then now() else null end,
        updated_at = now()
    where po_id = p_po_id and id = any(p_line_ids);
  else
    raise exception 'Invalid confirmation party: %', p_party;
  end if;

  get diagnostics cnt = row_count;
  perform public.sf22_log_activity('PO', p_po_id, po_rec.reference, upper(p_party) || '_LINE_CONFIRM', format('%s %s %s line(s) on %s.', case when p_confirmed then 'Confirmed' else 'Unconfirmed' end, cnt, p_party, po_rec.reference));
  return cnt;
end;
$$;

-- ============================================================================
-- 11. Both-Party Container Confirmation & Auto Draft Excel B/L Metadata
-- ============================================================================
create table if not exists public.sf22_shipment_confirmations (
  shipment_id uuid primary key references public.records(id) on delete cascade,
  importer_confirmed boolean not null default false,
  importer_confirmed_by uuid references auth.users(id),
  importer_confirmed_by_name text default '',
  importer_confirmed_at timestamptz,
  supplier_confirmed boolean not null default false,
  supplier_confirmed_by uuid references auth.users(id),
  supplier_confirmed_by_name text default '',
  supplier_confirmed_at timestamptz,
  draft_bl_number text default '',
  draft_bl_generated_at timestamptz,
  consignee text default 'Global Waves Limited',
  notify_party text default 'Global Waves Limited — Import Logistics',
  updated_at timestamptz not null default now()
);

alter table public.sf22_shipment_confirmations enable row level security;

drop policy if exists sf22_shp_conf_select on public.sf22_shipment_confirmations;
create policy sf22_shp_conf_select on public.sf22_shipment_confirmations
  for select to authenticated
  using (
    public.sf22_is_staff()
    or exists (
      select 1 from public.records r
      where r.id = shipment_id and r.supplier_id = public.sf22_my_supplier_id()
    )
  );

create or replace function public.sf22_confirm_shipment_details(
  p_shipment_id uuid,
  p_party text,
  p_confirmed boolean
) returns public.sf22_shipment_confirmations
language plpgsql
security definer
set search_path = public
as $$
declare
  shp_rec record;
  prof record;
  res public.sf22_shipment_confirmations;
begin
  select * into shp_rec from public.records where id = p_shipment_id and kind = 'Shipment';
  if not found then
    raise exception 'Shipment not found';
  end if;
  select name into prof from public.profiles where id = auth.uid();

  insert into public.sf22_shipment_confirmations(shipment_id)
  values (p_shipment_id)
  on conflict (shipment_id) do nothing;

  if p_party = 'importer' then
    if not (public.sf22_is_staff() and (public.sf22_has_perm('shipping') or public.sf22_has_perm('confirm'))) then
      raise exception 'Permission denied: importer shipping or confirm capability required';
    end if;
    update public.sf22_shipment_confirmations
    set importer_confirmed = p_confirmed,
        importer_confirmed_by = case when p_confirmed then auth.uid() else null end,
        importer_confirmed_by_name = case when p_confirmed then coalesce(prof.name,'Importer') else '' end,
        importer_confirmed_at = case when p_confirmed then now() else null end,
        updated_at = now()
    where shipment_id = p_shipment_id
    returning * into res;
  elsif p_party = 'supplier' then
    if public.sf22_is_staff() or shp_rec.supplier_id <> public.sf22_my_supplier_id() then
      raise exception 'Permission denied: assigned supplier account required';
    end if;
    update public.sf22_shipment_confirmations
    set supplier_confirmed = p_confirmed,
        supplier_confirmed_by = case when p_confirmed then auth.uid() else null end,
        supplier_confirmed_by_name = case when p_confirmed then coalesce(prof.name,'Supplier') else '' end,
        supplier_confirmed_at = case when p_confirmed then now() else null end,
        updated_at = now()
    where shipment_id = p_shipment_id
    returning * into res;
  else
    raise exception 'Invalid party: %', p_party;
  end if;

  if res.importer_confirmed and res.supplier_confirmed and coalesce(res.draft_bl_number,'') = '' then
    update public.sf22_shipment_confirmations
    set draft_bl_number = 'DRAFT-BL-' || shp_rec.reference,
        draft_bl_generated_at = now(),
        updated_at = now()
    where shipment_id = p_shipment_id
    returning * into res;
  end if;

  perform public.sf22_log_activity('Shipment', p_shipment_id, shp_rec.reference, upper(p_party) || '_CONTAINER_CONFIRM', format('%s %s container details on %s.', case when p_confirmed then 'Confirmed' else 'Revoked' end, p_party, shp_rec.reference));
  return res;
end;
$$;

-- ============================================================================
-- 12. Custom Docs Tab Registry (Supplier & Staff Customs Document Uploads)
-- ============================================================================
create table if not exists public.sf22_custom_docs (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.records(id) on delete cascade,
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  doc_category text not null,
  doc_title text not null,
  filename text not null,
  storage_path text not null default '',
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0,
  review_status text not null default 'Uploaded' check (review_status in ('Uploaded','Under Review','Approved','Corrections Requested')),
  review_notes text default '',
  auto_generated boolean not null default false,
  uploaded_by uuid references auth.users(id),
  uploaded_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sf22_custom_docs_record on public.sf22_custom_docs (record_id, created_at desc);

alter table public.sf22_custom_docs enable row level security;

drop policy if exists sf22_custom_docs_select on public.sf22_custom_docs;
create policy sf22_custom_docs_select on public.sf22_custom_docs
  for select to authenticated
  using (public.sf22_is_staff() or supplier_id = public.sf22_my_supplier_id());

drop policy if exists sf22_custom_docs_insert on public.sf22_custom_docs;
create policy sf22_custom_docs_insert on public.sf22_custom_docs
  for insert to authenticated
  with check (
    (public.sf22_is_staff() and (public.sf22_has_perm('customs') or public.sf22_has_perm('shipping')))
    or (not public.sf22_is_staff() and supplier_id = public.sf22_my_supplier_id())
  );

drop policy if exists sf22_custom_docs_update on public.sf22_custom_docs;
create policy sf22_custom_docs_update on public.sf22_custom_docs
  for update to authenticated
  using (public.sf22_is_staff() and (public.sf22_has_perm('customs') or public.sf22_has_perm('shipping')));

-- ============================================================================
-- 13. Claim Tickets & Threaded Messages with Image / Video Attachments
-- ============================================================================
create table if not exists public.sf22_claim_messages (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.records(id) on delete cascade,
  author_id uuid references auth.users(id),
  author_name text not null default '',
  body text not null default '',
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_sf22_claim_messages_claim on public.sf22_claim_messages (claim_id, created_at);

alter table public.sf22_claim_messages enable row level security;

drop policy if exists sf22_claim_msgs_select on public.sf22_claim_messages;
create policy sf22_claim_msgs_select on public.sf22_claim_messages
  for select to authenticated
  using (
    public.sf22_is_staff()
    or exists (
      select 1 from public.records r
      where r.id = claim_id and r.supplier_id = public.sf22_my_supplier_id()
    )
  );

drop policy if exists sf22_claim_msgs_insert on public.sf22_claim_messages;
create policy sf22_claim_msgs_insert on public.sf22_claim_messages
  for insert to authenticated
  with check (
    public.sf22_has_perm('chat')
    and (
      public.sf22_is_staff()
      or exists (
        select 1 from public.records r
        where r.id = claim_id and r.supplier_id = public.sf22_my_supplier_id()
      )
    )
  );

create or replace function public.sf22_raise_claim_ticket(
  p_reference text,
  p_title text,
  p_supplier_id uuid,
  p_linked_record_id uuid,
  p_category text,
  p_priority text,
  p_currency text,
  p_amount numeric,
  p_details text,
  p_attachments jsonb default '[]'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claim_id uuid;
  prof record;
begin
  if not public.sf22_has_perm('claims') and not public.sf22_is_staff() then
    raise exception 'Permission denied: claims capability required';
  end if;
  if not public.sf22_is_staff() and p_supplier_id <> public.sf22_my_supplier_id() then
    raise exception 'Permission denied: cannot raise claim for another supplier';
  end if;

  select name into prof from public.profiles where id = auth.uid();

  insert into public.records(kind, reference, title, supplier_id, status, currency, progress, amount, sf21_purchase_order, details)
  values ('Claim', trim(p_reference), trim(p_title), p_supplier_id, 'Open', coalesce(nullif(p_currency,''),'USD'), 15, coalesce(p_amount, 0), p_linked_record_id, coalesce(p_details,''))
  returning id into v_claim_id;

  insert into public.sf22_claim_messages(claim_id, author_id, author_name, body, attachments)
  values (
    v_claim_id,
    auth.uid(),
    coalesce(prof.name, 'User'),
    format('[%s · %s Priority] %s', coalesce(p_category,'General'), coalesce(p_priority,'Medium'), coalesce(p_details,'')),
    coalesce(p_attachments, '[]'::jsonb)
  );

  perform public.sf22_log_activity('Claim', v_claim_id, trim(p_reference), 'CLAIM_TICKET_RAISED', format('Raised claim ticket %s (%s).', trim(p_reference), coalesce(p_category,'General')));
  return v_claim_id;
end;
$$;

-- ============================================================================
-- 14. Payment Recording & Confirmation Slip Images
-- ============================================================================
create table if not exists public.sf22_payment_installments (
  id uuid primary key default gen_random_uuid(),
  payment_record_id uuid not null references public.records(id) on delete cascade,
  po_id uuid references public.records(id) on delete set null,
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  payment_ref text not null,
  paid_on date not null,
  method text not null default 'TT Wire Transfer',
  currency text not null default 'USD',
  amount numeric(18,2) not null check (amount > 0),
  notes text default '',
  confirmation_images jsonb not null default '[]'::jsonb,
  recorded_by uuid references auth.users(id),
  recorded_by_name text not null default '',
  supplier_confirmed boolean not null default false,
  supplier_confirmed_by uuid references auth.users(id),
  supplier_confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_sf22_pay_inst_rec on public.sf22_payment_installments (payment_record_id, created_at desc);

alter table public.sf22_payment_installments enable row level security;

drop policy if exists sf22_pay_inst_select on public.sf22_payment_installments;
create policy sf22_pay_inst_select on public.sf22_payment_installments
  for select to authenticated
  using (public.sf22_is_staff() or supplier_id = public.sf22_my_supplier_id());

drop policy if exists sf22_pay_inst_insert on public.sf22_payment_installments;
create policy sf22_pay_inst_insert on public.sf22_payment_installments
  for insert to authenticated
  with check (public.sf22_is_staff() and public.sf22_has_perm('payment_write'));

create or replace function public.sf22_confirm_payment_receipt(p_installment_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  inst record;
begin
  select * into inst from public.sf22_payment_installments where id = p_installment_id;
  if not found then
    raise exception 'Payment installment not found';
  end if;
  if public.sf22_is_staff() or inst.supplier_id <> public.sf22_my_supplier_id() or not public.sf22_has_perm('payment_confirm') then
    raise exception 'Permission denied: assigned supplier payment_confirm permission required';
  end if;
  update public.sf22_payment_installments
  set supplier_confirmed = true,
      supplier_confirmed_by = auth.uid(),
      supplier_confirmed_at = now()
  where id = p_installment_id;
  perform public.sf22_log_activity('Payment', inst.payment_record_id, inst.payment_ref, 'PAYMENT_RECEIPT_CONFIRMED', format('Supplier confirmed receipt of %s %s.', inst.currency, inst.amount));
end;
$$;

-- ============================================================================
-- 15. User Seat Limits (Max 5 Importer Users & Max 5 Exporter/Supplier Users)
--     & Importer Administration Login Email Approval Authority
-- ============================================================================
create table if not exists public.sf22_account_approvals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null,
  requested_side text not null check (requested_side in ('importer', 'supplier')),
  requested_team_role text not null,
  requested_supplier_id uuid references public.suppliers(id) on delete set null,
  country text not null default 'New Zealand',
  timezone text not null default 'Pacific/Auckland',
  approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
  review_note text not null default '',
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.sf22_account_approvals add column if not exists country text not null default 'New Zealand';
alter table public.sf22_account_approvals add column if not exists timezone text not null default 'Pacific/Auckland';

alter table public.sf22_account_approvals enable row level security;

drop policy if exists sf22_account_approvals_select on public.sf22_account_approvals;
create policy sf22_account_approvals_select on public.sf22_account_approvals
  for select to authenticated
  using (
    user_id = auth.uid()
    or (public.sf22_is_staff() and (
      exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'importer')
      or public.sf22_has_perm('team')
    ))
  );

drop policy if exists sf22_account_approvals_insert_self on public.sf22_account_approvals;
create policy sf22_account_approvals_insert_self on public.sf22_account_approvals
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists sf22_account_approvals_admin_manage on public.sf22_account_approvals;
create policy sf22_account_approvals_admin_manage on public.sf22_account_approvals
  for update to authenticated
  using (
    public.sf22_is_staff() and (
      exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'importer')
      or public.sf22_has_perm('team')
    )
  )
  with check (
    public.sf22_is_staff() and (
      exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'importer')
      or public.sf22_has_perm('team')
    )
  );

create or replace function public.sf22_user_seat_counts()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'importer_count', (select count(*) from public.profiles where role in ('importer', 'employee')),
    'importer_max', 5,
    'supplier_count', (select count(*) from public.profiles where role = 'supplier'),
    'supplier_max', 5
  );
$$;

create or replace function public.sf22_enforce_user_seat_limits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cnt integer;
begin
  if new.role in ('importer', 'employee') then
    if tg_op = 'UPDATE' and old.role in ('importer', 'employee') then
      return new;
    end if;
    select count(*) into v_cnt
    from public.profiles
    where role in ('importer', 'employee')
      and id <> new.id;
    if v_cnt >= 5 then
      raise exception 'Maximum 5 importer side users allowed (5/5 limit reached).';
    end if;
  elsif new.role = 'supplier' then
    if tg_op = 'UPDATE' and old.role = 'supplier' then
      return new;
    end if;
    select count(*) into v_cnt
    from public.profiles
    where role = 'supplier'
      and id <> new.id;
    if v_cnt >= 5 then
      raise exception 'Maximum 5 exporter / supplier side users allowed (5/5 limit reached).';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sf22_user_seat_limits on public.profiles;
create trigger trg_sf22_user_seat_limits
  before insert or update of role on public.profiles
  for each row execute function public.sf22_enforce_user_seat_limits();

create or replace function public.sf22_register_user_by_email(
  p_name text,
  p_side text,
  p_team_role text default null,
  p_supplier_id uuid default null,
  p_country text default null,
  p_timezone text default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_side text := case when p_side = 'supplier' then 'supplier' else 'importer' end;
  v_team text;
  v_country text;
  v_timezone text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;
  select coalesce(email, '') into v_email from auth.users where id = v_uid;
  v_team := case
    when v_side = 'supplier' then coalesce(nullif(p_team_role, ''), 'sales')
    else coalesce(nullif(p_team_role, ''), 'purchasing')
  end;
  v_country := coalesce(nullif(trim(p_country), ''), case when v_side = 'supplier' then 'China (Yiwu)' else 'New Zealand' end);
  v_timezone := coalesce(nullif(trim(p_timezone), ''), case when v_side = 'supplier' then 'Asia/Shanghai' else 'Pacific/Auckland' end);

  -- Login email approval authority remains strictly with Importer Administration
  insert into public.sf22_account_approvals(
    user_id, email, full_name, requested_side, requested_team_role, requested_supplier_id, country, timezone, approval_status
  )
  values (
    v_uid,
    v_email,
    coalesce(nullif(trim(p_name), ''), v_email),
    v_side,
    v_team,
    case when v_side = 'supplier' then p_supplier_id else null end,
    v_country,
    v_timezone,
    'pending'
  )
  on conflict (user_id) do update set
    full_name = excluded.full_name,
    requested_side = excluded.requested_side,
    requested_team_role = excluded.requested_team_role,
    requested_supplier_id = excluded.requested_supplier_id,
    country = excluded.country,
    timezone = excluded.timezone,
    approval_status = case when sf22_account_approvals.approval_status = 'approved' then 'approved' else 'pending' end;

  insert into public.sf22_user_locations(user_id, country, timezone, updated_at)
  values (v_uid, v_country, v_timezone, now())
  on conflict (user_id) do update set
    country = excluded.country,
    timezone = excluded.timezone,
    updated_at = now();

  perform public.sf22_log_activity(
    'Team',
    v_uid,
    coalesce(nullif(v_email, ''), p_name, 'User'),
    'LOGIN_EMAIL_APPROVAL_REQUESTED',
    format('Login email %s submitted for Importer Administration approval (%s side, %s).', v_email, v_side, v_country),
    jsonb_build_object('actor_country', v_country, 'actor_timezone', v_timezone)
  );
  return v_uid;
end;
$$;

create or replace function public.sf22_review_account_approval(
  p_user_id uuid,
  p_decision text,
  p_team_role text default null,
  p_supplier_id uuid default null,
  p_note text default '',
  p_country text default null,
  p_timezone text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.sf22_account_approvals%rowtype;
  v_is_importer_admin boolean;
  v_role text;
  v_team text;
  v_country text;
  v_timezone text;
begin
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('importer', 'employee')
      and (role = 'importer' or public.sf22_has_perm('team'))
  ) into v_is_importer_admin;

  if not v_is_importer_admin then
    raise exception 'Only Importer Administration can approve or decline login emails.';
  end if;

  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected.';
  end if;

  select * into v_req from public.sf22_account_approvals where user_id = p_user_id;
  if not found then
    raise exception 'Login approval request not found.';
  end if;

  if p_decision = 'approved' then
    if v_req.requested_side = 'supplier' then
      v_role := 'supplier';
      v_team := coalesce(nullif(p_team_role, ''), v_req.requested_team_role, 'sales');
    else
      v_team := coalesce(nullif(p_team_role, ''), v_req.requested_team_role, 'purchasing');
      v_role := case when v_team = 'admin' then 'importer' else 'employee' end;
    end if;

    v_country := coalesce(nullif(trim(p_country), ''), nullif(trim(v_req.country), ''), case when v_role = 'supplier' then 'China (Yiwu)' else 'New Zealand' end);
    v_timezone := coalesce(nullif(trim(p_timezone), ''), nullif(trim(v_req.timezone), ''), case when v_role = 'supplier' then 'Asia/Shanghai' else 'Pacific/Auckland' end);

    insert into public.profiles(id, role, name, team_role, supplier_id, permissions)
    values (
      v_req.user_id,
      v_role,
      v_req.full_name,
      v_team,
      case when v_role = 'supplier' then coalesce(p_supplier_id, v_req.requested_supplier_id) else null end,
      '{}'::jsonb
    )
    on conflict (id) do update set
      role = excluded.role,
      name = excluded.name,
      team_role = excluded.team_role,
      supplier_id = excluded.supplier_id,
      updated_at = now();

    insert into public.sf22_user_locations(user_id, country, timezone, updated_at)
    values (v_req.user_id, v_country, v_timezone, now())
    on conflict (user_id) do update set
      country = excluded.country,
      timezone = excluded.timezone,
      updated_at = now();
  end if;

  update public.sf22_account_approvals
  set approval_status = p_decision,
      review_note = coalesce(p_note, ''),
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where user_id = p_user_id;

  perform public.sf22_log_activity(
    'Team',
    p_user_id,
    v_req.email,
    case when p_decision = 'approved' then 'LOGIN_EMAIL_APPROVED' else 'LOGIN_EMAIL_DECLINED' end,
    format('Importer Administration %s login email %s.', p_decision, v_req.email)
  );
end;
$$;

-- ============================================================================
-- 16. Sea Container (MarineTraffic AIS) & Air Freight Tracking + Consolidation
-- ============================================================================
create table if not exists public.sf22_shipment_tracking (
  shipment_id uuid primary key references public.records(id) on delete cascade,
  freight_mode text not null default 'Container' check (freight_mode in ('Container', 'Air Freight')),
  carrier_name text not null default '',
  tracking_number text not null default '',
  flight_number text not null default '',
  vessel_name text not null default '',
  vessel_imo text not null default '',
  vessel_mmsi text not null default '',
  eta date,
  pol text not null default '',
  pod text not null default '',
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

alter table public.sf22_shipment_tracking enable row level security;

drop policy if exists sf22_shp_track_select on public.sf22_shipment_tracking;
create policy sf22_shp_track_select on public.sf22_shipment_tracking
  for select to authenticated
  using (
    public.sf22_is_staff()
    or exists (
      select 1 from public.records r
      where r.id = shipment_id and r.supplier_id = public.sf22_my_supplier_id()
    )
  );

drop policy if exists sf22_shp_track_write on public.sf22_shipment_tracking;
create policy sf22_shp_track_write on public.sf22_shipment_tracking
  for all to authenticated
  using (public.sf22_is_staff() and (public.sf22_has_perm('shipping') or public.sf22_has_perm('orders')))
  with check (public.sf22_is_staff() and (public.sf22_has_perm('shipping') or public.sf22_has_perm('orders')));

create or replace function public.sf22_consolidate_po_items_to_freight(
  p_freight_mode text,
  p_supplier_id uuid,
  p_existing_shipment_id uuid default null,
  p_existing_container_id uuid default null,
  p_new_reference text default '',
  p_new_title text default '',
  p_eta date default null,
  p_pol text default '',
  p_pod text default '',
  p_vessel_name text default '',
  p_container_no text default '',
  p_container_size text default '40HQ',
  p_carrier_name text default '',
  p_tracking_number text default '',
  p_flight_number text default '',
  p_items jsonb default '[]'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_shipment_id uuid := p_existing_shipment_id;
  v_container_id uuid := p_existing_container_id;
  v_ref text;
  item jsonb;
  v_line record;
  v_qty numeric(18,4);
  v_cartons integer;
  v_cbm numeric(14,4);
  v_gross numeric(14,2);
  v_net numeric(14,2);
  v_total_units numeric(18,4) := 0;
  v_total_cartons integer := 0;
  v_total_cbm numeric(14,4) := 0;
  v_total_gross numeric(14,2) := 0;
begin
  if not (public.sf22_is_staff() and (public.sf22_has_perm('shipping') or public.sf22_has_perm('orders'))) then
    raise exception 'Permission denied: shipping or orders permission required';
  end if;
  if p_freight_mode not in ('Container', 'Air Freight') then
    raise exception 'Invalid freight mode: %', p_freight_mode;
  end if;
  if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Select at least one PO line to consolidate.';
  end if;

  if v_shipment_id is null then
    v_ref := trim(coalesce(p_new_reference, ''));
    if v_ref = '' then
      raise exception 'Shipment reference is required.';
    end if;
    insert into public.records(kind, reference, title, supplier_id, status, currency, progress, amount, eta, sf21_source)
    values (
      'Shipment',
      v_ref,
      coalesce(nullif(trim(p_new_title), ''), v_ref || ' (' || p_freight_mode || ')'),
      p_supplier_id,
      'Booked',
      'USD',
      25,
      0,
      p_eta,
      case when p_freight_mode = 'Air Freight' then 'air-freight' else 'container-freight' end
    )
    returning id into v_shipment_id;

    if p_freight_mode = 'Container' and trim(coalesce(p_container_no, '')) <> '' then
      insert into public.sf21_entries(record_id, category, entry_key, data, created_by)
      values (
        v_shipment_id,
        'container',
        upper(trim(p_container_no)),
        jsonb_build_object('size', coalesce(nullif(trim(p_container_size), ''), '40HQ')),
        auth.uid()
      )
      returning id into v_container_id;
    end if;

    insert into public.sf22_shipment_tracking(
      shipment_id, freight_mode, carrier_name, tracking_number, flight_number,
      vessel_name, eta, pol, pod, updated_by
    ) values (
      v_shipment_id,
      p_freight_mode,
      coalesce(trim(p_carrier_name), ''),
      coalesce(trim(p_tracking_number), ''),
      coalesce(trim(p_flight_number), ''),
      coalesce(trim(p_vessel_name), ''),
      p_eta,
      coalesce(trim(p_pol), ''),
      coalesce(trim(p_pod), ''),
      auth.uid()
    )
    on conflict (shipment_id) do update set
      freight_mode = excluded.freight_mode,
      carrier_name = case when excluded.carrier_name <> '' then excluded.carrier_name else sf22_shipment_tracking.carrier_name end,
      tracking_number = case when excluded.tracking_number <> '' then excluded.tracking_number else sf22_shipment_tracking.tracking_number end,
      flight_number = case when excluded.flight_number <> '' then excluded.flight_number else sf22_shipment_tracking.flight_number end,
      vessel_name = case when excluded.vessel_name <> '' then excluded.vessel_name else sf22_shipment_tracking.vessel_name end,
      eta = coalesce(excluded.eta, sf22_shipment_tracking.eta),
      pol = case when excluded.pol <> '' then excluded.pol else sf22_shipment_tracking.pol end,
      pod = case when excluded.pod <> '' then excluded.pod else sf22_shipment_tracking.pod end,
      updated_by = auth.uid(),
      updated_at = now();
  else
    select reference into v_ref from public.records where id = v_shipment_id and kind = 'Shipment';
    if v_ref is null then
      raise exception 'Target shipment not found';
    end if;
    if p_freight_mode = 'Air Freight' then
      v_container_id := null;
    end if;
  end if;

  for item in select * from jsonb_array_elements(p_items) loop
    select * into v_line from public.sf22_po_lines where id = (item ->> 'po_line_id')::uuid;
    if not found then
      raise exception 'PO line not found';
    end if;
    v_qty := (item ->> 'quantity')::numeric;
    v_cartons := ceil(v_qty / greatest(1, v_line.units_per_carton))::integer;
    v_cbm := round((v_cartons * v_line.carton_cbm)::numeric, 4);
    v_gross := round((v_cartons * v_line.carton_gross_kg)::numeric, 2);
    v_net := round((v_cartons * v_line.carton_net_kg)::numeric, 2);

    v_total_units := v_total_units + v_qty;
    v_total_cartons := v_total_cartons + v_cartons;
    v_total_cbm := v_total_cbm + v_cbm;
    v_total_gross := v_total_gross + v_gross;

    insert into public.sf22_shipment_allocations(
      shipment_id, freight_mode, container_id, po_id, po_line_id,
      allocated_qty, cartons, cbm, gross_kg, net_kg, created_by
    ) values (
      v_shipment_id, p_freight_mode, case when p_freight_mode = 'Air Freight' then null else v_container_id end,
      v_line.po_id, v_line.id, v_qty, v_cartons, v_cbm, v_gross, v_net, auth.uid()
    );
  end loop;

  perform public.sf22_log_activity(
    'Shipment',
    v_shipment_id,
    v_ref,
    case when p_freight_mode = 'Air Freight' then 'PO_CONSOLIDATED_TO_AIR_FREIGHT' else 'PO_CONSOLIDATED_TO_CONTAINER' end,
    format('Consolidated PO items into %s %s (%s units, %s cartons, %s kg, %s CBM).', p_freight_mode, v_ref, v_total_units, v_total_cartons, v_total_gross, v_total_cbm)
  );

  return v_shipment_id;
end;
$$;

commit;

