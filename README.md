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

## Email 通知與 Supabase Cron

Email 通知（預約確認信、前一天／前 2 小時提醒信、取消／改期信、結帳售後與錢包異動合併信、錢包異動信）由 Resend 寄送，待寄佇列存於 `notifications` 表，不需要 `vercel.json` 的 Vercel Cron（Hobby 方案限制）。排程改由 Supabase Cron 每 15 分鐘呼叫 `/api/cron/notifications`。

### 1. 套用 migration

在 Supabase **SQL Editor** 執行 `supabase/migrations/20261221_0011_notifications.sql`（可重複執行），會建立 `notifications` 表、店家通知開關與 `shops.contact_email` 欄位，並嘗試啟用 `pg_cron`、`pg_net`。檔案末尾附 `cron.schedule` 範例，網址與 secret 皆為佔位字串，請勿把真實 secret 寫進 migration 或版本庫。

### 2. 設定環境變數

在 Vercel（或本機 `.env.local`）設定：

- `RESEND_API_KEY`：Resend API 金鑰（未設定時通知仍會排入並維持 `pending`，端點回報「未設定寄信」，設定後下一次排程會自動補寄未過期的通知）
- `EMAIL_FROM`：寄件地址（例如 `noreply@your-domain.com` 或 `帑娜美學 <noreply@your-domain.com>`）；寄件者顯示名稱會自動使用各店家的 `shops.name`，地址取自此變數，方便多店共用同一寄信網域
- `CRON_SECRET`：呼叫 `/api/cron/notifications` 的驗證密鑰（Header：`Authorization: Bearer <CRON_SECRET>`）
- `NEXT_PUBLIC_APP_URL`：網站對外網址（例如 `https://beauty-liff-product.vercel.app`），信件內所有連結的唯一來源；**正式／預覽環境必須設定**，未設定或設成 localhost 時通知會保留 `pending` 並在 `error` 記錄原因，不寄出壞連結。只有本機 `development` 未設定時才會使用 `http://localhost:3000`
- 店家設定中的「聯絡 Email」會作為信件 `Reply-To`（留空則不設定）

### 3. Supabase Dashboard → Integrations → Cron 設定步驟

1. 登入 Supabase Dashboard，進入專案，左側選單找到 **Integrations**，開啟 **Cron**（若尚未啟用，先啟用 Cron 整合）。
2. 點選 **Create job**（或新增排程）。
3. 名稱填寫例如 `send-notifications-every-15-min`。
4. 排程（Schedule）選擇自訂 Cron 表達式，填入 `*/15 * * * *`（每 15 分鐘）。
5. 請求方式選 **POST**（端點同時支援 GET／POST）。
6. URL 填入 `https://<你的網站網域>/api/cron/notifications`。
7. Headers 新增 `Authorization`，值為 `Bearer <你的 CRON_SECRET>`；`Content-Type` 可設 `application/json`。
8. Body 可留空或填 `{}`，儲存並啟用排程。
9. 也可以改在 SQL Editor 使用 migration 末尾附的 `cron.schedule` 範例，將佔位字串換成實際網址與 secret 後執行（建議以 Supabase Vault 保存 secret）。

### 4. 手動驗證端點

```bash
curl -X POST https://<你的網站網域>/api/cron/notifications \
  -H "Authorization: Bearer <你的 CRON_SECRET>" \
  -H "Content-Type: application/json" \
  -d "{}"
```

- 未設定 `CRON_SECRET` 會回傳 500；secret 錯誤回傳 401。
- 未設定 Resend 金鑰時回傳 200 與 `message: "未設定寄信"`，通知維持 `pending`。
- 重複呼叫端點不會重複寄信：寄送前會以原子更新把 `status` 從 `pending` 改為 `sending`，寄完改 `sent`；失敗改 `failed` 並記錄 `attempts`，最多重試 3 次。

## 部署到 Vercel（概要）

1. 將此專案推送到你自己的 GitHub 儲存庫。
2. 在 Vercel 匯入該 GitHub 儲存庫，Framework Preset 會自動辨識為 Next.js，建置指令維持 `npm run build`。
3. 在 Vercel 專案的 Environment Variables 設定 `.env.example` 中列出的變數。
4. 部署完成後，可透過 `/api/health` 確認服務正常。
