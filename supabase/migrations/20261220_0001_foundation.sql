-- 帑娜美學 NUNA STUDIO — 基礎資料表結構
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行

-- 提供 gen_random_uuid()
create extension if not exists pgcrypto;

-- 1. 店家
create table if not exists public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  phone text,
  address text,
  open_time time,
  close_time time,
  closed_weekdays int[] not null default '{}',
  theme_color text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. 店員
create table if not exists public.staff_members (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  display_name text not null,
  line_user_id text,
  is_service_provider boolean not null default true,
  permissions jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_staff_members_shop_id on public.staff_members (shop_id);

-- 3. 客人
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  name text not null,
  phone text,
  email text,
  line_user_id text,
  line_display_name text,
  tags text[] not null default '{}',
  note text,
  marketing_opt_in boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_customers_shop_id on public.customers (shop_id);
create unique index if not exists uq_customers_shop_id_phone
  on public.customers (shop_id, phone)
  where phone is not null;

-- 4. 服務分類（三層共用一張表）
create table if not exists public.service_categories (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  parent_id uuid references public.service_categories (id) on delete restrict,
  name text not null,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_service_categories_shop_id on public.service_categories (shop_id);

-- 5. 服務項目
create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  category_id uuid not null references public.service_categories (id) on delete restrict,
  name text not null,
  description text,
  price_type text not null
    check (price_type in ('fixed', 'dual', 'starting', 'range', 'trial', 'quote')),
  price int,
  price_male int,
  price_max int,
  trial_price int,
  duration_minutes int not null
    check (duration_minutes > 0 and duration_minutes % 30 = 0),
  deposit_amount int,
  is_displayed boolean not null default true,
  is_bookable boolean not null default true,
  consult_first boolean not null default false,
  aftercare_text text,
  aftercare_days int,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_services_shop_id on public.services (shop_id);

-- 開啟 Row Level Security，暫不建立任何 policy（之後由後端以 service role 存取）
alter table public.customers enable row level security;
alter table public.services enable row level security;
alter table public.service_categories enable row level security;
alter table public.shops enable row level security;
alter table public.staff_members enable row level security;

/*
資料表用途：
- shops：店家基本資料（名稱、網址代稱、聯絡方式、營業時間、公休日、主題色、啟用狀態）。
- staff_members：各店家的店員帳號資料，含是否接客、LINE 綁定與權限開關。
- customers：各店家的客人資料，含聯絡方式、LINE 資訊、標籤、備註與行銷同意狀態；同店電話不可重複（電話有值時）。
- service_categories：服務分類，三層分類共用此表，以 parent_id 建立上下層關係。
- services：各店家提供的服務項目，含價格型態與金額、時長（30 分鐘倍數）、訂金、顯示／可預約／需先諮詢開關與術後照護資訊。
*/
