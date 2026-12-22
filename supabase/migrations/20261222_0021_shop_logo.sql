-- 店家 Logo：來源欄位、內建 Logo 設計編號與舊資料相容（可重複執行）
-- 可整份貼到 Supabase Dashboard 的 SQL Editor 執行

begin;

-- logo_source：none（未設定／顯示店名首字色塊）／custom（自己上傳，網址存 logo_url）／builtin（內建設計）
-- logo_builtin：內建 Logo 設計編號「配色:圖案」，例如 milk-tea:lotus、sage:lashes；不複製圖片
-- logo_url：沿用既有欄位存自己上傳的公開 URL 或舊資料網址
alter table public.shops
  add column if not exists logo_source text not null default 'none',
  add column if not exists logo_builtin text;

comment on column public.shops.logo_source is
  '店家 Logo 來源：none（未設定）／custom（自己上傳，網址存 logo_url）／builtin（內建設計，編號存 logo_builtin）';
comment on column public.shops.logo_builtin is
  '內建 Logo 設計編號：配色:圖案，例如 milk-tea:lotus、sage:profile、rose:lashes、mist:butterfly';

-- 舊資料相容：原本已填過的 logo_url 視為自己上傳／自訂 Logo，不覆蓋已明確設定為 builtin 的資料
update public.shops
set logo_source = 'custom'
where logo_source = 'none'
  and logo_builtin is null
  and logo_url is not null
  and btrim(logo_url) <> '';

commit;

/*
用途：
- 店家設定 Logo 改為「自己上傳」或「內建設計（20 種：4 配色 × 5 圖案）」二選一，
  可移除回到店名首字色塊；上傳沿用 service-images Storage bucket 與服務主圖上傳驗證。
- 內建 Logo 使用 public/logos/{milk-tea,sage,rose,mist}/logo{1..5}-{pattern}.png，
  資料庫只存設計編號（logo_builtin），不複製圖片。
- 換主題配色時，內建 Logo 由後台設定自動改存新配色＋同圖案編號；自己上傳的 logo_url 不動。
- hero_image_url 與 line_oa_url 欄位保留不刪，既有資料維持原樣；設定頁不再提供編輯，
  舊版表單送出的參數會被忽略、不報錯。
*/
