-- M50 綠界 ECPay 金流（測試模式／正式模式設定、交易紀錄）
-- 可整份貼到 Supabase Dashboard SQL Editor 執行（可重複執行）

begin;

create extension if not exists pgcrypto;

-- 1. 店家綠界設定（正式與測試分開存，測試值不會混入正式）
alter table public.shops
  add column if not exists ecpay_credit_enabled boolean not null default false;
alter table public.shops
  add column if not exists ecpay_mode text not null default 'test';
alter table public.shops
  add column if not exists ecpay_merchant_id text;
alter table public.shops
  add column if not exists ecpay_hash_key_enc text;
alter table public.shops
  add column if not exists ecpay_hash_iv_enc text;
alter table public.shops
  add column if not exists ecpay_test_merchant_id text;
alter table public.shops
  add column if not exists ecpay_test_hash_key_enc text;
alter table public.shops
  add column if not exists ecpay_test_hash_iv_enc text;

alter table public.shops drop constraint if exists shops_ecpay_mode_check;
alter table public.shops add constraint shops_ecpay_mode_check
  check (ecpay_mode in ('test', 'prod'));

-- 2. 綠界交易紀錄（每筆訂單／付款一個 MerchantTradeNo）
create table if not exists public.ecpay_transactions (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  order_type text not null default 'deposit'
    check (order_type in ('deposit', 'checkout')),
  appointment_id uuid references public.appointments (id) on delete set null,
  checkout_id uuid references public.checkouts (id) on delete set null,
  customer_id uuid references public.customers (id) on delete set null,
  merchant_trade_no text not null unique,
  ecpay_trade_no text,
  merchant_id text not null,
  amount int not null check (amount > 0),
  item_name text not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'paid', 'failed', 'cancelled', 'amount_mismatch')),
  is_test boolean not null default true,
  payment_date text,
  rtn_code text,
  rtn_msg text,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists idx_ecpay_transactions_shop_created
  on public.ecpay_transactions (shop_id, created_at desc);
create index if not exists idx_ecpay_transactions_shop_status
  on public.ecpay_transactions (shop_id, status);
create index if not exists idx_ecpay_transactions_appointment
  on public.ecpay_transactions (appointment_id);
create index if not exists idx_ecpay_transactions_test_paid
  on public.ecpay_transactions (shop_id, appointment_id)
  where is_test = true and status = 'paid';

alter table public.ecpay_transactions enable row level security;

grant usage on schema public to service_role;
grant all privileges on table public.ecpay_transactions to service_role;

commit;

/*
欄位用途：
- shops.ecpay_credit_enabled：信用卡收款（綠界）開關，預設關閉。
- shops.ecpay_mode：目前模式 test／prod；正式與測試金鑰欄位分開存，避免測試預設值混入正式。
- shops.ecpay_merchant_id／ecpay_hash_key_enc／ecpay_hash_iv_enc：正式模式商店資料，金鑰以 AES-256-GCM 加密存放。
- shops.ecpay_test_merchant_id／ecpay_test_hash_key_enc／ecpay_test_hash_iv_enc：測試模式自訂值（留空時使用綠界官方公開測試值）。
- ecpay_transactions：每筆綠界交易；status：pending 待付款、processing 處理中、paid 已付款、failed 付款失敗、cancelled 取消、amount_mismatch 金額不一致異常；is_test 依建立當下模式標記，測試交易不計入正式報表。
*/
