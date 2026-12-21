-- M7 第二步：回客清單、權益到期提醒欄位與示範資料（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行

begin;

create extension if not exists pgcrypto;

-- 1. 店家設定：久未回店天數與權益到期自動提醒開關
alter table public.shops
  add column if not exists return_visit_days int not null default 60;
alter table public.shops
  add column if not exists notification_entitlement_expiry boolean not null default true;

-- 2. 客人新增生日欄位
alter table public.customers
  add column if not exists birthday date;

-- 3. 回客聯絡紀錄表
create table if not exists public.return_contacts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  customer_id uuid not null references public.customers (id) on delete restrict,
  reason text not null,
  action text not null check (action in ('email', 'copy_line', 'skip')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_return_contacts_shop_id
  on public.return_contacts (shop_id);
create index if not exists idx_return_contacts_shop_customer_created
  on public.return_contacts (shop_id, customer_id, created_at);

alter table public.return_contacts enable row level security;

grant usage on schema public to service_role;
grant all privileges on table public.return_contacts to service_role;
grant usage, select on all sequences in schema public to service_role;

-- 4. notifications 擴充：權益到期通知關聯與通知類型
alter table public.notifications
  add column if not exists entitlement_id uuid references public.entitlements (id) on delete set null;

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
    'entitlement_expiry'
  )
);

-- 同一權益的到期提醒只寄一次
create unique index if not exists uq_notifications_entitlement_kind
  on public.notifications (entitlement_id, kind)
  where entitlement_id is not null;

create index if not exists idx_notifications_entitlement_id
  on public.notifications (entitlement_id);

commit;

-- 5. 示範種子（可重複執行；客人姓名皆以「示範・」開頭）
do $$
declare
  v_shop_id uuid;
  v_staff_id uuid;
  v_c1 uuid;
  v_c2 uuid;
  v_c3 uuid;
  v_c4 uuid;
  v_birthday date;
begin
  select id into v_shop_id
  from public.shops
  where is_active = true
  order by created_at asc
  limit 1;
  if v_shop_id is null then
    raise notice '找不到店家，略過回客清單示範資料。';
    return;
  end if;

  select id into v_staff_id
  from public.staff_members
  where shop_id = v_shop_id and is_active = true
  order by (display_name = '店主') desc, created_at asc
  limit 1;

  -- 先清除舊的示範資料，讓 migration 可重複執行
  delete from public.return_contacts rc
  using public.customers c
  where rc.customer_id = c.id and c.name like '示範・%';
  delete from public.notifications n
  using public.customers c
  where n.customer_id = c.id and c.name like '示範・%';
  delete from public.entitlements e
  using public.customers c
  where e.customer_id = c.id and c.name like '示範・%';
  delete from public.wallet_ledger w
  using public.customers c
  where w.customer_id = c.id and c.name like '示範・%';
  delete from public.appointments a
  using public.customers c
  where a.customer_id = c.id and c.name like '示範・%';
  delete from public.customers
  where shop_id = v_shop_id and name like '示範・%';

  -- 示範 1：權益到期（免費補）
  insert into public.customers (shop_id, name, phone, email, birthday)
  values (v_shop_id, '示範・阿婷', '0900000001', 'demo-return-1@example.com', null)
  returning id into v_c1;

  -- 示範 2：權益到期（補睫半價）
  insert into public.customers (shop_id, name, phone, email, birthday)
  values (v_shop_id, '示範・小君', '0900000002', 'demo-return-2@example.com', null)
  returning id into v_c2;

  -- 示範 3：久未回店＋錢包餘額（無 Email）
  insert into public.customers (shop_id, name, phone, email, birthday)
  values (v_shop_id, '示範・美玲', '0900000003', null, null)
  returning id into v_c3;

  -- 示範 4：生日＋課程堂數（生日設為 2 天後）
  v_birthday := make_date(
    1996,
    extract(month from (current_date + 2))::int,
    extract(day from (current_date + 2))::int
  );
  insert into public.customers (shop_id, name, phone, email, birthday)
  values (v_shop_id, '示範・佳穎', '0900000004', 'demo-return-4@example.com', v_birthday)
  returning id into v_c4;

  if v_staff_id is not null then
    insert into public.appointments (
      shop_id, staff_id, customer_id, customer_name, customer_phone,
      service_name, price_snapshot, duration_minutes, starts_at, ends_at, status, source, note
    ) values
      (v_shop_id, v_staff_id, v_c1, '示範・阿婷', '0900000001',
       '仙霧眉', 6000, 90, now() - interval '18 days', now() - interval '18 days' + interval '90 minutes',
       'completed', 'customer', '示範資料'),
      (v_shop_id, v_staff_id, v_c2, '示範・小君', '0900000002',
       '3D日式美睫', 2500, 90, now() - interval '25 days', now() - interval '25 days' + interval '90 minutes',
       'completed', 'customer', '示範資料'),
      (v_shop_id, v_staff_id, v_c3, '示範・美玲', '0900000003',
       '自然型150根', 3500, 90, now() - interval '92 days', now() - interval '92 days' + interval '90 minutes',
       'completed', 'customer', '示範資料'),
      (v_shop_id, v_staff_id, v_c4, '示範・佳穎', '0900000004',
       '自然型150根', 3500, 90, now() - interval '33 days', now() - interval '33 days' + interval '90 minutes',
       'completed', 'customer', '示範資料');
  end if;

  insert into public.entitlements (shop_id, customer_id, title, kind, expires_at, status)
  values
    (v_shop_id, v_c1, '仙霧眉免費補色', 'free_touchup', current_date + 7, 'active'),
    (v_shop_id, v_c2, '3D日式補睫半價', 'half_refill', current_date + 3, 'active');

  insert into public.wallet_ledger (
    shop_id, customer_id, account, change_amount, balance_after, kind, note
  ) values
    (v_shop_id, v_c3, 'stored_value', 3200, 3200, 'opening', '示範資料：期初儲值金'),
    (v_shop_id, v_c4, 'course_sessions', 4, 4, 'opening', '示範資料：期初課程堂數');
end $$;

-- 刪除示範資料（必要時手動執行以下 SQL）：
-- delete from public.return_contacts rc using public.customers c where rc.customer_id = c.id and c.name like '示範・%';
-- delete from public.notifications n using public.customers c where n.customer_id = c.id and c.name like '示範・%';
-- delete from public.entitlements e using public.customers c where e.customer_id = c.id and c.name like '示範・%';
-- delete from public.wallet_ledger w using public.customers c where w.customer_id = c.id and c.name like '示範・%';
-- delete from public.appointments a using public.customers c where a.customer_id = c.id and c.name like '示範・%';
-- delete from public.customers where name like '示範・%';
