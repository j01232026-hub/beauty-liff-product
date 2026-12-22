-- 補齊帑娜三層分類：半永久紋繡、美容護膚課程新增次分類並把現有服務歸入
-- 只新增次分類與更新 services.category_id，不改價格、時長、開關、排序、主圖
-- 可重複執行：已存在的次分類不重複建立，已歸類的服務不重複搬移

-- 1. 建立次分類（依大分類名稱找父層，已存在同名次分類則略過）
insert into public.service_categories (shop_id, parent_id, name, sort_order, is_active)
select root.shop_id, root.id, child.name, child.sort_order, true
from public.service_categories root
cross join (
  values
    ('眉毛', 1),
    ('唇', 2),
    ('眼線與髮際線', 3)
) as child(name, sort_order)
where root.parent_id is null
  and root.name = '半永久紋繡'
  and not exists (
    select 1
    from public.service_categories existing
    where existing.shop_id = root.shop_id
      and existing.parent_id = root.id
      and existing.name = child.name
  );

insert into public.service_categories (shop_id, parent_id, name, sort_order, is_active)
select root.shop_id, root.id, child.name, child.sort_order, true
from public.service_categories root
cross join (
  values
    ('基礎保養', 1),
    ('進階修復', 2)
) as child(name, sort_order)
where root.parent_id is null
  and root.name = '美容護膚課程'
  and not exists (
    select 1
    from public.service_categories existing
    where existing.shop_id = root.shop_id
      and existing.parent_id = root.id
      and existing.name = child.name
  );

-- 2. 以服務名稱關鍵字歸入次分類（只搬仍直接掛在大分類下的項目）
with mapping(root_name, child_name, keyword) as (
  values
    ('半永久紋繡', '眉毛', '仙霧'),
    ('半永久紋繡', '眉毛', '男士霧眉'),
    ('半永久紋繡', '眉毛', '野生'),
    ('半永久紋繡', '眉毛', '絲霧'),
    ('半永久紋繡', '眉毛', '轉色洗眉'),
    ('半永久紋繡', '唇', '桃花唇'),
    ('半永久紋繡', '唇', '花瓣唇'),
    ('半永久紋繡', '眼線與髮際線', '美睫線'),
    ('半永久紋繡', '眼線與髮際線', '美瞳線'),
    ('半永久紋繡', '眼線與髮際線', '魅惑眼霧'),
    ('半永久紋繡', '眼線與髮際線', '髮際線'),
    ('美容護膚課程', '基礎保養', '玻尿酸'),
    ('美容護膚課程', '基礎保養', '杏仁酸'),
    ('美容護膚課程', '基礎保養', '膠原'),
    ('美容護膚課程', '基礎保養', '臉部撥筋'),
    ('美容護膚課程', '進階修復', '美白水光微針'),
    ('美容護膚課程', '進階修復', '抗衰水光微針'),
    ('美容護膚課程', '進階修復', '藻針'),
    ('美容護膚課程', '進階修復', '外泌體')
)
update public.services s
set category_id = child.id
from public.service_categories root
join public.service_categories child
  on child.parent_id = root.id
 and child.shop_id = root.shop_id
join mapping m
  on m.root_name = root.name
 and m.child_name = child.name
where root.parent_id is null
  and s.shop_id = root.shop_id
  and s.category_id = root.id
  and s.name like '%' || m.keyword || '%';
