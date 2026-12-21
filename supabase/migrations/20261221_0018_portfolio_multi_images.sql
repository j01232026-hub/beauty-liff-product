-- 作品牆多圖：portfolio_items 新增 images（jsonb 陣列）與 cover_index（代表圖序號），可重複執行
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行

begin;

-- 1. 多圖欄位：images 每張為 { url, width, height }；cover_index 預設 0
alter table public.portfolio_items
  add column if not exists images jsonb not null default '[]'::jsonb;

alter table public.portfolio_items
  add column if not exists cover_index integer not null default 0;

-- 2. 舊資料回填：images 不是陣列或為空時，把現有 image_url / width / height 轉成第一張
update public.portfolio_items
set images = jsonb_build_array(
  jsonb_build_object(
    'url', image_url,
    'width', width,
    'height', height
  )
)
where image_url is not null
  and image_url <> ''
  and (
    jsonb_typeof(images) is distinct from 'array'
    or jsonb_array_length(images) = 0
  );

-- 3. 代表圖序號超出範圍時歸零
update public.portfolio_items
set cover_index = 0
where images is not null
  and jsonb_typeof(images) = 'array'
  and jsonb_array_length(images) > 0
  and (cover_index is null or cover_index < 0 or cover_index >= jsonb_array_length(images));

-- 4. 確保 image_url（首頁瀑布流沿用的代表圖網址）與 width / height 和代表圖同步
update public.portfolio_items
set
  image_url = coalesce(
    nullif(images -> cover_index ->> 'url', ''),
    image_url
  ),
  width = coalesce(
    nullif((images -> cover_index ->> 'width')::int, 0),
    width
  ),
  height = coalesce(
    nullif((images -> cover_index ->> 'height')::int, 0),
    height
  )
where jsonb_typeof(images) = 'array'
  and jsonb_array_length(images) > 0
  and cover_index >= 0
  and cover_index < jsonb_array_length(images);

commit;

/*
說明：
- images 為 JSON 陣列，每張照片格式：{ "url": "...", "width": 1200, "height": 900 }。
- cover_index 為代表圖在 images 的索引（從 0 開始）；後台可指定任一張為代表圖。
- image_url / width / height 保留並即時同步為代表圖網址與原比例，首頁瀑布流不需改讀取方式。
- 重複執行不會覆蓋已有多圖資料：只在 images 為空時回填，並只修正超界的 cover_index 與同步代表圖欄位。
*/
