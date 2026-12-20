-- 帑娜美學 NUNA STUDIO — 初始種子資料
-- 可重複執行：以 slug、名稱與父層判斷，已存在則不重複建立

begin;

-- 1. 店家
insert into public.shops (name, slug, address, open_time, close_time)
values (
  '帑娜美學 NUNA STUDIO',
  'nuna',
  '基隆市中正區祥豐街83-1號一樓',
  '10:00'::time,
  '19:00'::time
)
on conflict (slug) do nothing;

-- 2. 人員：店主
insert into public.staff_members (shop_id, display_name, is_service_provider, permissions)
select
  s.id,
  '店主',
  true,
  '{
    "all": true,
    "manage_shops": true,
    "manage_staff": true,
    "manage_customers": true,
    "manage_services": true,
    "manage_appointments": true,
    "manage_settings": true,
    "view_reports": true
  }'::jsonb
from public.shops s
where s.slug = 'nuna'
  and not exists (
    select 1
    from public.staff_members m
    where m.shop_id = s.id
      and m.display_name = '店主'
  );

-- 3-1. 服務分類（第一層）
insert into public.service_categories (shop_id, parent_id, name, sort_order)
select s.id, null, v.name, v.sort_order
from public.shops s
cross join (
  values
    ('熱蠟美肌', 1),
    ('半永久紋繡', 2),
    ('美睫', 3),
    ('美甲', 4),
    ('美容護膚課程', 5)
) as v(name, sort_order)
where s.slug = 'nuna'
  and not exists (
    select 1
    from public.service_categories c
    where c.shop_id = s.id
      and c.parent_id is null
      and c.name = v.name
  );

-- 3-2. 服務分類（第二層子分類）
insert into public.service_categories (shop_id, parent_id, name, sort_order)
select s.id, p.id, v.name, v.sort_order
from public.shops s
cross join (
  values
    ('熱蠟美肌', '上半身', 1),
    ('熱蠟美肌', '下半身', 2),
    ('熱蠟美肌', '私密處', 3),
    ('美睫', '3D日式', 1),
    ('美睫', 'YY濃密', 2),
    ('美睫', '6D空氣感', 3),
    ('美睫', '其他', 4),
    ('美甲', '美甲系列', 1),
    ('美甲', '保養系列', 2)
) as v(parent_name, name, sort_order)
join public.service_categories p
  on p.shop_id = s.id
 and p.parent_id is null
 and p.name = v.parent_name
where s.slug = 'nuna'
  and not exists (
    select 1
    from public.service_categories c
    where c.shop_id = s.id
      and c.parent_id = p.id
      and c.name = v.name
  );

-- 4. 服務項目
-- 金額皆為整數新台幣：
--   fixed    -> price 為價格
--   dual     -> price 為 Lady 價、price_male 為 Man 價
--   starting -> price 為起價
--   range    -> price 為最低價、price_max 為最高價
--   trial    -> price 為原價、trial_price 為體驗價
with shop as (
  select id
  from public.shops
  where slug = 'nuna'
),
seed (
  cat_name, parent_name, name, price_type,
  price, price_male, price_max, trial_price,
  duration_minutes, consult_first, aftercare_text, aftercare_days, sort_order
) as (
  values
    -- 熱蠟美肌 / 上半身
    ('上半身', '熱蠟美肌', '指頭毛', 'fixed', 200, null, null, null, 30, false, null, null, 1),
    ('上半身', '熱蠟美肌', '前手臂', 'dual', 600, 800, null, null, 30, false, null, null, 2),
    ('上半身', '熱蠟美肌', '全手臂', 'dual', 1200, 1600, null, null, 60, false, null, null, 3),
    ('上半身', '熱蠟美肌', '腋下', 'dual', 500, 700, null, null, 30, false, null, null, 4),
    ('上半身', '熱蠟美肌', '前胸', 'fixed', 500, null, null, null, 30, false, null, null, 5),
    ('上半身', '熱蠟美肌', '裸背', 'starting', 1000, null, null, null, 60, false, null, null, 6),

    -- 熱蠟美肌 / 下半身
    ('下半身', '熱蠟美肌', '腳指頭毛', 'fixed', 200, null, null, null, 30, false, null, null, 1),
    ('下半身', '熱蠟美肌', '小腿', 'dual', 1000, 1200, null, null, 60, false, null, null, 2),
    ('下半身', '熱蠟美肌', '全腿', 'dual', 1600, 2000, null, null, 90, false, null, null, 3),

    -- 熱蠟美肌 / 私密處
    ('私密處', '熱蠟美肌', '基本比基尼', 'fixed', 1200, null, null, null, 60, false, null, null, 1),
    ('私密處', '熱蠟美肌', '造型比基尼', 'fixed', 2500, null, null, null, 60, false, null, null, 2),
    ('私密處', '熱蠟美肌', '巴西式全除', 'fixed', 2500, null, null, null, 90, false, null, null, 3),

    -- 半永久紋繡
    ('半永久紋繡', null, '仙霧眉', 'fixed', 12000, null, null, null, 120, true, '含三個月內免費補色乙次', 90, 1),
    ('半永久紋繡', null, '男士霧眉', 'fixed', 15000, null, null, null, 120, true, '含三個月內免費補色乙次', 90, 2),
    ('半永久紋繡', null, '野生眉', 'fixed', 18000, null, null, null, 120, true, '含三個月內免費補色乙次', 90, 3),
    ('半永久紋繡', null, '男士野生', 'fixed', 20000, null, null, null, 120, true, '含三個月內免費補色乙次', 90, 4),
    ('半永久紋繡', null, '絲霧眉', 'fixed', 16000, null, null, null, 120, true, '含三個月內免費補色乙次', 90, 5),
    ('半永久紋繡', null, '桃花唇', 'fixed', 16000, null, null, null, 120, true, '含三個月內免費補色乙次', 90, 6),
    ('半永久紋繡', null, '美睫線', 'fixed', 4000, null, null, null, 90, true, '含三個月內免費補色乙次', 90, 7),
    ('半永久紋繡', null, '花瓣唇', 'fixed', 20000, null, null, null, 120, true, '含三個月內免費補色乙次', 90, 8),
    ('半永久紋繡', null, '美瞳線', 'fixed', 6000, null, null, null, 90, true, '含三個月內免費補色乙次', 90, 9),
    ('半永久紋繡', null, '髮際線', 'starting', 10000, null, null, null, 120, true, '含三個月內免費補色乙次', 90, 10),
    ('半永久紋繡', null, '魅惑眼霧', 'fixed', 9000, null, null, null, 90, true, '含三個月內免費補色乙次', 90, 11),
    ('半永久紋繡', null, '轉色洗眉單次', 'fixed', 2000, null, null, null, 60, true, '含三個月內免費補色乙次', 90, 12),

    -- 美睫 / 3D日式
    ('3D日式', '美睫', '自然型150根', 'fixed', 1000, null, null, null, 90, false, null, null, 1),
    ('3D日式', '美睫', '優雅型200根', 'fixed', 1300, null, null, null, 90, false, null, null, 2),
    ('3D日式', '美睫', '濃密型250根', 'fixed', 1500, null, null, null, 90, false, null, null, 3),

    -- 美睫 / YY濃密
    ('YY濃密', '美睫', '自然型250根', 'fixed', 1200, null, null, null, 90, false, null, null, 1),
    ('YY濃密', '美睫', '小濃型400根', 'fixed', 1500, null, null, null, 90, false, null, null, 2),
    ('YY濃密', '美睫', '妝感型500根', 'fixed', 1800, null, null, null, 90, false, null, null, 3),

    -- 美睫 / 6D空氣感
    ('6D空氣感', '美睫', '裸妝型300根', 'fixed', 1200, null, null, null, 90, false, null, null, 1),
    ('6D空氣感', '美睫', '優雅型500根', 'fixed', 1600, null, null, null, 90, false, null, null, 2),
    ('6D空氣感', '美睫', '爆濃型700根', 'fixed', 2000, null, null, null, 90, false, null, null, 3),
    ('6D空氣感', '美睫', '角蛋白捲翹術', 'fixed', 1080, null, null, null, 60, false, null, null, 4),

    -- 美睫 / 其他
    ('其他', '美睫', '娃娃下睫毛', 'starting', 300, null, null, null, 30, false, null, null, 1),
    ('其他', '美睫', '彩睫設計', 'starting', 200, null, null, null, 30, false, null, null, 2),
    ('其他', '美睫', '卸除睫毛', 'range', 100, null, 200, null, 30, false, null, null, 3),
    ('其他', '美睫', '特殊睫毛', 'range', 100, null, 300, null, 30, false, null, null, 4),

    -- 美甲 / 美甲系列
    ('美甲系列', '美甲', '單色/貓眼', 'fixed', 1000, null, null, null, 90, false, '7天免費修補', 7, 1),
    ('美甲系列', '美甲', '漸層/法式', 'fixed', 1200, null, null, null, 90, false, '7天免費修補', 7, 2),
    ('美甲系列', '美甲', '足部單色', 'fixed', 1200, null, null, null, 90, false, '7天免費修補', 7, 3),
    ('美甲系列', '美甲', '造型凝膠', 'starting', 1300, null, null, null, 90, false, '7天免費修補', 7, 4),
    ('美甲系列', '美甲', '延甲/補甲', 'fixed', 100, null, null, null, 30, false, '7天免費修補', 7, 5),
    ('美甲系列', '美甲', '粉雕/鑽飾', 'starting', 50, null, null, null, 30, false, '7天免費修補', 7, 6),
    ('美甲系列', '美甲', '卸甲重做', 'range', 200, null, 300, null, 30, false, '7天免費修補', 7, 7),
    ('美甲系列', '美甲', '卸甲保養', 'range', 480, null, 580, null, 60, false, '7天免費修補', 7, 8),

    -- 美甲 / 保養系列
    ('保養系列', '美甲', '手部基礎保養', 'fixed', 380, null, null, null, 30, false, null, null, 1),
    ('保養系列', '美甲', '手部深層保養', 'fixed', 680, null, null, null, 90, false, null, null, 2),
    ('保養系列', '美甲', '足部基礎保養', 'fixed', 580, null, null, null, 60, false, null, null, 3),
    ('保養系列', '美甲', '足部深層保養', 'fixed', 1280, null, null, null, 90, false, null, null, 4),

    -- 美容護膚課程（原價 / 體驗價）
    ('美容護膚課程', null, '玻尿酸保濕', 'trial', 1500, null, null, 999, 60, false, null, null, 1),
    ('美容護膚課程', null, '杏仁酸煥膚', 'trial', 1500, null, null, 999, 60, false, null, null, 2),
    ('美容護膚課程', null, '膠原緊緻', 'trial', 1500, null, null, 999, 60, false, null, null, 3),
    ('美容護膚課程', null, '美白水光微針', 'trial', 2500, null, null, 1500, 60, false, null, null, 4),
    ('美容護膚課程', null, '抗衰水光微針', 'trial', 2800, null, null, 1800, 60, false, null, null, 5),
    ('美容護膚課程', null, '藻針微晶煥膚', 'trial', 2500, null, null, 1800, 60, false, null, null, 6),
    ('美容護膚課程', null, '外泌體抗衰修復', 'trial', 3500, null, null, 2500, 60, false, null, null, 7),
    ('美容護膚課程', null, '臉部撥筋', 'trial', 1500, null, null, 999, 60, false, null, null, 8)
)
insert into public.services (
  shop_id, category_id, name, price_type,
  price, price_male, price_max, trial_price,
  duration_minutes, consult_first, aftercare_text, aftercare_days, sort_order
)
select
  shop.id, c.id, seed.name, seed.price_type,
  seed.price, seed.price_male, seed.price_max, seed.trial_price,
  seed.duration_minutes, seed.consult_first, seed.aftercare_text, seed.aftercare_days, seed.sort_order
from seed
cross join shop
join public.service_categories c
  on c.shop_id = shop.id
 and c.name = seed.cat_name
left join public.service_categories p
  on p.id = c.parent_id
where p.name is not distinct from seed.parent_name
  and not exists (
    select 1
    from public.services sv
    where sv.shop_id = shop.id
      and sv.category_id = c.id
      and sv.name = seed.name
  );

commit;
