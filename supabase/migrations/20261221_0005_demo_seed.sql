-- 示範資料種子（可重複執行；已存在示範資料時不會重複建立）
-- 目的：驗證行事曆週日期小點、預約色卡、月檢視筆數／滿／休
-- 整批刪除方式見檔案最下方註解

begin;

-- 本週（Asia/Taipei，週一起算）6 筆示範預約：不同日期、客人預約與手動預約各半
insert into public.appointments (
  shop_id,
  staff_id,
  customer_id,
  service_id,
  customer_name,
  customer_phone,
  service_name,
  price_snapshot,
  duration_minutes,
  starts_at,
  ends_at,
  status,
  source,
  note
)
select
  s.id,
  st.id,
  null,
  sv.id,
  v.customer_name,
  v.customer_phone,
  sv.name,
  coalesce(sv.price, sv.trial_price, 0),
  v.duration_minutes,
  (
    date_trunc('week', now() at time zone 'Asia/Taipei')
    + make_interval(days => v.day_offset, hours => v.hour, mins => v.minute)
  ) at time zone 'Asia/Taipei',
  (
    date_trunc('week', now() at time zone 'Asia/Taipei')
    + make_interval(days => v.day_offset, hours => v.hour, mins => v.minute + v.duration_minutes)
  ) at time zone 'Asia/Taipei',
  'confirmed',
  v.source,
  '示範資料，可整批刪除'
from public.shops s
join public.staff_members st
  on st.shop_id = s.id
 and st.display_name = '店主'
cross join (
  values
    (0, 11, 0, '自然型150根', 90, 'customer', '示範客人小美', '0900-000-101'),
    (1, 14, 0, '仙霧眉', 120, 'manual', '示範客人阿婷', '0900-000-102'),
    (2, 15, 0, '單色/貓眼', 90, 'customer', '示範客人小芸', '0900-000-103'),
    (3, 11, 0, '玻尿酸保濕', 60, 'manual', '示範客人小君', '0900-000-104'),
    (4, 10, 30, '全腿', 90, 'customer', '示範客人小雅', '0900-000-105'),
    (5, 13, 0, '腋下', 30, 'manual', '示範客人小芬', '0900-000-106')
) as v (
  day_offset,
  hour,
  minute,
  service_name,
  duration_minutes,
  source,
  customer_name,
  customer_phone
)
join public.services sv
  on sv.shop_id = s.id
 and sv.name = v.service_name
where s.slug = 'nuna'
  and not exists (
    select 1
    from public.appointments a
    where a.shop_id = s.id
      and a.customer_name like '示範%'
  );

-- 本週 1 筆示範卡時段（週五 14:00–15:00，店主）
insert into public.schedule_blocks (
  shop_id,
  staff_id,
  title,
  starts_at,
  ends_at
)
select
  s.id,
  st.id,
  '示範卡時段－進修',
  (
    date_trunc('week', now() at time zone 'Asia/Taipei')
    + make_interval(days => 4, hours => 14, mins => 0)
  ) at time zone 'Asia/Taipei',
  (
    date_trunc('week', now() at time zone 'Asia/Taipei')
    + make_interval(days => 4, hours => 15, mins => 0)
  ) at time zone 'Asia/Taipei'
from public.shops s
join public.staff_members st
  on st.shop_id = s.id
 and st.display_name = '店主'
where s.slug = 'nuna'
  and not exists (
    select 1
    from public.schedule_blocks b
    where b.shop_id = s.id
      and b.title like '示範%'
  );

commit;

/*
整批刪除示範資料（需要時在 SQL Editor 執行）：
delete from public.schedule_blocks where title like '示範%';
delete from public.appointments where customer_name like '示範%';
*/
