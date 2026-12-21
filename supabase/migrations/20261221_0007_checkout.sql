-- M4 結帳與對帳相關資料表（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行
-- 金額皆為整數新台幣

begin;

create extension if not exists pgcrypto;

-- 1. 結帳主檔
create table if not exists public.checkouts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  appointment_id uuid references public.appointments (id) on delete restrict,
  customer_id uuid references public.customers (id) on delete restrict,
  staff_id uuid not null references public.staff_members (id) on delete restrict,
  subtotal int not null check (subtotal >= 0),
  discount int not null default 0 check (discount >= 0),
  total int not null check (total >= 0),
  status text not null default 'completed'
    check (status in ('completed', 'voided')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_checkouts_total
    check (total = subtotal - discount)
);

create index if not exists idx_checkouts_shop_id
  on public.checkouts (shop_id);
create index if not exists idx_checkouts_shop_created_at
  on public.checkouts (shop_id, created_at);
create index if not exists idx_checkouts_appointment_id
  on public.checkouts (appointment_id);

-- 同一筆預約只能有一筆 completed 結帳；作廢（voided）後才可重新結帳
create unique index if not exists uq_checkouts_completed_appointment
  on public.checkouts (appointment_id)
  where status = 'completed' and appointment_id is not null;

-- 2. 結帳項目
create table if not exists public.checkout_items (
  id uuid primary key default gen_random_uuid(),
  checkout_id uuid not null references public.checkouts (id) on delete cascade,
  shop_id uuid not null references public.shops (id) on delete restrict,
  kind text not null check (kind in ('service', 'product', 'manual')),
  name text not null,
  unit_price int not null check (unit_price >= 0),
  quantity int not null default 1 check (quantity > 0),
  amount int not null check (amount >= 0),
  service_id uuid references public.services (id) on delete set null,
  constraint chk_checkout_items_amount
    check (amount = unit_price * quantity)
);

create index if not exists idx_checkout_items_shop_id
  on public.checkout_items (shop_id);
create index if not exists idx_checkout_items_checkout_id
  on public.checkout_items (checkout_id);

-- 3. 結帳付款（可拆多筆）
create table if not exists public.checkout_payments (
  id uuid primary key default gen_random_uuid(),
  checkout_id uuid not null references public.checkouts (id) on delete cascade,
  shop_id uuid not null references public.shops (id) on delete restrict,
  method text not null
    check (method in ('cash', 'line_pay', 'transfer', 'card')),
  amount int not null check (amount > 0)
);

create index if not exists idx_checkout_payments_shop_id
  on public.checkout_payments (shop_id);
create index if not exists idx_checkout_payments_checkout_id
  on public.checkout_payments (checkout_id);

-- 開啟 Row Level Security，暫不建立任何 policy（由後端以 service role 存取）
alter table public.checkouts enable row level security;
alter table public.checkout_items enable row level security;
alter table public.checkout_payments enable row level security;

-- 授權 service_role 存取
grant usage on schema public to service_role;
grant all privileges on table
  public.checkouts,
  public.checkout_items,
  public.checkout_payments
  to service_role;
grant usage, select on all sequences in schema public to service_role;

commit;

/*
資料表用途：
- checkouts：結帳主檔，關聯店家、預約（散客可空）、客人（可空）與美容師；記錄小計、折扣、應付合計、狀態（completed／voided）與備註；total 需等於 subtotal - discount。
- checkout_items：結帳項目，kind 為 service（預約帶入的服務）、product（產品）或 manual（手動項目），保存名稱、單價、數量與小計金額（amount = unit_price * quantity）快照；service_id 可空，服務刪除後保留歷史紀錄。
- checkout_payments：結帳付款明細，method 為 cash／line_pay／transfer／card，一筆結帳可拆成多筆付款。
*/
