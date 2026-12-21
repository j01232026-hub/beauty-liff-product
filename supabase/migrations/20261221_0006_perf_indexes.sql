-- 效能用複合索引（可重複執行；只加索引，不改資料與表結構）
-- 目的：加速預約頁／我的預約／後台行事曆依店家與時間範圍查詢占用，
-- 以及服務清單依店家、啟用與排序查詢。

begin;

create index if not exists idx_appointments_shop_starts_at
  on public.appointments (shop_id, starts_at);

create index if not exists idx_appointments_shop_staff_starts_at
  on public.appointments (shop_id, staff_id, starts_at);

create index if not exists idx_schedule_blocks_shop_starts_at
  on public.schedule_blocks (shop_id, starts_at);

create index if not exists idx_schedule_blocks_shop_staff_starts_at
  on public.schedule_blocks (shop_id, staff_id, starts_at);

create index if not exists idx_services_shop_active_displayed_sort
  on public.services (shop_id, is_active, is_displayed, sort_order);

create index if not exists idx_staff_services_shop_service
  on public.staff_services (shop_id, service_id);

commit;
