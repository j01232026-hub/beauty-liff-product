-- 儲值方案改為「預設沒有任何方案」（空陣列），由後台按新增儲值方案逐筆建立。
-- 舊格式 {"amount": 6000, "bonus": 488}（舊制固定贈商品券）相容轉為新格式並補上 bonusType = 'voucher'。
alter table public.shops
  alter column topup_plans set default '[]'::jsonb;

update public.shops
set topup_plans = coalesce(
  (
    select jsonb_agg(
      case
        when elem ? 'bonusType' then elem
        else elem || jsonb_build_object('bonusType', 'voucher')
      end
      order by ord
    )
    from jsonb_array_elements(topup_plans) with ordinality as t(elem, ord)
  ),
  '[]'::jsonb
)
where jsonb_typeof(topup_plans) = 'array';
