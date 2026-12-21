-- M6 作品牆：作品資料表與 Storage bucket（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行（需要 public schema 與 storage schema 權限）
-- 若 SQL Editor 無法建立 storage bucket，請改以 Dashboard → Storage 手動建立：
--   bucket 名稱：portfolio
--   Public bucket：開啟（公開讀取）
--   File size limit：2 MB
--   Allowed MIME types：image/jpeg, image/png, image/webp
--   不建立任何 anon / authenticated 的 upload 政策，僅由伺服器端 service role 上傳

begin;

create extension if not exists pgcrypto;

-- 1. 作品資料表
create table if not exists public.portfolio_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  staff_id uuid references public.staff_members (id) on delete set null,
  service_id uuid references public.services (id) on delete set null,
  category_id uuid references public.service_categories (id) on delete set null,
  title text,
  description text,
  image_url text not null,
  width int not null check (width > 0),
  height int not null check (height > 0),
  tags text[] not null default '{}',
  consent boolean not null default false,
  is_published boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_portfolio_items_shop_id
  on public.portfolio_items (shop_id);

-- 開啟 Row Level Security，不建立任何公開 policy（僅後端 service role 存取）
alter table public.portfolio_items enable row level security;

grant usage on schema public to service_role;
grant all privileges on table public.portfolio_items to service_role;
grant usage, select on all sequences in schema public to service_role;

-- 2. Supabase Storage bucket：portfolio（公開讀取、僅伺服器端上傳）
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'portfolio',
  'portfolio',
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
資料表用途：
- portfolio_items：作品牆照片，記錄圖片 URL、原始比例（width / height，客人端瀑布流依比例顯示）、
  可選的對應服務（service_id）、分類（category_id，儲存所對應的根分類）、美容師（staff_id）、
  標題、描述、標籤（text[]）、同意公開（consent，預設 false）、發布狀態（is_published，預設 true）與排序。
- 客人端只顯示 consent = true 且 is_published = true 的作品。
- Storage bucket「portfolio」為公開讀取（透過 public URL），未建立任何寫入 policy，
  因此 anon / authenticated 無法上傳，只有伺服器端 service role 可上傳與刪除檔案。
*/
