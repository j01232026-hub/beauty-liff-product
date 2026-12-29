-- 平台最高管理員開通層：店家 LINE 憑證加密欄位、一次性開通金鑰、店家管理員
-- 可整份重複執行（idempotent）

alter table public.shops
  add column if not exists line_channel_secret_enc text;
alter table public.shops
  add column if not exists line_liff_id_enc text;
alter table public.shops
  add column if not exists owner_email text;
alter table public.shops
  add column if not exists owner_line_user_id text;
alter table public.shops
  add column if not exists owner_line_name text;
alter table public.shops
  add column if not exists setup_completed boolean not null default true;
alter table public.shops
  add column if not exists onboarding_status text not null default 'active';
alter table public.shops
  add column if not exists onboarded_at timestamptz;

comment on column public.shops.line_channel_secret_enc is
  'LINE Channel Secret（AES-256-GCM 加密密文，僅後端使用）';
comment on column public.shops.line_liff_id_enc is
  'LINE LIFF ID（AES-256-GCM 加密密文）';
comment on column public.shops.owner_email is
  '平台開通時填寫的店家管理員收件 Email（寄送一次性金鑰）';
comment on column public.shops.setup_completed is
  '新店家是否已完成首次後台店家資料填寫（舊店家預設 true）';
comment on column public.shops.onboarding_status is
  '平台開通狀態：active / pending_profile / key_verified';

-- 一次性開通金鑰（只存 SHA-256 雜湊，明文僅於建立當下寄信與顯示一次）
create table if not exists public.shop_activation_keys (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  key_hash text not null unique,
  recipient_email text not null,
  status text not null default 'issued'
    check (status in ('issued', 'used', 'revoked', 'expired')),
  expires_at timestamptz not null default (now() + interval '7 days'),
  used_at timestamptz,
  used_by_line_user_id text,
  created_by text,
  created_at timestamptz not null default now()
);

create index if not exists idx_shop_activation_keys_shop_id
  on public.shop_activation_keys (shop_id);
create index if not exists idx_shop_activation_keys_shop_status
  on public.shop_activation_keys (shop_id, status);

-- 店家管理員（LINE 開通完成後建立擁有者身分）
create table if not exists public.shop_admins (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  line_user_id text not null,
  display_name text,
  email text,
  role text not null default 'owner' check (role in ('owner', 'staff')),
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_id, line_user_id)
);

create index if not exists idx_shop_admins_shop_id
  on public.shop_admins (shop_id);

alter table public.shop_activation_keys enable row level security;
alter table public.shop_admins enable row level security;

-- 舊店家（已有資料者）標記為已完成首次設定
update public.shops
set setup_completed = true,
    onboarding_status = 'active'
where setup_completed is null;
