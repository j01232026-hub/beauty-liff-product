"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import BusyButton from "@/components/busy-button";
import { createShopOnboardingAction } from "../actions";
import type { OnboardingFormState } from "@/lib/platform-types";
import styles from "../platform.module.css";

const INITIAL: OnboardingFormState = { ok: false, error: null, result: null };

export default function PlatformOnboardingForm({
  shopCount,
  pendingCount,
}: {
  shopCount: number;
  pendingCount: number;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const [state, formAction] = useActionState(
    createShopOnboardingAction,
    INITIAL,
  );

  useEffect(() => {
    if (state.ok && state.result) router.refresh();
  }, [state.ok, state.result, router]);

  return (
    <section
      className={styles.accountsCard}
      aria-labelledby="platform-accounts-title"
    >
      <div className={styles.accountsHead}>
        <h2
          id="platform-accounts-title"
          className={`${styles.accountsTitle} ${styles.serif}`}
        >
          已開通帳號
        </h2>
        <p className={styles.accountsDesc}>
          平台層與單店後台分開管理：開通新用戶、產生一次性金鑰寄給客戶、管理
          LINE 資料；店家輸入金鑰並填完資料後才會綁定並啟用後台。
        </p>
        <div className={styles.accountsBottom}>
          <p className={styles.accountsCounts}>
            共 {shopCount} 間・待綁定 {pendingCount} 間
          </p>
          <button
            type="button"
            className={styles.addUserButton}
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            aria-controls="platform-onboard-form"
          >
            {expanded ? "收起表單" : "+ 開通新用戶"}
          </button>
        </div>
      </div>

      {expanded && (
        <div id="platform-onboard-form" className={styles.onboardingPanel}>
          <div className={styles.onboardingHead}>
            <h3 className={`${styles.sectionTitle} ${styles.serif}`}>
              開通新用戶
            </h3>
            <p className={styles.sectionHint}>
              填寫店家與 LINE 官方帳號資料（憑證加密入庫），送出後會產生一次性金鑰並寄到收件信箱；
              郵件只包含金鑰與登入連結，不會寄送 token 或密鑰。
            </p>
          </div>
          <form action={formAction}>
            <div className={styles.formGrid}>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="onboard-shop-name">
                  店家名稱
                </label>
                <input
                  id="onboard-shop-name"
                  name="shop_name"
                  type="text"
                  required
                  maxLength={80}
                  placeholder="例如：美業通 信義店"
                  className={styles.fieldInput}
                />
              </div>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="onboard-email">
                  收件 Email（寄送一次性金鑰）
                </label>
                <input
                  id="onboard-email"
                  name="recipient_email"
                  type="email"
                  required
                  placeholder="owner@example.com"
                  className={styles.fieldInput}
                />
              </div>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="onboard-oa-id">
                  LINE 官方帳號 ID
                </label>
                <input
                  id="onboard-oa-id"
                  name="line_oa_id"
                  type="text"
                  required
                  placeholder="@beauty_shop"
                  autoComplete="off"
                  className={styles.fieldInput}
                />
                <span className={styles.fieldHint}>需以 @ 開頭</span>
              </div>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="onboard-liff">
                  LIFF ID
                </label>
                <input
                  id="onboard-liff"
                  name="line_liff_id"
                  type="text"
                  required
                  placeholder="1234567890-abcdefgh"
                  autoComplete="off"
                  className={styles.fieldInput}
                />
                <span className={styles.fieldHint}>格式：Channel ID-隨機字串</span>
              </div>
              <div className={`${styles.field} ${styles.fieldFull}`}>
                <label className={styles.fieldLabel} htmlFor="onboard-token">
                  LINE Channel Access Token
                </label>
                <input
                  id="onboard-token"
                  name="line_messaging_token"
                  type="password"
                  required
                  autoComplete="new-password"
                  placeholder="Messaging API Channel Access Token"
                  className={styles.fieldInput}
                />
              </div>
              <div className={`${styles.field} ${styles.fieldFull}`}>
                <label className={styles.fieldLabel} htmlFor="onboard-secret">
                  LINE Channel Secret
                </label>
                <input
                  id="onboard-secret"
                  name="line_channel_secret"
                  type="password"
                  required
                  autoComplete="new-password"
                  placeholder="LINE Login / Channel Secret"
                  className={styles.fieldInput}
                />
              </div>
            </div>

            {state.error && (
              <p className={styles.error} role="alert">
                {state.error}
              </p>
            )}

            {state.ok && state.result && (
              <div className={styles.keyCard} role="status">
                <p className={styles.keyLabel}>
                  一次性開通金鑰（只顯示此次，郵件僅寄金鑰與登入連結；點連結會自動帶入金鑰）
                </p>
                <p className={styles.keyValue}>{state.result.key}</p>
                <p className={styles.keyMeta}>
                  登入連結（已自動帶入金鑰）：
                  <a
                    href={state.result.loginUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {state.result.loginUrl}
                  </a>
                </p>
                <p
                  className={
                    state.result.emailStatus === "sent"
                      ? styles.success
                      : styles.error
                  }
                >
                  {state.result.emailStatus === "sent"
                    ? `已寄出至 ${state.result.recipientEmail}（僅含金鑰與登入連結，未寄送 token）。`
                    : state.result.emailStatus === "skipped"
                      ? `寄信服務未設定（${state.result.emailDetail}），請自行提供上方金鑰與連結給店家；郵件內容不含 token。`
                      : `寄信失敗（${state.result.emailDetail}），請自行提供上方金鑰與連結給店家；郵件內容不含 token。`}
                </p>
                {state.result.richMenuStatus && (
                  <p
                    className={
                      state.result.richMenuStatus.ok
                        ? styles.success
                        : styles.error
                    }
                  >
                    {state.result.richMenuStatus.ok
                      ? `已依店家配色自動上傳「${state.result.richMenuStatus.paletteLabel}」內建圖文選單（七區固定座標）。`
                      : `圖文選單自動上傳失敗：${state.result.richMenuStatus.error || "未知原因"}。可到商店的 LINE 連線頁手動上傳。`}
                  </p>
                )}
                {state.result.webhookStatus && (
                  <p
                    className={
                      state.result.webhookStatus.state === "active"
                        ? styles.success
                        : state.result.webhookStatus.state === "inactive"
                          ? styles.warning
                          : styles.error
                    }
                  >
                    {state.result.webhookStatus.state === "active"
                      ? "Webhook 已透過 LINE API 設定本店 URL，且 LINE 的 Use webhook 已啟用。"
                      : state.result.webhookStatus.state === "inactive"
                        ? "Webhook URL 已設定完成，但 LINE 的 Use webhook 尚未啟用（LINE 官方 API 無法代開）。請到下方商店卡片查看開啟步驟，開啟後按「重新檢查 Webhook」。"
                        : `Webhook 自動設定失敗：${state.result.webhookStatus.reason || "未知原因"}。請到下方商店卡片按「一鍵補設 Webhook」重試。`}
                  </p>
                )}
              </div>
            )}

            <div className={styles.formActions}>
              <p className={styles.formNote}>
                送出後將建立待開通店家並停用前台顯示，待店家完成 LINE
                好友檢查、輸入金鑰及填寫店家資料後才啟用。
              </p>
              <BusyButton type="submit" className={styles.submitButton}>
                建立店家並寄出一次性金鑰
              </BusyButton>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
