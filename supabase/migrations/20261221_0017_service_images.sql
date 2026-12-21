-- 服務分類與服務項目主圖：新增 image_url 欄位與 service-images Storage bucket（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行（需要 public schema 與 storage schema 權限）

begin;

-- 1. 分類與服務項目主圖欄位
alter table public.service_categories
  add column if not exists image_url text;

alter table public.services
  add column if not exists image_url text;

-- 2. Supabase Storage bucket：service-images（公開讀取、僅伺服器端 service role 上傳）
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'service-images',
  'service-images',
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
- service_categories.image_url / services.image_url：儲存分類與服務項目主圖的公開 URL（可為空）。
- Storage bucket「service-images」：公開讀取，客人端以 public URL 顯示；
  不建立 anon / authenticated 的寫入政策，僅由後台伺服器端 service role 上傳與刪除檔案。
- 前端上傳前會壓縮為最寬 1200px 的 JPEG（重新編碼去除 EXIF／GPS），單檔上限 2MB；
  伺服器端再次驗證 MIME、檔案大小與檔案內容格式。
*/
