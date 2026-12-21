-- M5 補充：店家儲值方案設定
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行
-- 本檔同時以 IF NOT EXISTS 確保 0008 的錢包／權益資料表存在（可與 0008 重複執行）

begin;

create extension if not exists pgcrypto;

-- 1. 店家儲值方案（三檔：儲值金額 amount、贈送商品券 bonus）
alter table public.shops
  add column if not exists topup_plans jsonb not null
  default '[{"amount":6000,"bonus":488},{"amount":12000,"bonus":1288},{"amount":20000,"bonus":2288}]'::jsonb;

-- 2. 若尚未執行 0008，確保錢包流水與售後權益資料表存在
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

alter table public.wallet_ledger enable row level security;
alter table public.entitlements enable row level security;

grant usage on schema public to service_role;
grant all privileges on table
  public.wallet_ledger,
  public.entitlements
  to service_role;
grant usage, select on all sequences in schema public to service_role;

commit;

/*
店家設定：
- shops.topup_plans：三個儲值方案陣列，每個元素為 {"amount": 儲值金額整數, "bonus": 贈送商品券金額整數}；預設 6000/488、12000/1288、20000/2288，可由 /admin/settings 修改。
*/
