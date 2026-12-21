# 專案進度（beauty-liff-product）

> 每次完成階段性需求時同步更新此檔。

## 已完成里程碑

### M6 作品集
- 作品上傳、作品牆瀑布流（JS 兩欄交錯分配）、心中山/店家作品展示。

### M7 通知與行銷功能
- **第一步：Email 通知**
  - Resend 寄信、`notifications` 通知表、Cron 排程、店家通知開關。
  - Email 範本改為示範版共用外殼（`renderLayout`）。
- **第二步：回客清單**
  - 回客名單、聯絡紀錄、權益到期提醒。
  - 修正桌機按鈕與複製行為。
- **第三步：旺季模式訂金**
  - 店家旺季日期設定、訂金制度與訂金核對頁。
  - 預約成功頁訂金版、末五碼回填、我的預約訂金狀態與取消規則。
  - 旺季訂金通知信、行事曆訂金標籤、逾時 Cron、結帳訂金折抵與作廢保留。
- **第四步：候補名單**
  - `waitlist_entries`、店家候補認領期限設定（`shops.waitlist_claim_hours`）。
  - 預約頁額滿時段「候補」入口、候補登記頁、我的候補區塊。
  - 取消／後台取消／訂金逾時／刪除卡位時自動釋出並通知第一位候補。
  - 認領保留占用時段（預約頁不可約走、行事曆顯示「候補認領中」）。
  - 認領頁、認領建立正式預約（旺季沿用訂金流程）、候補通知信（不受安靜時段限制）。
  - 後台 `/admin/waitlist` 候補名單、卡片操作與導覽數量標籤。
  - Cron 逾時掃描：offered 逾期轉 expired 並釋出下一位、waiting 過期轉 expired。
  - **修正：候補改為鎖定固定時段**
    - 候補頁移除「最早可開始／最晚可開始」下拉，改為顯示固定時段（所選開始時間＋服務時長）。
    - `waitlist_entries` 新增 `desired_start` / `desired_end`（另保留 `offered_released_start` / `offered_released_end` 記錄原始釋出空檔）；舊資料透過 migration 回填，舊版頁面傳來的 `earliestStart` / `latestStart` 參數仍相容處理。
    - 釋出比對改為空檔必須「完整涵蓋」候補的 `desired_start–desired_end`；部分涵蓋不通知。
    - 認領成功建立的預約即為該固定時段，旺季接既有訂金流程。
  - **修正：候補認領錯誤與防重複**
    - 修正認領衝突檢查把自己這筆 offered 候補保留占用算進衝突的問題（衝突檢查排除本筆候補 id）。
    - 認領流程：驗證 token 與期限 → 檢查其他預約／卡時段／其他候補占用（排除自己）→ 原子鎖定 → 建立正式預約 → 寫回 `claimed_appointment_id`；重複點擊／重複送出僅建立一筆。
    - 時段真的被他人約走時，候補標記 `expired` 並通知下一位，顯示「這個時段已被預約，候補已結束」。
    - 認領頁時間顯示補上結束時間（例如 `12/22 14:00–14:30`）。
    - 新增 `waitlist_entries.claimed_appointment_id` 記錄認領建立的正式預約。
  - **修正：候補認領錯誤分類與實測問題**
    - 查明 2026-12-22 14:00–14:30 認領衝突來源：既有示範預約「示範客人阿婷／仙霧眉／店主 14:00–16:00」狀態 confirmed（note：示範資料，可整批刪除）與候補固定時段重疊；無卡時段、無其他 offered 保留；候補本身的 desired_start/desired_end 與 offered_start/offered_ends_at 一致（14:00–14:30）。
    - 衝突檢查改為回傳明確結果（占用原因／查詢錯誤），查詢或系統錯誤不再當成時段占用，保留候補 offered 並寫入 log。
    - `createBookingAction` 區分「其他有效占用」與「非占用不可預約／系統錯誤」，只有有效占用才讓候補 expired 並通知下一位；其他錯誤一律還原 offered 並記錄錯誤原因。
    - 通知下一位候補前也先檢查固定時段確實無其他有效占用。
    - 認領頁時間顯示補上結束時間；重複點擊／重複送出維持冪等只建立一筆預約。
    - 已將測試候補還原為 offered 並延長認領期限至 2026-12-22 13:30，另提供一鍵還原 SQL：`supabase/manual/restore_waitlist_claim_20261222.sql`。
    - 已用同一流程端到端驗證：登記候補（固定時段顯示）→ 取消同時段預約 → 產生 waitlist_offer 通知（sent）→ 認領成功 → 建立正式預約（旺季訂金 pending）→ 行事曆預約紀錄（測試資料已清理）。

## Migration 清單（最新）
- `supabase/migrations/20261221_0014_waitlist.sql`：候補表、店家候補期限、通知類型與示範種子。
- `supabase/migrations/20261221_0015_waitlist_fixed_slot.sql`：候補固定時段欄位、舊資料回填與原始釋出區間欄位（可重複執行）。
- `supabase/migrations/20261221_0016_waitlist_claim_fix.sql`：候補認領建立的正式預約關聯欄位（`claimed_appointment_id`，可重複執行）。

## 目前狀態
- 候補固定時段與認領錯誤修正已完成，通過 `npm run lint`、`npm run build`。
