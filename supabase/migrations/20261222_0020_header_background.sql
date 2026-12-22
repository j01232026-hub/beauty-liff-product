-- 首頁表頭背景：店家設定欄位與 shop-assets Storage bucket（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行（需要 public schema 與 storage schema 權限）

begin;

-- 1. 店家表頭背景設定
-- header_bg_enabled：是否顯示表頭背景（預設開啟）
-- header_bg_source：來源 builtin（內建背景）／custom（自己上傳）／off（關閉）
-- header_bg_builtin：內建背景編號（milk-tea／sage／rose／mist），只存編號不存圖片路徑
-- header_bg_image_url：自己上傳的背景圖公開 URL（可為空）
alter table public.shops
  add column if not exists header_bg_enabled boolean not null default true,
  add column if not exists header_bg_source text not null default 'builtin',
  add column if not exists header_bg_builtin text not null default 'milk-tea',
  add column if not exists header_bg_image_url text;

comment on column public.shops.header_bg_source is
  '首頁表頭背景來源：builtin（內建）／custom（自己上傳）／off（關閉）';
comment on column public.shops.header_bg_builtin is
  '首頁內建表頭背景編號：milk-tea／sage／rose／mist';

-- 2. Supabase Storage bucket：shop-assets（公開讀取、僅伺服器端 service role 上傳）
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'shop-assets',
  'shop-assets',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

commit;

/*
用途：
- shops.header_bg_enabled／header_bg_source／header_bg_builtin／header_bg_image_url：
  控制客人首頁表頭（Logo＋店名那一條）背景；分類膠囊區與瀑布流不受影響。
- 內建背景使用 public/banners/banner-{milk-tea,sage,rose,mist}.jpg，
  依店家目前主題配色自動對應，資料庫只存背景編號。
- Storage bucket「shop-assets」：公開讀取，前台以 public URL 顯示；
  不建立 anon / authenticated 寫入政策，僅由後台伺服器端 service role 上傳與刪除檔案。
- 自己上傳的圖片由前端裁切成 4:1、壓縮至寬 1500px 的 JPEG（重新編碼去除 EXIF／GPS），
  單檔上限 2MB；伺服器端再次驗證格式、尺寸、比例與檔案大小。
*/
