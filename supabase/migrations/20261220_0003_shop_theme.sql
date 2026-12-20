-- 店家品牌與主題設定（可重複執行）
-- shops 表已有：name、phone、address、open_time、close_time、closed_weekdays、theme_color
-- 這裡只補缺少的欄位，不重建資料表；theme_color 作為主題主色

alter table public.shops
  alter column theme_color set default '#4a372f';

alter table public.shops
  add column if not exists name_en text,
  add column if not exists accent_color text not null default '#c48f88',
  add column if not exists background_color text not null default '#faf6f2',
  add column if not exists category_colors text[] not null default array['#e3c4bd', '#c9a26b', '#a8b99a', '#b3a0c0', '#cbb49a'],
  add column if not exists logo_url text,
  add column if not exists hero_image_url text,
  add column if not exists line_oa_url text,
  add column if not exists messenger_url text;

-- 既有店家（帑娜）帶入目前預設主題與英文副標，維持現有畫面
update public.shops
set
  theme_color = coalesce(theme_color, '#4a372f'),
  name_en = coalesce(name_en, 'NUNA STUDIO'),
  accent_color = coalesce(accent_color, '#c48f88'),
  background_color = coalesce(background_color, '#faf6f2'),
  updated_at = now()
where slug = 'nuna';

-- 店名與英文副標拆分為兩個欄位（原本合併寫在 name）
update public.shops
set name = '帑娜美學'
where slug = 'nuna'
  and name = '帑娜美學 NUNA STUDIO';
