-- M7 第四步修正：候補改為固定時段（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行
-- 舊資料 earliest_start / latest_start 會保留並相容，新邏輯以 desired_start / desired_end 為準

begin;

alter table public.waitlist_entries
  add column if not exists desired_start time,
  add column if not exists desired_end time,
  add column if not exists offered_released_start timestamptz,
  add column if not exists offered_released_end timestamptz;

-- 回填舊資料：
-- waiting：desired_start = earliest_start，desired_end = 開始 + 服務時長（優先採美容師時長覆寫）
-- offered：以 offered_start 的台北時間作為 desired_start，避免已通知的認領時段變動
with computed as (
  select
    w.id,
    case
      when w.status = 'offered' and w.offered_start is not null
        then (w.offered_start at time zone 'Asia/Taipei')::time
      else w.earliest_start
    end as ds,
    greatest(
      1,
      coalesce(
        (
          select ss.duration_minutes
          from public.staff_services ss
          where ss.staff_id = coalesce(w.offered_staff_id, w.staff_id)
            and ss.service_id = w.service_id
            and ss.duration_minutes is not null
          limit 1
        ),
        (
          select s.duration_minutes
          from public.services s
          where s.id = w.service_id
          limit 1
        ),
        60
      )
    ) as dur
  from public.waitlist_entries w
  where w.desired_start is null or w.desired_end is null
)
update public.waitlist_entries w
set
  desired_start = c.ds,
  desired_end = (c.ds + make_interval(mins => c.dur))::time,
  updated_at = now()
from computed c
where w.id = c.id;

-- 舊 offered 資料補上原始釋出區間（供放棄/逾時後通知下一位）
update public.waitlist_entries
set
  offered_released_start = coalesce(offered_released_start, offered_start),
  offered_released_end = coalesce(offered_released_end, offered_ends_at)
where status = 'offered'
  and offered_start is not null
  and offered_released_start is null;

commit;

-- 驗證查詢（可選）：
-- select id, status, date, earliest_start, latest_start, desired_start, desired_end,
--        offered_start, offered_ends_at, offered_released_start, offered_released_end
-- from public.waitlist_entries
-- order by created_at desc
-- limit 20;
