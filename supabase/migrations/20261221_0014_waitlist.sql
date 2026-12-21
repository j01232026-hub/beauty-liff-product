-- M7 第四步：候補名單（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行

begin;

create extension if not exists pgcrypto;

-- 1. 店家設定：候補認領期限（小時）
alter table public.shops
  add column if not exists waitlist_claim_hours int not null default 2;

-- 2. 候補名單表
create table if not exists public.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  customer_id uuid not null references public.customers (id) on delete restrict,
  service_id uuid not null references public.services (id) on delete restrict,
  staff_id uuid references public.staff_members (id) on delete restrict,
  date date not null,
  earliest_start time not null,
  latest_start time not null,
  status text not null default 'waiting' check (
    status in ('waiting', 'offered', 'claimed', 'declined', 'expired', 'cancelled')
  ),
  offered_start timestamptz,
  offered_ends_at timestamptz,
  offered_staff_id uuid references public.staff_members (id) on delete restrict,
  claim_deadline timestamptz,
  claim_token text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_waitlist_entries_shop_date_status
  on public.waitlist_entries (shop_id, date, status);
create index if not exists idx_waitlist_entries_customer
  on public.waitlist_entries (customer_id, status);
create unique index if not exists uq_waitlist_entries_claim_token
  on public.waitlist_entries (claim_token)
  where claim_token is not null;

alter table public.waitlist_entries enable row level security;

grant usage on schema public to service_role;
grant all privileges on table public.waitlist_entries to service_role;
grant usage, select on all sequences in schema public to service_role;

-- 3. notifications 新增 waitlist_offer 與防重複關聯
alter table public.notifications
  add column if not exists waitlist_entry_id uuid references public.waitlist_entries (id) on delete set null;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (
  kind in (
    'booking_confirmation',
    'reminder_day_before',
    'reminder_2h',
    'booking_cancelled',
    'booking_rescheduled',
    'aftercare',
    'checkout_summary',
    'wallet_change',
    'return_reminder',
    'entitlement_expiry',
    'deposit_confirmed',
    'deposit_rejected',
    'deposit_expired',
    'waitlist_offer'
  )
);

create unique index if not exists uq_notifications_waitlist_kind
  on public.notifications (waitlist_entry_id, kind)
  where waitlist_entry_id is not null;

commit;

-- 4. 示範種子：3 筆候補（offered 1 筆、waiting 2 筆）
do $$
declare
  v_shop_id uuid;
  v_staff_id uuid;
  v_service_1 uuid;
  v_service_2 uuid;
  v_c1 uuid;
  v_c2 uuid;
  v_c3 uuid;
  v_offered_start timestamptz;
  v_offered_end timestamptz;
begin
  select id into v_shop_id
  from public.shops
  where is_active = true
  order by created_at asc
  limit 1;
  if v_shop_id is null then
    raise notice '找不到店家，略過候補示範資料。';
    return;
  end if;

  select id into v_staff_id
  from public.staff_members
  where shop_id = v_shop_id and is_active = true
  order by (display_name = '店主') desc, created_at asc
  limit 1;

  select id into v_service_1
  from public.services
  where shop_id = v_shop_id and is_active = true
  order by created_at asc
  limit 1;
  select id into v_service_2
  from public.services
  where shop_id = v_shop_id and is_active = true and id <> coalesce(v_service_1, '00000000-0000-0000-0000-000000000000'::uuid)
  order by created_at asc
  limit 1;
  v_service_2 := coalesce(v_service_2, v_service_1);

  if v_service_1 is null or v_staff_id is null then
    raise notice '找不到服務或美容師，略過候補示範資料。';
    return;
  end if;

  -- 先清除舊的示範候補資料，讓 migration 可重複執行
  delete from public.notifications n
  using public.waitlist_entries w, public.customers c
  where n.waitlist_entry_id = w.id
    and w.customer_id = c.id
    and c.phone in ('0900000021', '0900000022', '0900000023');
  delete from public.notifications n
  using public.customers c
  where n.customer_id = c.id
    and c.phone in ('0900000021', '0900000022', '0900000023');
  delete from public.waitlist_entries w
  using public.customers c
  where w.customer_id = c.id
    and c.phone in ('0900000021', '0900000022', '0900000023');
  delete from public.return_contacts rc
  using public.customers c
  where rc.customer_id = c.id
    and c.phone in ('0900000021', '0900000022', '0900000023');
  delete from public.entitlements e
  using public.customers c
  where e.customer_id = c.id
    and c.phone in ('0900000021', '0900000022', '0900000023');
  delete from public.wallet_ledger wl
  using public.customers c
  where wl.customer_id = c.id
    and c.phone in ('0900000021', '0900000022', '0900000023');
  delete from public.appointments a
  using public.customers c
  where a.customer_id = c.id
    and c.phone in ('0900000021', '0900000022', '0900000023');
  delete from public.customers
  where shop_id = v_shop_id
    and phone in ('0900000021', '0900000022', '0900000023');

  insert into public.customers (shop_id, name, phone, email)
  values (v_shop_id, '示範・阿婷', '0900000021', 'demo-waitlist-1@example.com')
  returning id into v_c1;
  insert into public.customers (shop_id, name, phone, email)
  values (v_shop_id, '示範・小君', '0900000022', 'demo-waitlist-2@example.com')
  returning id into v_c2;
  insert into public.customers (shop_id, name, phone, email)
  values (v_shop_id, '示範・美玲', '0900000023', 'demo-waitlist-3@example.com')
  returning id into v_c3;

  v_offered_start := ((current_date + 1) + time '14:00') at time zone 'Asia/Taipei';
  v_offered_end := v_offered_start + interval '90 minutes';

  insert into public.waitlist_entries (
    shop_id, customer_id, service_id, staff_id, date,
    earliest_start, latest_start, status,
    offered_start, offered_ends_at, offered_staff_id, claim_deadline, claim_token,
    created_at
  ) values
    (
      v_shop_id, v_c1, v_service_1, null, current_date + 1,
      time '13:00', time '17:00', 'offered',
      v_offered_start, v_offered_end, v_staff_id,
      now() + interval '2 hours', 'demo-waitlist-token-offered-0001',
      now() - interval '2 hours'
    ),
    (
      v_shop_id, v_c2, v_service_1, null, current_date + 1,
      time '10:00', time '12:00', 'waiting',
      null, null, null, null, null,
      now() - interval '1 hour'
    ),
    (
      v_shop_id, v_c3, v_service_2, null, current_date + 2,
      time '14:00', time '18:00', 'waiting',
      null, null, null, null, null,
      now() - interval '30 minutes'
    );
end $$;

-- 刪除示範候補資料（必要時手動執行以下 SQL）：
-- delete from public.notifications n using public.waitlist_entries w, public.customers c where n.waitlist_entry_id = w.id and w.customer_id = c.id and c.phone in ('0900000021','0900000022','0900000023');
-- delete from public.notifications n using public.customers c where n.customer_id = c.id and c.phone in ('0900000021','0900000022','0900000023');
-- delete from public.waitlist_entries w using public.customers c where w.customer_id = c.id and c.phone in ('0900000021','0900000022','0900000023');
-- delete from public.customers where phone in ('0900000021','0900000022','0900000023');
