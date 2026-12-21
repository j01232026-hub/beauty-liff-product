-- M7 Email 通知：通知待寄資料表、店家通知開關與排程範例（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行

begin;

create extension if not exists pgcrypto;

-- 1. 店家通知開關（預設全部開啟）與信件回覆 Email
alter table public.shops
  add column if not exists notification_confirm boolean not null default true;
alter table public.shops
  add column if not exists notification_reminder boolean not null default true;
alter table public.shops
  add column if not exists notification_aftercare boolean not null default true;
alter table public.shops
  add column if not exists contact_email text;

-- 2. 通知待寄資料表
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  customer_id uuid references public.customers (id) on delete set null,
  appointment_id uuid references public.appointments (id) on delete set null,
  kind text not null,
  scheduled_at timestamptz not null default now(),
  sent_at timestamptz,
  status text not null default 'pending',
  attempts int not null default 0,
  payload jsonb not null default '{}'::jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 已執行過舊版 0011 時補上 attempts 欄位
alter table public.notifications
  add column if not exists attempts int not null default 0;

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
    'wallet_change'
  )
);

alter table public.notifications drop constraint if exists notifications_status_check;
alter table public.notifications add constraint notifications_status_check check (
  status in ('pending', 'sending', 'sent', 'failed', 'cancelled', 'skipped')
);

create index if not exists idx_notifications_shop_id
  on public.notifications (shop_id);
create index if not exists idx_notifications_status_scheduled
  on public.notifications (status, scheduled_at);
create index if not exists idx_notifications_appointment_id
  on public.notifications (appointment_id);

-- 防重複寄：同一預約、同一通知類型、同一個排定時間只能有一筆
create unique index if not exists uq_notifications_appointment_kind_scheduled
  on public.notifications (appointment_id, kind, scheduled_at);

-- 開啟 Row Level Security，不建立任何公開 policy（僅後端 service role 存取）
alter table public.notifications enable row level security;

grant usage on schema public to service_role;
grant all privileges on table public.notifications to service_role;
grant usage, select on all sequences in schema public to service_role;

-- 3. 啟用 pg_cron 與 pg_net（若 Supabase 專案權限不足會略過，請改由 Dashboard → Integrations 啟用）
do $$
begin
  execute 'create extension if not exists pg_cron';
exception when others then
  raise notice '無法啟用 pg_cron（可改由 Dashboard 啟用）：%', sqlerrm;
end $$;

do $$
begin
  execute 'create extension if not exists pg_net with schema extensions';
exception when others then
  raise notice '無法啟用 pg_net（可改由 Dashboard 啟用）：%', sqlerrm;
end $$;

commit;

-- Supabase Cron（pg_cron + pg_net）排程範例：
-- 請將下列佔位字串換成實際網址與 CRON_SECRET 後，再到 SQL Editor 執行；
-- 不要把真實 secret 寫進版本庫或 migration，建議改用 Supabase Vault 保存。
--
-- select cron.schedule(
--   'send-notifications-every-15-min',
--   '*/15 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://YOUR-APP-DOMAIN/api/cron/notifications',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer YOUR_CRON_SECRET'
--     ),
--     body := '{}'::jsonb
--   );
--   $$
-- );
--
-- 也可以改由 Supabase Dashboard → Integrations → Cron 建立 HTTP 排程（見 README 說明）。
--
-- 資料表用途：
-- - notifications：Email 通知待寄佇列。
--   kind：booking_confirmation／reminder_day_before／reminder_2h／booking_cancelled／booking_rescheduled／
--         aftercare／checkout_summary／wallet_change。
--   status：pending（待寄）、sending（寄送中，原子鎖定避免重複寄）、sent（已寄出）、
--           failed（失敗，可重試最多 3 次）、cancelled（取消預約或店家關閉通知作廢）、
--           skipped（安靜時段延後後已超過預約時間等原因略過）。
-- - shops.notification_confirm / notification_reminder / notification_aftercare：店家通知開關。
-- - shops.contact_email：信件 Reply-To 使用的店家聯絡 Email。
