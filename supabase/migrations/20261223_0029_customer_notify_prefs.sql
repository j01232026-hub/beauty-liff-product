-- 會員通知偏好存於 customers.notify_prefs（jsonb）
-- 結構：{"booking": true, "visit": true, "promo": true}
-- 可重複執行：補欄位、補預設值、修正空值或非物件內容

alter table public.customers
  add column if not exists notify_prefs jsonb;

update public.customers
set notify_prefs = '{"booking":true,"visit":true,"promo":true}'::jsonb
where notify_prefs is null
   or jsonb_typeof(notify_prefs) <> 'object';

alter table public.customers
  alter column notify_prefs set default '{"booking":true,"visit":true,"promo":true}'::jsonb;

alter table public.customers
  alter column notify_prefs set not null;

comment on column public.customers.notify_prefs is
  '會員通知偏好（booking 預約／visit 到店前／promo 售後與優惠）；缺漏視為開啟，訂金與候補等重要通知不受此開關影響';
