-- 商品陳列與庫存（可重複執行）
-- 包含：products、product_stock_logs、結帳商品關聯、店家商品模式、首頁商品開關、帑娜示範商品

begin;

create extension if not exists pgcrypto;

-- 1. 店家商品模式與首頁瀑布流商品開關
-- product_mode：inventory（庫存模式）／simple（簡單模式，只記售出不扣數量）／off（關閉商品）
alter table public.shops
  add column if not exists product_mode text not null default 'inventory',
  add column if not exists product_wall_enabled boolean not null default true;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chk_shops_product_mode'
  ) then
    alter table public.shops
      add constraint chk_shops_product_mode
      check (product_mode in ('inventory', 'simple', 'off'));
  end if;
end $$;

comment on column public.shops.product_mode is
  '商品模式：inventory 庫存模式／simple 簡單模式（只記售出不扣數量）／off 關閉商品';
comment on column public.shops.product_wall_enabled is
  '客人首頁瀑布流是否插入商品卡';

-- 2. 商品
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  name text not null,
  price int not null check (price >= 0),
  cost int check (cost is null or cost >= 0),
  image_url text,
  description text,
  stock_quantity int not null default 0 check (stock_quantity >= 0),
  low_stock_threshold int not null default 3 check (low_stock_threshold >= 0),
  is_active boolean not null default true,
  sort_order int not null default 0,
  sold_count int not null default 0 check (sold_count >= 0),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_products_shop_id
  on public.products (shop_id);
create index if not exists idx_products_shop_active_sort
  on public.products (shop_id, is_active, sort_order);

comment on table public.products is '商品資料（售價、成本、照片、說明、庫存、低庫存門檻、上架與排序）';
comment on column public.products.is_demo is '是否為示範商品（可刪除）';
comment on column public.products.sold_count is '累計售出數量（簡單模式不扣庫存，仍記售出）';

-- 3. 庫存調整紀錄
create table if not exists public.product_stock_logs (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  product_id uuid not null references public.products (id) on delete cascade,
  change_qty int not null,
  balance_after int not null check (balance_after >= 0),
  reason text not null
    check (reason in ('restock', 'stocktake', 'sale', 'void_return', 'adjust')),
  note text,
  operator text not null default 'admin',
  checkout_id uuid references public.checkouts (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_product_stock_logs_shop_id
  on public.product_stock_logs (shop_id);
create index if not exists idx_product_stock_logs_product_id
  on public.product_stock_logs (product_id, created_at desc);
create index if not exists idx_product_stock_logs_checkout_id
  on public.product_stock_logs (checkout_id);

comment on table public.product_stock_logs is
  '商品庫存異動紀錄：進貨 restock／盤點 stocktake／售出 sale／作廢回補 void_return／其他調整 adjust，含操作者與原因';

-- 4. 結帳商品關聯與庫存不足覆寫紀錄
alter table public.checkout_items
  add column if not exists product_id uuid references public.products (id) on delete set null;

alter table public.checkouts
  add column if not exists inventory_override boolean not null default false,
  add column if not exists inventory_override_note text;

comment on column public.checkout_items.product_id is
  '商品項目對應的 products.id（商品刪除後保留結帳歷史）';
comment on column public.checkouts.inventory_override is
  '結帳時是否因庫存不足由管理員覆寫';
comment on column public.checkouts.inventory_override_note is
  '庫存不足覆寫原因與明細';

-- 5. Storage bucket：商品照片（公開讀取，僅伺服器端 service role 上傳）
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 6. RLS 與 service_role 權限
alter table public.products enable row level security;
alter table public.product_stock_logs enable row level security;

grant usage on schema public to service_role;
grant all privileges on table
  public.products,
  public.product_stock_logs
  to service_role;

-- 7. 帑娜示範商品（僅在尚未有示範商品時插入一次；標示 is_demo 可刪）
insert into public.products (
  shop_id, name, price, cost, description, stock_quantity,
  low_stock_threshold, is_active, sort_order, is_demo
)
select
  s.id,
  v.name,
  v.price,
  v.cost,
  v.description,
  v.stock_quantity,
  3,
  true,
  v.sort_order,
  true
from public.shops s
cross join (
  values
    (
      '保濕精華液',
      1280,
      620,
      '術後保濕修護，早晚使用，維持肌膚穩定水潤。',
      12,
      1
    ),
    (
      '修護面膜',
      680,
      320,
      '密集修護面膜，舒緩乾燥與泛紅，敷後輕拍吸收。',
      3,
      2
    ),
    (
      '防曬隔離霜',
      920,
      480,
      '日常防曬隔離，清爽不黏膩，妝前打底也適合。',
      0,
      3
    )
) as v(name, price, cost, description, stock_quantity, sort_order)
where s.is_active = true
  and s.name like '帑娜%'
  and not exists (
    select 1
    from public.products p
    where p.shop_id = s.id
      and p.is_demo = true
  );

commit;

/*
用途：
- shops.product_mode：店家商品模式（庫存模式／簡單模式／關閉商品）。
- shops.product_wall_enabled：客人首頁瀑布流是否插入商品卡。
- products：商品主檔；stock_quantity 為現有庫存，low_stock_threshold 預設 3，
  is_demo 標記示範商品（帑娜示範三筆：保濕精華液 1280／庫存 12、修護面膜 680／庫存 3、
  防曬隔離霜 920／庫存 0）。
- product_stock_logs：每次庫存異動（進貨、盤點、售出、作廢回補、調整）皆寫入一筆，
  記錄操作者與原因，結帳售出／作廢回補另關聯 checkout_id。
- checkout_items.product_id：結帳商品項目對應商品。
- checkouts.inventory_override／inventory_override_note：庫存不足時管理員覆寫結帳的紀錄。
- Storage bucket「product-images」：商品照片公開讀取，由後台伺服器端 service role 上傳與刪除。
*/
