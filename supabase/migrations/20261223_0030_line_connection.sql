-- 店家 LINE 連線設定：官方帳號 ID（@開頭）與 Messaging API Access Token 密文
-- 可重複執行

alter table public.shops
  add column if not exists line_oa_id text;

alter table public.shops
  add column if not exists line_messaging_token_enc text;

comment on column public.shops.line_oa_id is
  'LINE 官方帳號 ID（@開頭），用於客人端先諮詢開啟 https://line.me/R/oaMessage/{OA_ID}/?{預填文字}';

comment on column public.shops.line_messaging_token_enc is
  'LINE Messaging API Channel Access Token（AES-256-GCM 加密密文，僅後端解密使用，絕不回傳客人端）';
