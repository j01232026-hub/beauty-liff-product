-- M2 行事曆相關資料表（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行

begin;

create extension if not exists pgcrypto;

-- 1. 店員每週固定班表
create table if not exists public.staff_working_hours (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  staff_id uuid not null references public.staff_members (id) on delete restrict,
  weekday int not null check (weekday between 0 and 6),
  start_time time not null,
  end_time time not null,
  is_working boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_staff_working_hours_shop_staff_weekday
    unique (shop_id, staff_id, weekday),
  constraint chk_staff_working_hours_time_range
    check (end_time > start_time)
);

create index if not exists idx_staff_working_hours_shop_id
  on public.staff_working_hours (shop_id);

-- 2. 店員可提供的服務（duration_minutes 為個人時長覆寫）
create table if not exists public.staff_services (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  staff_id uuid not null references public.staff_members (id) on delete restrict,
  service_id uuid not null references public.services (id) on delete restrict,
  duration_minutes int
    check (duration_minutes is null or (duration_minutes > 0 and duration_minutes % 30 = 0)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_staff_services_shop_staff_service
    unique (shop_id, staff_id, service_id)
);

create index if not exists idx_staff_services_shop_id
  on public.staff_services (shop_id);

-- 3. 預約紀錄
create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  staff_id uuid not null references public.staff_members (id) on delete restrict,
  customer_id uuid references public.customers (id) on delete restrict,
  service_id uuid references public.services (id) on delete restrict,
  customer_name text not null,
  customer_phone text,
  service_name text not null,
  price_snapshot int,
  duration_minutes int not null
    check (duration_minutes > 0 and duration_minutes % 30 = 0),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'confirmed'
    check (status in ('confirmed', 'cancelled', 'completed', 'no_show')),
  source text not null default 'manual'
    check (source in ('customer', 'manual')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_appointments_time_range
    check (ends_at > starts_at)
);

create index if not exists idx_appointments_shop_id
  on public.appointments (shop_id);
create index if not exists idx_appointments_staff_starts_at
  on public.appointments (staff_id, starts_at);

-- 4. 時段封鎖（staff_id 為空代表全店）
create table if not exists public.schedule_blocks (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  staff_id uuid references public.staff_members (id) on delete restrict,
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_schedule_blocks_time_range
    check (ends_at > starts_at)
);

create index if not exists idx_schedule_blocks_shop_id
  on public.schedule_blocks (shop_id);
create index if not exists idx_schedule_blocks_staff_starts_at
  on public.schedule_blocks (staff_id, starts_at);

-- 開啟 Row Level Security，暫不建立任何 policy（由後端以 service role 存取）
alter table public.staff_working_hours enable row level security;
alter table public.staff_services enable row level security;
alter table public.appointments enable row level security;
alter table public.schedule_blocks enable row level security;

-- 比照先前手動開放的方式，授權 service_role 存取
grant usage on schema public to service_role;
grant all privileges on table
  public.staff_working_hours,
  public.staff_services,
  public.appointments,
  public.schedule_blocks
  to service_role;
grant usage, select on all sequences in schema public to service_role;

-- 種子：帑娜店主週一至週日 10:00–19:00 班表（weekday 0=週日、1=週一 … 6=週六）
insert into public.staff_working_hours (
  shop_id,
  staff_id,
  weekday,
  start_time,
  end_time,
  is_working
)
select
  s.id,
  st.id,
  d.weekday,
  time '10:00',
  time '19:00',
  true
from public.shops s
join public.staff_members st
  on st.shop_id = s.id
 and st.display_name = '店主'
cross join generate_series(0, 6) as d(weekday)
where s.slug = 'nuna'
on conflict (shop_id, staff_id, weekday) do nothing;

-- 種子：把帑娜目前全部啟用服務指派給店主（不覆寫個人時長）
insert into public.staff_services (
  shop_id,
  staff_id,
  service_id,
  duration_minutes
)
select
  s.id,
  st.id,
  sv.id,
  null
from public.shops s
join public.staff_members st
  on st.shop_id = s.id
 and st.display_name = '店主'
join public.services sv
  on sv.shop_id = s.id
 and sv.is_active = true
where s.slug = 'nuna'
on conflict (shop_id, staff_id, service_id) do nothing;

commit;

/*
資料表用途：
- staff_working_hours：店員每週固定班表，每位店員每個星期幾一筆（unique shop_id + staff_id + weekday），記錄上下班時間與是否上班；公休由店家設定或後台調整。
- staff_services：店員可承接的服務項目對應表，可選擇以 duration_minutes 覆寫該店員服務此項目的時長（需為 30 分鐘倍數）。
- appointments：預約紀錄，含服務名稱與價格快照、起訖時間、狀態（confirmed／cancelled／completed／no_show）與來源（customer／manual）；customer_id、service_id 可空以保留已刪除或非會員客人的預約。
- schedule_blocks：時段封鎖（店休、請假、進修等），staff_id 為空表示全店封鎖；起訖時間需符合 ends_at > starts_at。
*/
