-- M5 錢包三帳戶與售後權益（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行
-- 金額皆為整數新台幣；課程堂數為整數堂數

begin;

create extension if not exists pgcrypto;

-- 1. 錢包流水（餘額以同一客人、帳戶的 change_amount 加總為準）
create table if not exists public.wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  customer_id uuid not null references public.customers (id) on delete restrict,
  account text not null
    check (account in ('stored_value', 'product_voucher', 'course_sessions')),
  change_amount int not null check (change_amount <> 0),
  balance_after int not null check (balance_after >= 0),
  kind text not null
    check (kind in ('topup', 'gift', 'deduct', 'refund', 'adjust', 'opening')),
  note text,
  checkout_id uuid references public.checkouts (id) on delete set null,
  operator_staff_id uuid references public.staff_members (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_wallet_ledger_shop_customer_account
  on public.wallet_ledger (shop_id, customer_id, account);
create index if not exists idx_wallet_ledger_checkout_id
  on public.wallet_ledger (checkout_id);

-- 2. 售後權益（免費補色／半價補色／免費修復）
create table if not exists public.entitlements (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  customer_id uuid not null references public.customers (id) on delete restrict,
  service_id uuid references public.services (id) on delete set null,
  title text not null,
  kind text not null
    check (kind in ('free_touchup', 'half_refill', 'free_repair')),
  expires_at date not null,
  status text not null default 'active'
    check (status in ('active', 'used', 'expired')),
  checkout_id uuid references public.checkouts (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_entitlements_shop_id
  on public.entitlements (shop_id);
create index if not exists idx_entitlements_shop_customer
  on public.entitlements (shop_id, customer_id);
create index if not exists idx_entitlements_checkout_id
  on public.entitlements (checkout_id);

-- 開啟 Row Level Security，暫不建立任何 policy（由後端以 service role 存取）
alter table public.wallet_ledger enable row level security;
alter table public.entitlements enable row level security;

-- 授權 service_role 存取
grant usage on schema public to service_role;
grant all privileges on table
  public.wallet_ledger,
  public.entitlements
  to service_role;
grant usage, select on all sequences in schema public to service_role;

commit;

/*
資料表用途：
- wallet_ledger：客人錢包流水，account 為 stored_value（儲值金）、product_voucher（商品券）、course_sessions（課程堂數）；change_amount 為增減數（課程為堂數），balance_after 為異動後餘額（不可為負）；kind 為 topup／gift／deduct／refund／adjust／opening；可關聯 checkout 與操作人員，created_at 記錄時間。
- entitlements：客人售後權益，kind 為 free_touchup／half_refill／free_repair，expires_at 為到期日，status 為 active／used／expired，可關聯建立時的 checkout。
*/
