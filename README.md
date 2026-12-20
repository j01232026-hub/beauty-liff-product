# 帑娜美學 NUNA STUDIO — LIFF 預約系統

小型美業線上預約系統的前端專案骨架，使用 Next.js（App Router）+ TypeScript，預計部署於 Vercel，資料庫將使用 Supabase。

目前階段僅包含首頁佔位頁與健康檢查 API，尚未串接 Supabase、登入或預約功能。

## 本機啟動

```bash
npm install
npm run dev
```

開啟 http://localhost:3000 即可看到首頁；健康檢查位於 http://localhost:3000/api/health 。

常用指令：

- `npm run dev`：啟動開發伺服器
- `npm run build`：建置生產版本
- `npm run start`：啟動建置後的伺服器
- `npm run lint`：執行 ESLint

## 環境變數

複製 `.env.example` 為 `.env.local` 後填入實際值（`.env.local` 不會被提交到版本庫）。目前程式尚未使用這些變數，僅先預留。

## Supabase 設定

資料庫結構 SQL 位於 `supabase/migrations/20261220_0001_foundation.sql`，目前尚未由程式自動執行，需手動套用：

1. 登入 Supabase，建立一個新專案（設定專案名稱、資料庫密碼與地區）。
2. 進入專案後，在左側選單開啟 **SQL Editor**，新增查詢。
3. 將 `supabase/migrations/20261220_0001_foundation.sql` 完整內容貼上並執行，確認五張表（`shops`、`staff_members`、`customers`、`service_categories`、`services`）建立成功。
4. 在 **Project Settings → API** 取得 Project URL、anon key、service role key。
5. 在本機建立 `.env.local`（可從 `.env.example` 複製），填入：
   - `NEXT_PUBLIC_SUPABASE_URL`：Project URL
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`：anon key
   - `SUPABASE_SERVICE_ROLE_KEY`：service role key（僅限伺服器端使用，切勿外洩或加上 `NEXT_PUBLIC_` 前綴）
6. 到 Vercel 專案的 **Settings → Environment Variables**，加入上述三個同名變數並填入實際值（依需求選擇 Production／Preview／Development 環境），之後重新部署即會生效。

## 部署到 Vercel（概要）

1. 將此專案推送到你自己的 GitHub 儲存庫。
2. 在 Vercel 匯入該 GitHub 儲存庫，Framework Preset 會自動辨識為 Next.js，建置指令維持 `npm run build`。
3. 在 Vercel 專案的 Environment Variables 設定 `.env.example` 中列出的變數。
4. 部署完成後，可透過 `/api/health` 確認服務正常。
