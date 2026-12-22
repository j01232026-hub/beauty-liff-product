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

  - **效能修正：預約送出**
    - 先量測再優化（本機 dev + 正式 Supabase，remote DB 單次 roundtrip 約 140–180ms）。
    - **基線（優化前）**
      - `createBookingAction` 一般預約總計 3316ms：shop 198、service 176、staff_services 166、staff_members 180、working_hours 183、waitlist_holds 504、conflict_check 161、customer_upsert 288、peak_config 146、appointment_insert 181、wallet_deposit 0、notifications_email 1133、revalidate 0；阻塞查詢約 22 次。
      - 旺季預約總計 3113ms：notifications_email 1140、customer_upsert 306、shop 184、service 180、staff_services 156、staff_members 143、working_hours 165、waitlist_holds 190、conflict_check 165、peak_config 157、appointment_insert 161、wallet_deposit 165。
      - 候補認領總計 3960ms：entry_validate 185、conflict_check 520、customer_lookup 159、claim_lock 364、create_booking_action 2595（內含 notifications_email 1004、customer_upsert 281、waitlist_holds 154 等）、save_claimed_appointment 137、revalidate 0；阻塞查詢約 29 次。
      - 最慢兩步：`createBookingAction` 為 **notifications_email 1133ms**、**waitlist_holds 504ms**（旺季為 notifications_email 1140ms、customer_upsert 306ms）；候補認領為 **create_booking_action 2595ms**、**conflict_check 520ms**。
      - 成功頁 GET 1416ms（含首次 generate-params 1002ms）；使用者實測點擊送出到完成頁約 10 秒。
    - **優化措施**
      - Email／通知移出請求路徑：預約寫入成功即回傳，`after()` 背景執行通知佇列寫入與確認信寄送；寄送失敗只記錄並保留 pending/failed 由 Cron 重試，不影響預約結果。新增 `enqueueBookingCreatedNotifications`、`dispatchBookingConfirmationNotification`，`dispatchNotificationById` 失敗會 markFailed。
      - 店家設定沿用 `getShopSettingsCached()`（`"use cache"`），同請求不重查 `shops`。
      - 無依賴查詢改 `Promise.all` 並行：服務／員工關聯／員工／班表／既有客人／其他候補保留；衝突檢查只查 id 與時間範圍並與客人 update/insert 並行；錢包餘額查詢與建立預約並行。
      - 客人 upsert 改 lookup + update/insert（避開 partial unique index 無法 ON CONFLICT 的限制），既有客人資料未變更時 0 次寫入。
      - 候補認領：入口查詢一併內嵌客人資料（少一次查詢）；認領鎖定後直接由 `createBookingAction`（排除自己）做衝突檢查與建立，移除重複的同步衝突查詢；`claimed_appointment_id` 回寫移到 `after()` 背景（idempotent fallback 保留）。
      - 送出按鈕按下立即顯示「預約中…」並停用，加 `submittingRef` 防重複點擊；成功後以 `router.push` 導向成功頁。
      - 成功頁改為單次 `Promise.all` 查預約（內嵌 `staff_members(display_name)`）與店家設定，不再重查整包資料。
    - **優化後量測**
      - 一般預約：`createBookingAction` 約 541–573ms（shop_settings 1–2、parallel_lookups 約 202–258、conflict_and_customer 約 150–200、appointment_insert 約 150–180、wallet 0、after 通知 0）；POST 約 1.1–1.4s；成功頁 234–249ms；瀏覽器點擊到完成頁 **約 1.36 秒**。
      - 旺季訂金預約：`createBookingAction` 約 926ms（parallel_lookups 約 570 為該次網路波動、conflict_and_customer 174、appointment_insert 179）；成功頁 217ms；瀏覽器點擊到完成頁 **約 1.75 秒**，成功頁顯示旺季訂金保留狀態。
      - 候補認領：`claimWaitlistEntryAction` 約 972ms（entry_validate 199、claim_lock 156、create_booking_action 617、背景回寫 0）；POST 1193ms；成功頁 234ms；瀏覽器點擊到完成頁 **約 1.79 秒**。
      - 查詢次數：一般／旺季阻塞查詢約 10–11 次（背景通知約 9 次不擋回應）；候補認領阻塞查詢約 10 次（原約 29 次），另有背景 `claimed_appointment_id` 回寫與通知寄送；背景通知已在 dev 日誌確認執行（本機未設 Resend 金鑰時安全保留 pending 待 Cron 重試）。
    - 驗證：一般預約、旺季訂金預約、候補認領三條路徑各測一次，送出到完成頁皆在 2 秒內；`npm run lint`、`npm run build` 通過；測試資料已清理。

### M8 服務分類與服務項目主圖
- **資料庫與 Storage**
  - 新增 `service_categories.image_url`、`services.image_url`（`text`，可空）與公開讀取 bucket `service-images`（檔案上限 2MB、允許 JPEG／PNG／WebP）；migration 可重複執行。
  - 後台上傳由伺服器端 service role 執行；伺服器再次驗證 MIME、大小與檔案內容格式（JPEG／PNG／WebP 魔術位元組）。
- **後台主圖上傳**
  - 分類新增／編輯彈窗、服務項目新增／編輯表單加入「主圖」上傳區：點選或點圖上傳、即時預覽、可更換、可移除。
  - 前端壓縮：最寬 1200px、保持比例、重新編碼 JPEG、壓到 2MB 以下，重新編碼去除 EXIF／GPS。
  - 上傳失敗顯示明確錯誤訊息；儲存時更換／移除／刪除會一併清除舊 Storage 檔案；舊版頁面未帶 `imageUrl` 參數時不報錯（更新保留原圖、新增為空）。
- **客人端顯示**
  - 服務價目分類頁：兩欄格子、4:3 主圖（object-fit cover）、白卡文字區（名稱＋N 項服務）、卡片圓角 16px、欄距 12px、左右邊距 16px。
  - 分類內項目列表：每列 72×72 圓角 12px 縮圖、粗體項目名、灰色「價格 · 時長」與右側 ›。
  - 項目詳情頁：頂部 4:3 全寬主圖。
  - 未上傳圖片的分類／項目顯示主題色色塊＋名稱首字；其他無圖分類不破版。
  - 已與客人首頁並排截圖自檢，配色、字體、卡片與圓角風格一致。
- **驗證**
  - 後台實際為分類「美睫」與服務「自然型150根」各上傳一張圖，客人端分類格子、項目列表、詳情頁皆正確顯示；上傳後圖片皆轉為 JPEG、寬 1200px、無 EXIF。
  - 透過後台移除兩張圖片後，資料庫 `image_url` 回到 `null`、Storage 舊檔已清除，客人端回到主題色塊；其他無圖分類正常。
  - 上傳非圖片檔會顯示錯誤提示；測試資料已清理，無新增資料殘留。
  - `npm run lint`、`npm run build` 通過。

### M9 作品牆多圖
- **資料結構**
  - `portfolio_items` 新增 `images jsonb`（每張 `{ url, width, height }`）與 `cover_index int default 0`；migration 可重複執行，自動把舊資料的 `image_url / width / height` 回填成第一張照片並設 `cover_index = 0`。
  - 保留 `image_url / width / height` 即時同步為代表圖網址與原比例，首頁瀑布流讀取方式不變。
- **後台作品編輯**
  - 編輯彈窗照片區以正方形裁切縮圖顯示全部照片（最多 5 張），可新增、刪除單張、點選任一張設為代表圖；代表圖有「代表」標籤與主色框。
  - 新增照片沿用前端壓縮（最寬 1200px、保持比例、JPEG、2MB 以下、重編碼去除 EXIF／GPS）；伺服器端驗證 MIME、大小、實際檔案格式與尺寸，並限制總數 5 張。
  - 移除單張會清除對應 Storage 檔案並自動調整代表圖；刪除作品會清除全部 Storage 照片；舊版頁面未帶新參數不報錯。
- **客人端作品頁**
  - `/portfolio/[id]` 多圖改用 scroll-snap 橫向輪播，代表圖排第一張；高度固定依代表圖比例，其餘照片 `object-fit: cover` 避免滑動跳動。
  - 下方圓點（44px 點擊區）顯示目前第幾張，可點擊跳轉；左右滑動時同步更新圓點。
  - 只有一張照片維持固定顯示、不顯示圓點也不可滑動；「預約這個款式」「先諮詢」位置與行為不變。
- **驗證**
  - 使用後台批次上傳建立測試作品，再於編輯彈窗新增至 3 張照片並指定第 2 張為代表圖；驗證首頁瀑布流顯示第 2 張代表圖且比例為 1000:1400，DB `image_url/width/height` 同步代表圖。
  - 作品頁驗證 3 張輪播、代表圖第一張、高度比例 1.4、3 個圓點可跳轉且滑動後圓點同步；舊單圖作品無圓點、固定顯示不受影響。
  - 後台移除單張照片與刪除作品後，Storage 對應檔案與全部照片均已清除；暫存測試檔已清理。
  - 已與客人首頁並排截圖自檢，風格一致；`npm run lint`、`npm run build` 通過。

### M10 客人首頁表頭頭像
- 首頁表頭右上角移除「預約」按鈕，改為 40px 圓形頭像，外層 44×44px 點擊區，點擊進入 `/my-bookings`。
- 新增 `CustomerAvatar` 元件，接受 `avatarUrl` 參數：有值顯示圓形 `object-fit: cover` 照片，無值顯示主題主色底＋白色細線人形圖示（與底部導航線條風格一致）。
- `HomeWall` 預留 `avatarUrl` prop（預設 `null`），之後 LINE 登入可直接帶入客人 LINE 大頭貼，不需改版面。
- 表頭左側 Logo、店名、英文副標與智慧收放（下滑隱藏、上滑出現）行為不變；實測改版前後表頭高度同為 64.8px；底部導航「預約」按鈕仍正常導向 `/services`。
- 已與改版前首頁並排截圖自檢，風格一致；本回合無新增 migration。

### M11 預約時段連段反黑
- 客人端預約選時間改為連段反黑：依服務時長（指定美容師時以個人時長優先）計算涵蓋的 30 分鐘格數，開始格主題主色深底＋白色粗體＋下方白色「開始」小標籤（高 15px、字 10px），連帶格使用 `color-mix` 由主題主色推導的淺色底＋白字，換主題色會同步跟著變。
- 格子維持三欄、高 54px、圓角 12px、欄距 8px、列距 10px；連帶格只在該格作為新開始時整段可約才可點擊並反黑，有衝突時維持既有候補／不可選顯示。
- 時段卡下方（送出按鈕上方）新增置中粗體摘要「已選 12/22（二）14:30–16:00 · 共 90 分鐘」，未選時間不顯示。
- 再點開始格維持選取不取消；點連帶格改從該格開始（例如 90 分鐘 14:30→點 15:00 變 15:00–16:30）；點候補格維持既有候補流程，返回預約頁會還原原選取；換日期或美容師清除選取與摘要，不留假選取。
- 已與附圖並排截圖自檢，配色、圓角、標籤、摘要與按鈕位置一致；驗證 90 分鐘三格反黑與摘要、點 15:00 移至 15:00–16:30、再點開始格不取消、候補格不動選取、30 分鐘只反黑一格、60 分鐘兩格；`npm run lint`、`npm run build` 通過；本回合無新增 migration。

### M12 旺季訂金逐筆免收＋旺季付款規則開關
- 後台訂金核對頁待匯款／待核對卡片與行事曆預約詳情新增「免收訂金」按鈕；已確認收到訂金不顯示（走退款流程）。
- 免收後 `deposit_status = waived`、保留預約成立、清除匯款期限，記錄 `deposit_waived_at`／`deposit_waived_by`，並建立 `deposit_waived` 通知寄信「店家已為您免收訂金，預約成立」；Cron 只掃 pending，不再逾時取消。
- 若該筆已有儲值金圈存（備註「旺季訂金圈存」），免收時自動退回儲值金並建立 `wallet_ledger` 退款流水（備註「訂金免收退回」）。
- 店家設定旺季模式新增三個開關（預設全開允許，舊版頁面未帶參數時仍視為允許）：`peak_allow_stored_value`（旺季儲值金結帳）、`peak_allow_deposit_hold`（旺季訂金儲值圈存）、`peak_allow_course_voucher`（旺季課程堂數／商品券）。
- 規則以預約日期是否落在旺季期間判定，非旺季不受影響；圈存關閉時旺季預約不自動圈存，客人改匯款或等店家免收；結帳頁儲值金／課程商品券區反灰並註明「旺季期間儲值金暫停使用」「旺季期間課程/商品券暫停使用」。
- 管理者可於旺季結帳頁逐筆勾選手動覆寫，覆寫紀錄寫入 `checkouts.peak_override*`（操作者、時間、內容）；送單前後皆檢查，舊版參數相容。
- 已實際驗證：待核對訂金按免收→waived＋通知建立；帶圈存待付訂金按免收→退回儲值金流水「訂金免收退回」；三開關關閉後旺季預約不圈存、結帳頁反灰註記；非旺季預約結帳不受影響；手動覆寫成功並留下紀錄；皆以測試資料驗證後清除，三開關已還原全開；`npm run lint`、`npm run build` 通過。

### M13 信件連結統一與 localhost 防護
- **根因**：`waitlist-server.ts` 在建立候補通知時就先以 `getAppUrl()` 組好 `claimUrl` 存進 `notifications.payload`；在沒有正式環境變數的本機開發建立的候補通知會把 `http://localhost:3000/waitlist/claim/...` 寫進 payload，之後由正式環境 Cron 直接寄出這份舊 payload。其他確認／提醒／取消／改期／售後／結帳／錢包／回客／訂金信是在寄送當下才組連結，正式環境剛好有 `VERCEL_URL` 才拿到正式網址；原 `getAppUrl()` 也在沒設定時默默退回 localhost。
- **共用連結模組**：新增 `src/lib/email-links.ts`，所有信件連結（我的預約、服務價目、加入行事曆、預約成功、候補認領、Google Maps 地址）統一由 `getEmailLinks()` 組裝，網址唯一來源為 `NEXT_PUBLIC_APP_URL`；不再使用 `VERCEL_URL`、不寫死正式網域。只有 `NODE_ENV=development` 且未設定時才明確使用 `http://localhost:3000`；正式／預覽未設定、格式錯誤或指向 localhost 時回傳錯誤，不寄出壞連結。
- **候補通知**：`notifications.payload` 改存 `claimToken`，寄送當下才以共用函式組正式認領 URL；相容舊版只存 `claimUrl` 的 pending 通知（抽出 token 重建，不再沿用舊 localhost 網址）。
- **缺設定防護**：正式環境缺 `NEXT_PUBLIC_APP_URL`（或設成 localhost）時，共用 `dispatchNotificationRow` 將通知維持 `pending` 並寫入 `error` 讓 Cron 重試；候補直接寄送路徑同樣保留 `pending` 與錯誤紀錄、不呼叫寄信。回客清單的信件預覽在缺設定時安全略過預覽、不讓頁面失敗。
- **稽核與驗證**：確認確認信、提醒信、候補信、取消／改期、售後、結帳摘要、錢包異動、回客提醒、訂金信所有按鈕皆走共用函式，無寫死連結。以正式網址環境實際觸發預約確認信與候補通知信，按鈕連結皆為 `https://beauty-liff-product.vercel.app/...` 且無 localhost；模擬正式環境缺少 `NEXT_PUBLIC_APP_URL` 時兩條路徑皆未寄出、通知保留 `pending` 並記錄錯誤；設成 localhost 亦被拒絕。測試資料已清除；`npm run lint`、`npm run build` 通過；本回合無新增 migration（Vercel Production 需確認 `NEXT_PUBLIC_APP_URL` 已設定）。

### M14 服務價目頁一頁展開
- 客人端 `/services` 改為一頁完成：伺服器一次載入所有分類、子分類分組與項目資料（含價格、時長、圖片 URL、先諮詢標籤），點分類卡改為前端同頁展開／收起，不跳頁、不打後端、不顯示 loading。
- 分類卡維持原本兩欄格子、4:3 主圖、圓角 16px、欄距 12px、白底名稱與真實項數；改為按鈕操作並加上選中主色框 2px（不造成版面位移）與右上角 28px 主色圓形白勾。
- 展開位置依「被點卡片所在的那一列」動態計算（每列兩欄、不寫死排數）：上排分類展開在第一排與第二排之間，下排分類展開在該排正下方，最後一個分類展開在它正下方；同一時間只展開一類，再點已選分類即收起回到純格子頁，預設不展開。
- 展開列表為單張白卡（圓角 16px、內距 16px、一層柔和陰影），標題列顯示分類名與「共 N 項」；子分類分段標題與項數、每列左側 72×72 圓角 12px 縮圖（沿用既有主色色塊／首字 placeholder）、粗體項目名、灰色價格與時長、右側 › 與「先諮詢」標籤皆沿用分類內頁樣式；點項目進入既有 `/services/item/[id]` 詳情頁。
- 展開／收起使用 230ms 高度與透明度動畫、勾勾 180ms 進場；同一列快速切換直接更換內容不閃爍；不同列切換保留舊列表收起動畫並限制最多一個收起中列表。展開定位完成後，僅在列表開頭未入鏡或只剩少量可見時平滑捲到列表開頭（保留 16px 上距），收起時不主動捲動。
- 已於 390×844 手機視窗實測：初始格子版面與原本一致；點上排「熱蠟美肌」列表出現在第一、二排中間且間距 20px、主色框與勾勾正確；點下排「美睫」列表出現在該排下方；點最後「美容護膚課程」列表出現在正下方並捲到列表開頭；再點一次收起、卡片間距回到 12px；連續快速點不同分類與同列切換皆只有一個選中、無 loading／無導航；點項目正確進入對應詳情頁。已與附圖並排檢視自檢，`npm run lint`、`npm run build` 通過；本回合無新增 migration。

### M15 服務價目分類箭頭與項目預約按鈕
- 主分類卡白色文字區右側新增 32px 裸粉色圓形徽章（主題輔色淺底混白）與深色向下 chevron（線寬 1.8 與底部導航圖示一致）；未展開時以 translateY 3px、1.6s ease-in-out 無限柔和上下跳動，展開後箭頭旋轉 180 度（230ms，與展開動畫同步）並停止跳動，收起後恢復向下跳動；徽章不攔截點擊，整張卡點擊行為、主色框與右上角勾勾維持不變；`prefers-reduced-motion: reduce` 時不跳動、僅保留靜態箭頭與即時方向。
- 展開列表項目列改為兩個獨立點擊區：列本身以覆蓋連結進入既有項目詳情頁；右側新增主色底白字「預約」膠囊按鈕（68×36px、圓角 999px、14px 粗體，以偽元素將點擊區擴大到至少 44px 高），直接進入 `/book/[serviceId]` 預約流程；兩者不互相觸發。
- 先諮詢項目按鈕文字改為「諮詢」，沿用既有先諮詢行為：已設定 LINE 官方帳號時開啟連結並複製「我想諮詢「服務名」」、顯示提示；尚未設定時顯示與項目詳情頁相同的提示訊息；點列其他區域仍進入詳情頁。
- 抽屜內男女雙價／體驗價省略第二個 `NT$` 並調整價格時長排版，維持 13px 字級與單行顯示，最長項目文字寬 236px 小於可用寬 244px，不換行、不截斷；72×72 圓角 12px 縮圖與列高不變。
- 已於 390×844 手機視窗實測：箭頭徽章 32px、背景裸粉、跳動 1.6s；展開後旋轉 180 度且動畫停止、收起後恢復；實際點擊「預約」進入對應 `/book/...`、點列縮圖進 `/services/item/...`；先諮詢分類顯示 12 顆「諮詢」按鈕，點擊後停留原頁並顯示提示；`prefers-reduced-motion: reduce` 下無跳動。已與附圖並排截圖自檢，`npm run lint`、`npm run build` 通過；本回合無新增 migration。

### M16 預約與諮詢獨立開關、雙按鈕
- 服務項目「開放線上預約」（沿用 `is_bookable`）與「開放先諮詢」（沿用 `consult_first`）改為兩個獨立開關，互不排斥；欄位與資料庫結構不需調整，**無新增 migration**，既有資料不變（半永久紋繡 12 項維持兩個都開）。
- 後台服務編輯頁改為「預約與諮詢」區塊，兩張開關卡並排顯示「開放線上預約／客人可選美容師與時段」與「開放先諮詢／客人可先透過 LINE 詢問」，並標示兩個開關彼此獨立可同時開啟；顯示與啟用移到「顯示狀態」區塊。表單開關加入隱藏 `false` 值，未勾選也能明確送出關閉；舊版表單缺少開關欄位時沿用資料庫原值、未知參數忽略不報錯。
- 服務價目展開列表依旗標顯示按鈕：兩個都開為「諮詢」裸粉淺底主色字＋「預約」主色底白字兩顆並排（各 60×36px、間距 8px、圓角 999px、14px 粗體、偽元素擴大點擊區至 44px 高）；只開預約或只開諮詢為單顆 68×36px（諮詢維持裸粉淺底）；兩個都關不顯示按鈕，項目列仍可點進詳情。列覆蓋連結／預約連結／諮詢動作三個點擊區互不干擾。
- 項目名稱旁的「先諮詢」小標籤已從展開列表、分類內頁、項目詳情頁標題旁與後台服務清單全面移除（含相關 CSS），諮詢入口只保留按鈕本身。
- 項目詳情頁底部比照：兩個都開為「先諮詢」淺底＋「直接預約」深底並排（預約欄較寬 0.82:1.18）；只開一個為單顆滿版；兩個都關不顯示底部按鈕區。諮詢沿用既有 LINE OA 開啟、複製諮詢文字與提示行為。
- 價格與時長維持 13px、單行不換行截斷；全站 58 項實測最長雙價文字「NT$ 1,200（女）／1,600（男）· 60 分鐘」寬 236px，小於可用寬 244px。
- 驗證：半永久紋繡展開 12 列皆顯示諮詢＋預約雙按鈕；以真實後台登入關閉單一開關後前台只剩對應一顆、兩個都關後無按鈕且可進詳情、詳情頁三種狀態皆正確；舊表單移除開關參數並多帶未知參數仍成功儲存且維持原值；實際點擊預約進 `/book/...`、諮詢顯示提示並留在原頁、點列進 `/services/item/...`；已與附圖並排截圖自檢，`npm run lint`、`npm run build` 通過。

### M17 客人首頁表頭背景
- **表頭背景顯示**
  - 首頁表頭（Logo＋店名那一條）可顯示背景圖，高度維持原本 64.8px（含手機 safe-area 約 88px）不變高；分類膠囊區與瀑布流維持原本主題底色與行為不變。
  - 背景圖層只在表頭區內：`object-fit: cover`、輕微模糊 2px、上面覆蓋 50% 主題背景色半透明罩，並加深英文副標與調整頭像／Logo 邊緣，四種背景上店名、英文名、頭像皆清楚可讀。
  - 圖片以 `<link rel="preload" as="image" fetchPriority="high">` 預載，表頭圖層 absolute 定位不佔版面；載入失敗自動退回純主題色底，不影響智慧表頭（下滑收起、上滑出現）與捲動。
- **店家設定「表頭背景」**
  - 新增「顯示表頭背景」開關（預設開）與三種來源三選一：內建背景、自己上傳、關閉；關閉時表頭回到純主題色底。
  - 內建背景使用 `public/banners/banner-milk-tea.jpg`（奶茶可可）、`banner-sage.jpg`（鼠尾草綠）、`banner-rose.jpg`（乾燥玫瑰）、`banner-mist.jpg`（霧藍灰），依目前主題配色以共用 `resolveHeaderBanner()` 自動對應；後台切換主題配色時預覽即時跟著換，儲存時資料庫只存 `header_bg_builtin` 編號，不儲存圖片路徑。
  - 自己上傳提供點選上傳、即時預覽、更換與移除；上傳區旁標示規格「建議 1500×375（4:1 橫圖）、至少 1200×300、檔案 2MB 以內；非 4:1 照片會先開啟裁切框」。
  - 非 4:1 照片跳出 4:1 裁切彈窗，可按住拖曳選取位置後上傳；前端 canvas 裁切重繪、輸出寬度最多 1500px 的 JPEG（固定 4:1、壓到 2MB 內、重新編碼去除 EXIF／GPS）。伺服器端再次驗證檔案大小、魔術位元組格式（JPEG／PNG／WebP）、實際尺寸與 4:1 比例，再上傳公開讀取 bucket `shop-assets`。
  - 儲存設定時更換／移除自訂背景或切回內建／關閉會 best-effort 刪除舊 Storage 檔案；明確切換為內建或關閉時不保留舊的自訂圖片（內建只存編號）。
- **資料庫與相容**
  - 新增 migration `supabase/migrations/20261222_0020_header_background.sql`（可重複執行）：`shops.header_bg_enabled / header_bg_source / header_bg_builtin / header_bg_image_url` 與 `shop-assets` Storage bucket。
  - 舊版表單未帶表頭背景欄位時沿用資料庫原值、未知參數忽略；尚未執行 migration 時設定讀取退回沒有表頭背景欄位的完整設定（預設開啟＋內建背景），前台仍可正常顯示，不會報錯。
- **驗證**
  - 四種主題配色各切換一次，首頁內建背景分別正確對應 `banner-milk-tea.jpg`／`banner-sage.jpg`／`banner-rose.jpg`／`banner-mist.jpg`，overlay 為該主題背景色 50%、膠囊底色維持主題背景；四種背景與純色底並排截圖自檢，店名皆清楚可讀且表頭高度一致。
  - 後台實際上傳 1800×1200（含 EXIF）非 4:1 測試照片：跳出裁切框、拖曳後位置正確變化、送出後上傳為 1500×375 JPEG（40KB、無 EXIF／GPS），即時預覽顯示正常；關閉開關後來源選項停用且回到純色設定；選「關閉」來源回到純主題色底提示。
  - 自訂背景與關閉背景的首頁表頭各自截圖確認顯示正常；實測捲動往下表頭收起（translateY -125.8px）、往上出現回到 0；預載 link 與內建背景輸出存在。
  - 測試上傳檔案與測試 bucket 已清除，測試用暫存路由已移除；本機環境尚未套用 migration（REST 無 DDL 權限），自訂背景／開關的正式持久化需先執行上述 migration。`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。
- **補充小修正：分類膠囊列垂直置中（更緊湊）**
  - 量測調整前留白：膠囊距表頭 12px＋距作品卡 13.2px＝合計 25.2px。改成總和約為原本一半並上下平均分配：膠囊列改為上下各 6px 內距（`padding: 6px 16px`）、主內容上距改為 122px；調整後膠囊距表頭 6px、距作品卡 7.2px（含 1px 分隔線），合計 13.2px（約原本 52%），整排更緊湊並維持垂直置中；膠囊本身 44px 高度與樣式不變。
  - 智慧表頭收起／出現時實測表頭與膠囊相對位移固定（64.8px），兩者一起移動不跳動。

### M18 店家 Logo 上傳與內建 Logo、移除死欄位
- **Logo 上傳與表頭顯示**
  - 店家設定「圖像與連結」移除 Logo 網址欄位，改為頭像式上傳區（點圓形預覽或按鈕上傳、即時預覽、更換、移除）；沿用服務主圖上傳的 `service-images` Storage bucket 與伺服器驗證（大小、MIME、JPEG／PNG／WebP 魔術位元組），前端 canvas 壓縮為最長邊 600px 的 JPEG、2MB 以內並重新編碼去除 EXIF／GPS。
  - 客人首頁表頭左側顯示 Logo（自己上傳或內建設計）；未設定時顯示店名首字主題色塊，表頭高度維持 64.8px 不破版，並以 `preload` 預載 Logo。
- **內建 Logo 20 種**
  - 使用 `public/logos/{milk-tea,sage,rose,mist}/logo{1..5}-{lotus,profile,lashes,camellia,butterfly}.png` 共 20 個圓形去背 PNG；後台以格子呈現，依目前主題配色優先顯示該配色的 5 個，可切換四種配色或「全部 20 個」；點選即套用並即時預覽表頭，選中狀態為主色框＋勾勾。
  - 內建 Logo 只存設計編號 `配色:圖案`（例如 `milk-tea:lashes`）於 `logo_builtin`，不把圖片複製進資料庫或 Storage；上傳自己的 Logo 與內建設計二選一、後選覆蓋，移除回到店名首字色塊。
  - 換主題配色時，內建 Logo 自動改成新配色的同圖案版本（例如奶茶眉眼→鼠尾草眉眼）；自己上傳的 Logo 不受影響。
- **移除死欄位與舊資料相容**
  - 店家設定移除「首頁主視覺網址」與「LINE 官方帳號連結」欄位，Messenger 連結保留；`hero_image_url`／`line_oa_url` 資料庫欄位與既有值保留不動，舊版表單送出的 `hero_image_url`／`line_oa_url`／`logo_url` 參數忽略不報錯。
  - 新增 migration `supabase/migrations/20261222_0021_shop_logo.sql`（可重複執行）：`shops.logo_source`（`none`／`custom`／`builtin`，預設 `none`）與 `shops.logo_builtin`；既有 `logo_url` 非空者回填 `logo_source='custom'` 沿用顯示，舊設定頁面儲存時保留既有 Logo。
  - 設定讀取分層 fallback：尚未套用 0021 時退回有表頭背景但沒有 Logo 新欄位的設定，Logo 由舊 `logo_url` 推得；舊欄位值不會造成錯誤。
- **驗證**
  - 後台實測：選「奶茶可可・眉眼」→ 換主題「鼠尾草綠」自動變成 `sage:lashes`、再切「霧藍灰」選「蝴蝶」為 `mist:butterfly`；上傳 900×600 含 EXIF＋GPS 測試圖，前端壓縮為 600×400 JPEG（2KB、EXIF 0 筆、無 GPS），預覽即時更新，換主題配色後上傳 Logo 不變；再選內建設計覆蓋上傳、按移除回到店名首字色塊；「全部 20 個」格子與選中主色框＋勾勾截圖自檢正常。
  - 首頁表頭以自己上傳 Logo、內建 Logo、未設定三種狀態截圖確認左側顯示正確、高度 64.8px；設定頁確認已無主視覺網址、LINE 官方帳號連結與 Logo 網址欄位，Messenger 欄位保留。
  - 本機 DB 尚未套用 migration（REST 無 DDL 權限），正式持久化需執行 0021；測試上傳檔、暫存測試路由已清除。`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。
- **區塊順序調整**
  - 將「圖像與連結」整塊（表頭即時預覽、店家 Logo、內建 Logo 20 種、Messenger 連結）從原本營業資訊之後移到「主題配色」與「表頭背景」之間；內容、功能與儲存邏輯完全不變。
  - 實測區塊順序為：基本資料 → 儲值方案 → 營業資訊 → 候補名單 → 旺季模式 → Email 通知 → 主題配色 → 圖像與連結 → 表頭背景 → 即時預覽；選內建 Logo、換主題配色時表頭即時預覽與同圖案自動跟換、上傳 Logo 即時預覽、Messenger 連結儲存後重新整理仍保留（測試值已還原空白），皆正常。

### M19 管理後台總覽與導航改版（本步無 migration）
- **後台外框**（`admin/(protected)/layout.tsx`、`admin-nav.tsx`、`admin.module.css`）
  - 表頭改為店家 Logo（沿用內建／上傳 Logo，未設定顯示店名首字色塊）＋店名襯線字＋「管理後台」小字，右側白膠囊「登出」按鈕；高度約 60px。
  - 手機版功能圖示格：白卡內 5 個一排、兩頁共 12 個功能，粉彩圓底直徑 54px（由主題分類色 `--cat-*`／`--brand-soft` 混白衍生，換配色跟著變）＋線寬 1.8 SVG 線條圖示＋12px 名稱；左右滑動整頁吸附，下方指示線目前頁深色長線 28px、其他淺色短線 12px，點擊區 44px。
  - 功能順序：總覽、行事曆、客人、回客清單、訂金核對、候補、結帳對帳、作品牆、服務項目、分類（第一頁 10 個）、人員與班表、店家設定（第二頁 2 個）。
  - 目前頁圖示以主色框標示；小紅點徽章接真實資料：訂金核對＝`deposit_status='submitted'`、候補＝`status='waiting'`、回客清單＝今日 `loadReturnCards` 人數，數量 0 不顯示。
  - 寬螢幕（≥900px）改左側直欄白卡選單（同 12 個圖示與順序，目前頁深色底）＋右側內容區；其他後台頁面只換外框，內容不動。
- **總覽內容**（`admin/(protected)/page.tsx`、`admin-overview.module.css`）
  - 深色主卡顯示台北今日日期、「N 筆預約」、下一筆時間／服務／客人，以及待核對訂金與候補人數；右下白膠囊「看行事曆」；今日無預約顯示「今天還沒有預約」。
  - 三個小卡：本月預約筆數（本月 confirmed＋completed 預約）、本月營收（本月 completed 結帳 `checkouts.total` 合計）、回客提醒人數（今日回客清單），分別連結行事曆月檢視、結帳對帳、回客清單。
  - 接客人員卡：每位在職接客人員顯示首字頭像、名稱、今日預約筆數與當日班表時間、接客中／休假標籤；移除舊「目前店家／分類數量／服務項目數量」方塊。
  - 沿用奶茶底、白卡圓角 16、一層柔和陰影、主題變數、襯線店名與標題、卡片內距 16／區塊間距 20／邊距 16。
- **驗證**
  - 手機 390px 實測第一頁 10 個、第二頁 2 個功能，橫向捲動 `scrollLeft=clientWidth` 整頁吸附，指示線寬度 28／12px 正確切換；圓底 54px、名稱字級 12px。
  - 徽章與資料庫一致：訂金待核對 1、候補等待 1、今日回客 2（與回客清單頁「今天有 2 位值得聯絡」一致）。
  - 總覽實測：今天 12/22（二）2 筆預約、下一筆 20:14 3D日式美睫・示範・怡君、待核對訂金 1 筆・候補 1 人；本月預約 9、本月營收 NT$ 7,000、回客提醒 2 人；接客人員店主今天 2 筆・10:00–19:00・接客中。
  - 電腦版 1280px 實測隱藏手機圖示格、顯示 196px 左欄選單（目前頁深色底）；逐一點擊 12 個選單連結皆進入正確頁面；`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。本步無 migration。
- **補充小修正：總覽區塊順序與本月小卡高度**
  - 只有總覽頁（行動版）區塊順序改為：表頭 → 深色今日卡 → 功能圖示格（第一頁 10 個、第二頁 2 個）→ 本月三個小卡 → 接客人員卡；其他後台頁面維持表頭 → 圖示格 → 內容不變。桌機版總覽仍為左側直欄選單＋右側內容。
  - 本月三個小卡移除固定 96px 高度與上下撐開，改為靠上排列、標籤與數字間距收緊至 4px、卡片內距維持 16px；實測三張等高 75.5px（原 96px），標籤上距與數字下距皆 16px。
  - 手機實測總覽 DOM 順序正確且圖示格只出現一次、第二頁滑動與指示線正常；其他頁面（店家設定）圖示格仍位於表頭下方；`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。

### M20 店家設定頁版面縮短（本步無 migration）
- **快速跳轉**：表單上方新增可橫向滑動的區塊膠囊列（基本資料、外觀、營業、旺季、候補與訂金、儲值方案、通知、預覽），44px 高、上下留白 4px；點擊平滑捲到區塊，目前區塊深色標示，並以 sticky 固定在頂部。
- **欄位排列**
  - 短欄位左右並排：店名｜英文副標、電話｜久未回店天數、開始營業｜結束營業、旺季開始｜旺季結束、儲值金額｜贈商品券；地址、聯絡 Email、匯款帳號維持整列。
  - 公休日改為日／一／二／三／四／五／六七顆膠囊一排（每顆實測寬 45px、高 44px）。
- **外觀合併為一張卡三列摘要**：主題配色（色點＋名稱）→ Logo（內建圖案／自己上傳摘要）→ 表頭背景（內建跟隨配色／已關閉摘要）；點列在卡內展開原編輯區（配色選擇、Logo 上傳／內建 20 種、Messenger、表頭背景開關與上傳裁切），同一時間只展開一列，再點收起；欄位與功能不變。
- **低頻區塊摘要＋展開**：候補與訂金（摘要「候補鎖定 N 小時・訂金 NT$M」，內含原候補期限＋訂金／匯款欄位）、儲值方案（摘要顯示三檔方案如「6000送488・12000送1288・20000送2288」）、Email 通知（摘要已開啟 X／4 項）、即時預覽（摘要「主題配色卡片」）；全部收合仍保留原欄位並正常送出。
- **旺季模式緊湊化**：標題列右側總開關，下方各付款開關一列（名稱左、開關右），逐列說明收進「開關說明」展開，保留既有全部欄位與預設值；旺季日期維持左右並排。
- **底部固定儲存列**：深色膠囊儲存按鈕固定在畫面底部並含 safe-area 內距；無變更時淺色 disabled、有變更才深色可按，儲存中顯示「儲存中…」，成功後固定列顯示「已儲存店家設定。」且按鈕回到淺色不可按；表單底部預留 140px＋safe-area，不遮住最後區塊。
- **電腦版**：內容區最大寬 880px 置中（admin 內容欄 868px），短欄位維持並排，快速跳轉列 sticky 於頂部，固定儲存列與右側內容欄對齊。
- **驗證**
  - 快速跳轉 8 個區塊皆正確平滑捲動、active 膠囊與手動捲動偵測正確；外觀三列互斥展開／收起正常，Logo 區仍有上傳與內建切換。
  - 逐區塊展開改值→儲存→重新整理→還原皆成功：基本資料電話、外觀主題配色（鼠尾草綠時內建 Logo 自動跟換同圖案）、Logo（奶茶可可・蓮花）、表頭背景開關、營業開始時間、旺季開始日期、候補鎖定時數（摘要同步）、儲值方案方案 1 贈券、Email 通知售後照護信（摘要 3／4 同步）、即時預覽展開；測試後資料庫與備份比對 0 差異。
  - FormData 完整包含全部既有欄位（含收合區塊內的銀行、通知、Logo、表頭背景等）；無變更時按鈕淺色 disabled（背景色 `#f4ebe9` 系），有變更時深色可按，儲存成功 feedback 與重新整理後持久化皆確認。
  - 手機整頁高度：預設收合 2524px，全部展開 4598px（約縮短 45%）；電腦版 1280px 表單寬 868px、不拉滿寬。`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。本步無 migration。

### M20 補充：後台外框行動版緊湊頂欄與圖示格留白（本步無 migration）
- **總覽功能圖示格留白收緊**（`admin.module.css`）
  - 圖示格卡片拿掉多餘上下內距：`pagerPage` 上內距 14→10px、下內距 8→2px；卡片本身 padding 2px 0 6px→0；指示線區高度 44→16px（仍為 44px 寬可點按）。
  - 實測第二排名稱到指示線中心 30→10px、指示線中心到卡片底邊 28→8px（減少約 71%），整卡高度約 240→194px；圖示 54px、名稱 12px、徽章、左右滑動整頁吸附與指示線 28／12px 均不變。
- **非總覽頁行動版改緊湊頂欄**（`admin-nav.tsx`、`admin.module.css`）
  - 除總覽頁外，行動版不再渲染整塊功能圖示格，改為 52px 高白卡頂欄：左側「← 返回」膠囊（44px 高，優先 `router.back()`，無上一頁回 `/admin`）、中間目前頁面名稱（17px／700 襯線，依路由對應行事曆、客人、服務項目、結帳對帳、人員與班表、店家設定等）、右側四格圖示＋「總覽」按鈕（44px 高，連回 `/admin`）。
  - 總覽頁仍維持今日卡在上、圖示格在下；電腦版左側直欄選單與 12 個連結不變，緊湊頂欄於寬螢幕隱藏。
- **驗證**
  - 手機 390px：總覽圖示格卡片高 194px，第二頁滑動 `scrollLeft=clientWidth`、指示線 active 寬度 28px 正常；設定頁只剩 52px 頂欄、標題「店家設定」17px／700、返回鍵「← 返回」與總覽鍵皆 44px 高，內容上移至頂欄下方；由總覽進設定按返回回到 `/admin`，再按總覽也回 `/admin`。
  - 其他頁面（行事曆、服務項目、服務項目新增、客人、結帳對帳、人員與班表）頂欄標題與無圖示格皆正確。
  - 電腦版 1280px：設定頁與總覽皆顯示左側 12 項直欄選單、無行動圖示格；總覽頁無緊湊頂欄。`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。本步無 migration。

## Migration 清單（最新）
- `supabase/migrations/20261221_0014_waitlist.sql`：候補表、店家候補期限、通知類型與示範種子。
- `supabase/migrations/20261221_0015_waitlist_fixed_slot.sql`：候補固定時段欄位、舊資料回填與原始釋出區間欄位（可重複執行）。
- `supabase/migrations/20261221_0016_waitlist_claim_fix.sql`：候補認領建立的正式預約關聯欄位（`claimed_appointment_id`，可重複執行）。
- `supabase/migrations/20261221_0017_service_images.sql`：服務分類／服務項目 `image_url` 欄位與 `service-images` Storage bucket（可重複執行）。
- `supabase/migrations/20261221_0018_portfolio_multi_images.sql`：作品牆 `images`／`cover_index` 欄位與舊資料回填（可重複執行）。
- `supabase/migrations/20261221_0019_peak_payment_rules.sql`：店家旺季三個付款開關、`appointments.deposit_waived_at/by`、`checkouts.peak_override*` 稽核欄位與 `deposit_waived` 通知類型（可重複執行）。
- `supabase/migrations/20261222_0020_header_background.sql`：店家表頭背景欄位（`header_bg_enabled / source / builtin / image_url`）與 `shop-assets` Storage bucket（可重複執行）。
- `supabase/migrations/20261222_0021_shop_logo.sql`：店家 Logo 來源與內建設計編號欄位（`logo_source / logo_builtin`）與舊 `logo_url` 回填（可重複執行）。

## 目前狀態
- 候補固定時段與認領錯誤修正、預約送出效能修正、服務分類與服務項目主圖、作品牆多圖、首頁表頭頭像、預約時段連段反黑、旺季訂金逐筆免收與旺季付款規則開關、信件連結統一與 localhost 防護、服務價目頁一頁展開、分類箭頭與項目預約按鈕、預約與諮詢獨立開關雙按鈕、客人首頁表頭背景、店家 Logo 上傳與內建 Logo、移除主視覺／LINE 連結死欄位、管理後台總覽與手機／電腦導航改版、店家設定頁版面縮短與固定儲存列完成；通過 `npx tsc --noEmit`、`npm run lint`、`npm run build`。**最新需要執行的 migration：`supabase/migrations/20261222_0021_shop_logo.sql`（若尚未執行 0020 表頭背景，請一併執行 `20261222_0020_header_background.sql`）；後台總覽與店家設定頁版面改版皆無新增 migration。**
