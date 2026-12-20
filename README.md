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

## 部署到 Vercel（概要）

1. 將此專案推送到你自己的 GitHub 儲存庫。
2. 在 Vercel 匯入該 GitHub 儲存庫，Framework Preset 會自動辨識為 Next.js，建置指令維持 `npm run build`。
3. 在 Vercel 專案的 Environment Variables 設定 `.env.example` 中列出的變數。
4. 部署完成後，可透過 `/api/health` 確認服務正常。
