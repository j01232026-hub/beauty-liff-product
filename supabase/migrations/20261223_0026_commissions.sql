-- M48 美容師抽成（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行
-- 金額皆為整數新台幣，抽成比例為 0–100 整數

begin;

create extension if not exists pgcrypto;

-- 1. 店家抽成設定：預設比例（預設 30%）與是否顯示抽成金額（一人店可關閉）
alter table public.shops
  add column if not exists commission_default_rate int not null default 30;
alter table public.shops
  add column if not exists commission_enabled boolean not null default true;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_shops_commission_default_rate'
  ) then
    alter table public.shops
      add constraint chk_shops_commission_default_rate
      check (commission_default_rate >= 0 and commission_default_rate <= 100);
  end if;
end $$;

-- 2. 每位接客美容師各分類抽成比例（未設定分類用店家預設）
create table if not exists public.staff_commission_rates (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  staff_id uuid not null references public.staff_members (id) on delete cascade,
  category_key text not null
    check (category_key in ('wax', 'embroidery', 'lash', 'nail', 'skincare', 'product')),
  rate int not null check (rate >= 0 and rate <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (staff_id, category_key)
);

create index if not exists idx_staff_commission_rates_shop
  on public.staff_commission_rates (shop_id);
create index if not exists idx_staff_commission_rates_staff
  on public.staff_commission_rates (staff_id);

-- 3. 結帳項目歸屬與抽成快照
--    每筆服務／商品各自歸屬施作美容師；比例與抽成金額於結帳當下寫入快照，
--    之後調整比例不影響舊單；作廢結帳由報表只讀 completed 自動扣除。
alter table public.checkout_items
  add column if not exists staff_id uuid references public.staff_members (id) on delete set null;
alter table public.checkout_items
  add column if not exists commission_category text;
alter table public.checkout_items
  add column if not exists commission_base int;
alter table public.checkout_items
  add column if not exists commission_rate int;
alter table public.checkout_items
  add column if not exists commission_amount int;
alter table public.checkout_items
  add column if not exists commission_excluded boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_checkout_items_commission_category'
  ) then
    alter table public.checkout_items
      add constraint chk_checkout_items_commission_category
      check (
        commission_category is null
        or commission_category in ('wax', 'embroidery', 'lash', 'nail', 'skincare', 'product')
      );
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_checkout_items_commission_rate'
  ) then
    alter table public.checkout_items
      add constraint chk_checkout_items_commission_rate
      check (commission_rate is null or (commission_rate >= 0 and commission_rate <= 100));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_checkout_items_commission_amounts'
  ) then
    alter table public.checkout_items
      add constraint chk_checkout_items_commission_amounts
      check (
        (commission_base is null or commission_base >= 0)
        and (commission_amount is null or commission_amount >= 0)
      );
  end if;
end $$;

create index if not exists idx_checkout_items_staff
  on public.checkout_items (shop_id, staff_id);

-- 4. 結帳歸屬紀錄（預約自動帶入、結帳更改、散客、無指定歸店主）
create table if not exists public.checkout_staff_logs (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  checkout_id uuid not null references public.checkouts (id) on delete cascade,
  item_name text not null default '',
  from_staff_id uuid references public.staff_members (id) on delete set null,
  to_staff_id uuid references public.staff_members (id) on delete set null,
  source text not null default 'checkout'
    check (source in ('appointment_default', 'checkout_change', 'walkin', 'owner_fallback')),
  changed_by text not null default 'admin',
  created_at timestamptz not null default now()
);

create index if not exists idx_checkout_staff_logs_shop
  on public.checkout_staff_logs (shop_id);
create index if not exists idx_checkout_staff_logs_checkout
  on public.checkout_staff_logs (checkout_id);

-- 開啟 Row Level Security，暫不建立任何 policy（由後端以 service role 存取）
alter table public.staff_commission_rates enable row level security;
alter table public.checkout_staff_logs enable row level security;

-- 授權 service_role 存取
grant usage on schema public to service_role;
grant all privileges on table
  public.staff_commission_rates,
  public.checkout_staff_logs
  to service_role;
grant select, insert, update, delete on table public.checkout_items to service_role;

commit;

/*
資料表用途：
- shops.commission_default_rate / commission_enabled：店家預設抽成比例（0–100，預設 30）與是否顯示抽成金額開關。
- staff_commission_rates：每位美容師各分類（wax 熱蠟美肌、embroidery 半永久紋繡、lash 美睫、nail 美甲、skincare 美容護膚、product 商品）的抽成比例；未設定分類時使用店家預設。
- checkout_items.staff_id / commission_*：每個結帳項目的施作美容師歸屬、分類、折扣後業績（不含課程堂數換算、含儲值扣款與商品券、定金抵用計入服務）、結帳當下比例快照與抽成金額快照。
- checkout_staff_logs：結帳歸屬紀錄（每項目的來源與前後美容師），供明細頁查看。
*/
