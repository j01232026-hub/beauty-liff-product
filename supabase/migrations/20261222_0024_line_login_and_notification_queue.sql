-- M33：LINE 登入綁定、客人收藏、緊急通知佇列（待發送通知）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行（可重複執行）

begin;

create extension if not exists pgcrypto;

-- 1. 客人 LINE 綁定欄位（line_user_id、line_display_name 已於 0001 建立）
alter table public.customers
  add column if not exists line_user_id text;
alter table public.customers
  add column if not exists line_display_name text;
alter table public.customers
  add column if not exists line_picture_url text;

-- 同一店家內，一個 LINE 帳號只能綁定一位客人
create unique index if not exists uq_customers_shop_line_user_id
  on public.customers (shop_id, line_user_id)
  where line_user_id is not null;

-- 2. 店家候補 LINE 通知自動核准開關（預設關閉，維持人工核准）
alter table public.shops
  add column if not exists waitlist_line_auto_approve boolean not null default false;

-- 3. 客人愛心收藏（登入後持久化）
create table if not exists public.customer_favorites (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  customer_id uuid not null references public.customers (id) on delete cascade,
  item_type text not null check (item_type in ('portfolio', 'service')),
  item_id uuid not null,
  created_at timestamptz not null default now(),
  unique (customer_id, item_type, item_id)
);

create index if not exists idx_customer_favorites_shop_customer
  on public.customer_favorites (shop_id, customer_id);

-- 4. 緊急通知佇列（待核准／已發送／已略過）
create table if not exists public.notification_queue (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  customer_id uuid references public.customers (id) on delete set null,
  appointment_id uuid references public.appointments (id) on delete set null,
  waitlist_entry_id uuid references public.waitlist_entries (id) on delete set null,
  kind text not null check (
    kind in (
      'waitlist_claim',
      'appointment_cancelled',
      'appointment_rescheduled',
      'peak_attendance_confirm',
      'deposit_due_reminder',
      'manual'
    )
  ),
  content text not null,
  status text not null default 'pending' check (
    status in ('pending', 'sent', 'skipped')
  ),
  dedupe_key text,
  error text,
  send_attempts int not null default 0,
  operator text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_notification_queue_shop_status_created
  on public.notification_queue (shop_id, status, created_at desc);

create unique index if not exists uq_notification_queue_shop_dedupe
  on public.notification_queue (shop_id, dedupe_key)
  where dedupe_key is not null;

-- 5. LINE 發送紀錄（所有發送嘗試都留紀錄；只有 status = 'sent' 計入月度額度）
create table if not exists public.line_push_logs (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  queue_id uuid references public.notification_queue (id) on delete set null,
  customer_id uuid references public.customers (id) on delete set null,
  line_user_id text not null,
  kind text,
  content text not null,
  status text not null check (status in ('sent', 'failed')),
  error text,
  operator text,
  created_at timestamptz not null default now()
);

create index if not exists idx_line_push_logs_shop_status_created
  on public.line_push_logs (shop_id, status, created_at desc);

alter table public.customer_favorites enable row level security;
alter table public.notification_queue enable row level security;
alter table public.line_push_logs enable row level security;

grant usage on schema public to service_role;
grant all privileges on table
  public.customer_favorites,
  public.notification_queue,
  public.line_push_logs
  to service_role;
grant usage, select on all sequences in schema public to service_role;

commit;

/*
欄位用途：
- customers.line_user_id：LINE 驗證通過後的 userId；同店家唯一（partial unique index）。
- customers.line_display_name／line_picture_url：LINE 顯示名稱與大頭貼網址。
- shops.waitlist_line_auto_approve：候補 LINE 通知是否自動核准發送，預設 false（進佇列待人工核准）。
- customer_favorites：客人愛心收藏（item_type：portfolio / service）。
- notification_queue：待發送通知佇列；status：pending 待核准、sent 已發送、skipped 已略過；operator 為最後操作者。
- line_push_logs：LINE Messaging API 每次 push 嘗試紀錄（sent / failed），月度 200 則額度以 sent 筆數計算。
*/
