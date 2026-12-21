-- M7 第四步修正：候補認領防重複與時段衝突處理（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行

begin;

alter table public.waitlist_entries
  add column if not exists claimed_appointment_id uuid references public.appointments (id) on delete set null;

commit;

-- 驗證查詢（可選）：
-- select id, status, offered_start, offered_ends_at, claimed_appointment_id
-- from public.waitlist_entries
-- order by updated_at desc
-- limit 20;
