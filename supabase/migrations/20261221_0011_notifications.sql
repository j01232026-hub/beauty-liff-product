-- M7 Email 通知：通知待寄資料表與店家通知開關（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行

begin;

create extension if not exists pgcrypto;

-- 1. 店家通知開關（預設全部開啟）
alter table public.shops
  add column if not exists notification_confirm boolean not null default true;
alter table public.shops
  add column if not exists notification_reminder boolean not null default true;
alter table public.shops
  add column if not exists notification_aftercare boolean not null default true;

-- 2. 通知待寄資料表
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  customer_id uuid references public.customers (id) on delete set null,
  appointment_id uuid references public.appointments (id) on delete set null,
  kind text not null check (
    kind in (
      'booking_confirmation',
      'reminder_day_before',
      'reminder_2h',
      'booking_cancelled',
      'booking_rescheduled',
      'aftercare',
      'wallet_change'
    )
  ),
  scheduled_at timestamptz not null default now(),
  sent_at timestamptz,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed', 'cancelled')),
  payload jsonb not null default '{}'::jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_notifications_shop_id
  on public.notifications (shop_id);
create index if not exists idx_notifications_status_scheduled
  on public.notifications (status, scheduled_at);
create index if not exists idx_notifications_appointment_id
  on public.notifications (appointment_id);

-- 開啟 Row Level Security，不建立任何公開 policy（僅後端 service role 存取）
alter table public.notifications enable row level security;

grant usage on schema public to service_role;
grant all privileges on table public.notifications to service_role;
grant usage, select on all sequences in schema public to service_role;

commit;

/*
資料表用途：
- notifications：Email 通知待寄佇列。kind 包含預約確認、前一天提醒、前 2 小時提醒、取消、改期、售後照護與錢包異動。
  status：pending（待寄，未設定 RESEND_API_KEY 時會保留在此狀態）、sent（已寄出，sent_at 記錄寄出時間）、
  failed（寄送失敗）、cancelled（因取消預約或店家關閉通知而作廢）。
- shops.notification_confirm / notification_reminder / notification_aftercare：後台店家設定的通知開關。
*/
