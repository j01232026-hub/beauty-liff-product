-- M49 結帳訂金多付處理（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行
-- 金額皆為整數新台幣

begin;

create extension if not exists pgcrypto;

-- 1. 每筆結帳的訂金多付處理紀錄（三選一：退款／轉儲值金／保留下次抵用）
create table if not exists public.deposit_overpayment_actions (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  checkout_id uuid not null references public.checkouts (id) on delete cascade,
  appointment_id uuid references public.appointments (id) on delete set null,
  customer_id uuid references public.customers (id) on delete set null,
  disposition text not null
    check (disposition in ('refund', 'stored_value', 'keep_credit')),
  refund_method text
    check (refund_method in ('cash', 'transfer', 'line_pay')),
  amount int not null check (amount > 0),
  operator_name text not null default '管理員',
  operator_staff_id uuid references public.staff_members (id) on delete set null,
  note text not null default '',
  status text not null default 'active'
    check (status in ('active', 'reversed')),
  created_at timestamptz not null default now(),
  reversed_at timestamptz,
  reversed_by text,
  unique (checkout_id),
  check (
    (disposition = 'refund' and refund_method is not null)
    or (disposition <> 'refund' and refund_method is null)
  )
);

create index if not exists idx_deposit_overpayment_actions_shop_created
  on public.deposit_overpayment_actions (shop_id, created_at);
create index if not exists idx_deposit_overpayment_actions_shop_reversed
  on public.deposit_overpayment_actions (shop_id, reversed_at);
create index if not exists idx_deposit_overpayment_actions_checkout
  on public.deposit_overpayment_actions (checkout_id);

-- 2. 未消費訂金餘額流水（保留下次抵用／下次結帳抵用／作廢沖回）
--    餘額以同一客人 change_amount 加總為準
create table if not exists public.deposit_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  customer_id uuid not null references public.customers (id) on delete cascade,
  checkout_id uuid references public.checkouts (id) on delete set null,
  appointment_id uuid references public.appointments (id) on delete set null,
  change_amount int not null check (change_amount <> 0),
  kind text not null
    check (kind in ('keep', 'use', 'void_reverse', 'adjust')),
  note text not null default '',
  operator_name text not null default '管理員',
  operator_staff_id uuid references public.staff_members (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_deposit_credit_ledger_shop_customer
  on public.deposit_credit_ledger (shop_id, customer_id);
create index if not exists idx_deposit_credit_ledger_checkout
  on public.deposit_credit_ledger (checkout_id);

-- 開啟 Row Level Security，暫不建立任何 policy（由後端以 service role 存取）
alter table public.deposit_overpayment_actions enable row level security;
alter table public.deposit_credit_ledger enable row level security;

-- 授權 service_role 存取
grant usage on schema public to service_role;
grant all privileges on table
  public.deposit_overpayment_actions,
  public.deposit_credit_ledger
  to service_role;

commit;

/*
資料表用途：
- deposit_overpayment_actions：結帳時已付訂金大於應付合計（折扣與扣抵後）的多付處理紀錄。
  disposition：refund 退現金（refund_method：cash 現金／transfer 轉帳／line_pay LINE Pay）、
  stored_value 轉入儲值金、keep_credit 保留下次抵用；amount 為多付金額；
  operator_name／operator_staff_id 記錄操作者；status active／reversed，作廢結帳時改為 reversed 並記 reversed_at／reversed_by。
- deposit_credit_ledger：未消費訂金餘額流水；kind keep（訂金多付保留）、use（下次結帳自動帶入抵用）、
  void_reverse（作廢結帳沖回）、adjust（人工調整）；change_amount 正數為增加、負數為減少。
*/
