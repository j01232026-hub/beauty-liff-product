"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import BusyButton from "@/components/busy-button";
import { createShopOnboardingAction } from "../actions";
import type { OnboardingFormState } from "@/lib/platform-types";
import styles from "../platform.module.css";

const INITIAL: OnboardingFormState = { ok: false, error: null, result: null };

export default function PlatformOnboardingForm() {
  const router = useRouter();
  const [state, formAction] = useActionState(
    createShopOnboardingAction,
    INITIAL,
  );

  useEffect(() => {
    if (state.ok && state.result) router.refresh();
  }, [state.ok, state.result, router]);

  return (
    <section className={styles.formCard} aria-labelledby="platform-onboard-title">
      <h2 id="platform-onboard-title" className={`${styles.sectionTitle} ${styles.serif}`}>
        平台開通新店家
      </h2>
      <p className={styles.sectionHint}>
        輸入店家 LINE 官方帳號與 LIFF 憑證（加密入庫），系統會產生一次性金鑰並寄到收件信箱。
        郵件只會包含金鑰與登入連結，不會寄送任何 token 或密鑰。
      </p>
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
              placeholder="例如：帑娜美學 信義店"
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
              placeholder="@nuna_beauty"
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
              一次性開通金鑰（只顯示此次，僅寄金鑰與登入連結）
            </p>
            <p className={styles.keyValue}>{state.result.key}</p>
            <p className={styles.keyMeta}>
              登入連結：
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
          </div>
        )}

        <div className={styles.formActions}>
          <p className={styles.formNote}>
            送出後將建立待開通店家並停用前台顯示，待店家完成 LINE 好友檢查、輸入金鑰及填寫店家資料後才啟用。
          </p>
          <BusyButton type="submit" className={styles.submitButton}>
            建立店家並寄出一次性金鑰
          </BusyButton>
        </div>
      </form>
    </section>
  );
}
