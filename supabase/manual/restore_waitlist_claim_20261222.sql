-- 一鍵還原 2026-12-22 14:00–14:30 候補認領測試資料
-- 用途：將被標記 expired 的候補還原為 offered 並延長認領期限，同時取消占用同時段的示範預約
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行（可重複執行）

begin;

-- 1. 還原候補為 offered，認領期限延長至 2026-12-22 13:30（開始前 30 分鐘）
update public.waitlist_entries
set
  status = 'offered',
  offered_start = timestamptz '2026-12-22 14:00:00+08',
  offered_ends_at = timestamptz '2026-12-22 14:30:00+08',
  offered_released_start = timestamptz '2026-12-22 14:00:00+08',
  offered_released_end = timestamptz '2026-12-22 15:30:00+08',
  offered_staff_id = '8e7ddc31-a248-4cff-b785-eebfa7cd249c',
  claim_deadline = timestamptz '2026-12-22 13:30:00+08',
  claimed_appointment_id = null,
  updated_at = now()
where id = 'ff139893-f832-430b-9adb-6acd627c23de'
  and status <> 'claimed';

-- 2. 取消占用 2026-12-22 14:00–16:00 的示範預約（示範客人阿婷／仙霧眉）
update public.appointments
set status = 'cancelled', updated_at = now()
where id = 'ca5ada80-3370-43f9-b070-64a447a65cd2'
  and status <> 'cancelled';

commit;

-- 驗證查詢：
-- select id, status, date, desired_start, desired_end, offered_start, offered_ends_at, claim_deadline
-- from public.waitlist_entries where id = 'ff139893-f832-430b-9adb-6acd627c23de';
-- select id, customer_name, service_name, starts_at, ends_at, status
-- from public.appointments
-- where staff_id = '8e7ddc31-a248-4cff-b785-eebfa7cd249c'
--   and starts_at < timestamptz '2026-12-22 14:30:00+08'
--   and ends_at > timestamptz '2026-12-22 14:00:00+08';
