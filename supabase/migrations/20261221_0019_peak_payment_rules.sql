-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行（可重複執行）

begin;

create extension if not exists pgcrypto;

-- 1. 店家旺季付款規則開關（預設全部允許，由店家自行關閉）
alter table public.shops
  add column if not exists peak_allow_stored_value boolean not null default true;
alter table public.shops
  add column if not exists peak_allow_deposit_hold boolean not null default true;
alter table public.shops
  add column if not exists peak_allow_course_voucher boolean not null default true;

-- 2. 逐筆免收訂金稽核欄位
alter table public.appointments
  add column if not exists deposit_waived_at timestamptz;
alter table public.appointments
  add column if not exists deposit_waived_by text;

-- 3. 旺季付款規則逐筆手動覆寫稽核欄位
alter table public.checkouts
  add column if not exists peak_override boolean not null default false;
alter table public.checkouts
  add column if not exists peak_override_by text;
alter table public.checkouts
  add column if not exists peak_override_at timestamptz;
alter table public.checkouts
  add column if not exists peak_override_note text;

-- 4. notifications 新增訂金免收通知種類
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
    'deposit_expired',
    'deposit_waived',
    'waitlist_offer'
  )
);

commit;

/*
欄位用途：
- shops.peak_allow_stored_value：旺季預約結帳是否允許使用儲值金（預設 true 允許）。
- shops.peak_allow_deposit_hold：旺季預約是否允許自動圈存儲值金訂金（預設 true 允許）。
- shops.peak_allow_course_voucher：旺季預約結帳是否允許使用課程堂數／商品券（預設 true 允許）。
- appointments.deposit_waived_at / deposit_waived_by：逐筆免收訂金操作時間與操作者。
- checkouts.peak_override / peak_override_by / peak_override_at / peak_override_note：管理者逐筆手動覆寫旺季付款限制的紀錄。
*/
