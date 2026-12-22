-- 作品牆：作品特色、顯示價格覆寫、店家自訂標籤
-- 可重複執行（只新增缺少的欄位）

alter table if exists portfolio_items
  add column if not exists feature text,
  add column if not exists price_override text;

alter table if exists shops
  add column if not exists portfolio_custom_tags text[] not null default '{}'::text[];

comment on column portfolio_items.feature is '作品特色（短句，顯示於客人端作品卡名稱下方與作品詳情）';
comment on column portfolio_items.price_override is '顯示價格覆寫（選填文字，例如 NT$ 1,200 起；填寫時優先於對應服務價格）';
comment on column shops.portfolio_custom_tags is '店家自訂作品標籤（用於後台標籤多選與客人端作品篩選）';
