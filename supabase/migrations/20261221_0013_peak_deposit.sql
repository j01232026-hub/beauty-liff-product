-- M7 第三步：旺季模式訂金（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行

begin;

create extension if not exists pgcrypto;

-- 1. 店家旺季模式設定
alter table public.shops
  add column if not exists peak_mode boolean not null default false;
alter table public.shops
  add column if not exists peak_start_date date;
alter table public.shops
  add column if not exists peak_end_date date;
alter table public.shops
  add column if not exists peak_deposit_amount int not null default 300;
alter table public.shops
  add column if not exists peak_deposit_due_hours int not null default 2;
alter table public.shops
  add column if not exists bank_name text;
alter table public.shops
  add column if not exists bank_code text;
alter table public.shops
  add column if not exists bank_account text;
alter table public.shops
  add column if not exists bank_account_name text;
alter table public.shops
  add column if not exists peak_deposit_waive_members boolean not null default true;

-- 2. 預約訂金欄位
alter table public.appointments
  add column if not exists deposit_amount int not null default 0;
alter table public.appointments
  add column if not exists deposit_status text not null default 'none';
alter table public.appointments
  add column if not exists deposit_due_at timestamptz;
alter table public.appointments
  add column if not exists transfer_last5 text;
alter table public.appointments
  add column if not exists deposit_refunded_at timestamptz;

alter table public.appointments drop constraint if exists appointments_deposit_status_check;
alter table public.appointments add constraint appointments_deposit_status_check check (
  deposit_status in (
    'none',
    'pending',
    'submitted',
    'confirmed',
    'waived',
    'expired',
    'refunded',
    'forfeited'
  )
);

create index if not exists idx_appointments_deposit_status
  on public.appointments (shop_id, deposit_status);

-- 3. 錢包流水關聯預約（旺季訂金圈存／退回用）
alter table public.wallet_ledger
  add column if not exists appointment_id uuid references public.appointments (id) on delete set null;
create index if not exists idx_wallet_ledger_appointment_id
  on public.wallet_ledger (appointment_id);

-- 4. notifications 新增訂金通知種類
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
    'deposit_expired'
  )
);

commit;

-- 5. 示範種子：3 筆示範訂金預約（待核對 2 筆、儲值圈存已確認 1 筆）
do $$
declare
  v_shop_id uuid;
  v_staff_id uuid;
  v_c1 uuid;
  v_c2 uuid;
  v_c3 uuid;
begin
  select id into v_shop_id
  from public.shops
  where is_active = true
  order by created_at asc
  limit 1;
  if v_shop_id is null then
    raise notice '找不到店家，略過旺季訂金示範資料。';
    return;
  end if;

  select id into v_staff_id
  from public.staff_members
  where shop_id = v_shop_id and is_active = true
  order by (display_name = '店主') desc, created_at asc
  limit 1;
  if v_staff_id is null then
    raise notice '找不到美容師，略過旺季訂金示範預約。';
    return;
  end if;

  -- 先清除舊的示範訂金資料，讓 migration 可重複執行
  delete from public.notifications n
  using public.appointments a
  where n.appointment_id = a.id and a.note = '示範訂金';
  delete from public.wallet_ledger w
  using public.appointments a
  where w.appointment_id = a.id;
  delete from public.appointments
  where shop_id = v_shop_id and note = '示範訂金';
  delete from public.return_contacts rc
  using public.customers c
  where rc.customer_id = c.id
    and c.phone in ('0900000011', '0900000012', '0900000013');
  delete from public.notifications n
  using public.customers c
  where n.customer_id = c.id
    and c.phone in ('0900000011', '0900000012', '0900000013');
  delete from public.entitlements e
  using public.customers c
  where e.customer_id = c.id
    and c.phone in ('0900000011', '0900000012', '0900000013');
  delete from public.wallet_ledger w
  using public.customers c
  where w.customer_id = c.id
    and c.phone in ('0900000011', '0900000012', '0900000013');
  delete from public.appointments a
  using public.customers c
  where a.customer_id = c.id
    and c.phone in ('0900000011', '0900000012', '0900000013');
  delete from public.customers
  where shop_id = v_shop_id
    and phone in ('0900000011', '0900000012', '0900000013');

  insert into public.customers (shop_id, name, phone, email)
  values (v_shop_id, '示範・小雅', '0900000011', 'demo-deposit-1@example.com')
  returning id into v_c1;
  insert into public.customers (shop_id, name, phone, email)
  values (v_shop_id, '示範・怡君', '0900000012', 'demo-deposit-2@example.com')
  returning id into v_c2;
  insert into public.customers (shop_id, name, phone, email)
  values (v_shop_id, '示範・佩珊', '0900000013', 'demo-deposit-3@example.com')
  returning id into v_c3;

  insert into public.appointments (
    shop_id, staff_id, customer_id, customer_name, customer_phone,
    service_name, price_snapshot, duration_minutes, starts_at, ends_at,
    status, source, note,
    deposit_amount, deposit_status, deposit_due_at, transfer_last5
  ) values
    (
      v_shop_id, v_staff_id, v_c1, '示範・小雅', '0900000011',
      '仙霧眉', 6000, 90, now() + interval '26 hours', now() + interval '26 hours' + interval '90 minutes',
      'confirmed', 'customer', '示範訂金',
      300, 'submitted', now() + interval '2 hours', '48213'
    ),
    (
      v_shop_id, v_staff_id, v_c2, '示範・怡君', '0900000012',
      '3D日式美睫', 2500, 90, now() + interval '29 hours', now() + interval '29 hours' + interval '90 minutes',
      'confirmed', 'customer', '示範訂金',
      300, 'submitted', now() + interval '2 hours', '73915'
    ),
    (
      v_shop_id, v_staff_id, v_c3, '示範・佩珊', '0900000013',
      '自然型150根', 3500, 90, now() + interval '32 hours', now() + interval '32 hours' + interval '90 minutes',
      'confirmed', 'customer', '示範訂金',
      300, 'confirmed', null, null
    );

  insert into public.wallet_ledger (
    shop_id, customer_id, account, change_amount, balance_after, kind, note
  ) values
    (v_shop_id, v_c3, 'stored_value', 1000, 1000, 'opening', '示範資料：期初儲值金');

  insert into public.wallet_ledger (
    shop_id, customer_id, account, change_amount, balance_after, kind, note, appointment_id
  )
  select
    v_shop_id, v_c3, 'stored_value', -300, 700, 'deduct', '旺季訂金圈存', a.id
  from public.appointments a
  where a.shop_id = v_shop_id
    and a.customer_id = v_c3
    and a.note = '示範訂金';
end $$;

-- 刪除示範訂金資料（必要時手動執行以下 SQL）：
-- delete from public.notifications n using public.appointments a where n.appointment_id = a.id and a.note = '示範訂金';
-- delete from public.wallet_ledger w using public.appointments a where w.appointment_id = a.id;
-- delete from public.appointments where note = '示範訂金';
-- delete from public.return_contacts rc using public.customers c where rc.customer_id = c.id and c.phone in ('0900000011','0900000012','0900000013');
-- delete from public.notifications n using public.customers c where n.customer_id = c.id and c.phone in ('0900000011','0900000012','0900000013');
-- delete from public.entitlements e using public.customers c where e.customer_id = c.id and c.phone in ('0900000011','0900000012','0900000013');
-- delete from public.wallet_ledger w using public.customers c where w.customer_id = c.id and c.phone in ('0900000011','0900000012','0900000013');
-- delete from public.appointments a using public.customers c where a.customer_id = c.id and c.phone in ('0900000011','0900000012','0900000013');
-- delete from public.customers where phone in ('0900000011','0900000012','0900000013');
