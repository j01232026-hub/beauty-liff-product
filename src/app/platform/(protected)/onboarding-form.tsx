"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import BusyButton from "@/components/busy-button";
import {
  createShopOnboardingAction,
  sendOnboardingActivationEmailAction,
  setupShopWebhookAction,
} from "../actions";
import type {
  OnboardingFormState,
  OnboardingSendEmailResult,
  PlatformShopWebhookStatus,
} from "@/lib/platform-types";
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
  const [webhookOverride, setWebhookOverride] = useState<{
    shopId: string;
    status: PlatformShopWebhookStatus;
  } | null>(null);
  const [webhookPending, setWebhookPending] = useState(false);
  const [webhookError, setWebhookError] = useState<{
    shopId: string;
    message: string;
  } | null>(null);
  const [emailOverride, setEmailOverride] = useState<{
    shopId: string;
    result: OnboardingSendEmailResult;
  } | null>(null);
  const [emailPending, setEmailPending] = useState(false);

  useEffect(() => {
    if (state.ok && state.result) router.refresh();
  }, [state.ok, state.result, router]);

  const currentShopId = state.result?.shopId ?? "";
  const effectiveWebhookStatus =
    (webhookOverride?.shopId === currentShopId
      ? webhookOverride.status
      : state.result?.webhookStatus) ?? null;
  const effectiveWebhookError =
    webhookError?.shopId === currentShopId ? webhookError.message : null;
  const emailState =
    emailOverride?.shopId === currentShopId ? emailOverride.result : null;
  const webhookActive = effectiveWebhookStatus?.state === "active";
  const webhookInactive = effectiveWebhookStatus?.state === "inactive";

  async function handleWebhookAction() {
    if (webhookPending || !state.result) return;
    const shopId = state.result.shopId;
    setWebhookPending(true);
    setWebhookError(null);
    try {
      const formData = new FormData();
      formData.set("shopId", shopId);
      const result = await setupShopWebhookAction(formData);
      setWebhookOverride({ shopId, status: result.status });
      if (!result.ok && result.status.state !== "inactive") {
        setWebhookError({
          shopId,
          message: `Webhook 設定失敗：${result.error || result.status.reason || "請稍後重試。"}`,
        });
      }
      router.refresh();
    } catch {
      setWebhookError({
        shopId,
        message: "Webhook 設定失敗，請稍後再試。",
      });
    } finally {
      setWebhookPending(false);
    }
  }

  async function handleSendEmail() {
    if (emailPending || !state.result) return;
    const shopId = state.result.shopId;
    setEmailPending(true);
    setEmailOverride(null);
    try {
      const formData = new FormData();
      formData.set("shopId", shopId);
      formData.set("key", state.result.key);
      const result = await sendOnboardingActivationEmailAction(formData);
      setEmailOverride({ shopId, result });
    } catch {
      setEmailOverride({
        shopId,
        result: {
          ok: false,
          error: "寄送開通信失敗，請稍後再試。",
          emailStatus: "failed",
          emailDetail: "",
          recipientEmail: state.result.recipientEmail,
        },
      });
    } finally {
      setEmailPending(false);
    }
  }

  const oamResponseUrl = state.result?.lineOaId
    ? `https://manager.line.biz/account/${state.result.lineOaId}/setting/response`
    : "https://manager.line.biz/";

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
          平台層與單店後台分開管理：開通新用戶、產生一次性金鑰並於 Webhook
          完成後才寄給客戶、管理 LINE 資料；店家輸入金鑰並填完資料後才會綁定並啟用後台。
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
              填寫店家與 LINE 官方帳號資料（憑證加密入庫），送出後會產生一次性金鑰；
              確認 Webhook 完成後才會出現郵件內容與寄出按鈕，郵件不會寄送 token 或密鑰。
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
              <div className={styles.onboardingComplete} role="status">
                {effectiveWebhookStatus && (
                  <div
                    className={`${styles.webhookStatusBox} ${
                      webhookActive
                        ? styles.webhookStatusActive
                        : webhookInactive
                          ? styles.webhookStatusInactive
                          : styles.webhookStatusFailed
                    }`}
                  >
                    <div className={styles.webhookStatusHead}>
                      <p className={styles.webhookStatusLabel}>
                        {webhookActive
                          ? "Webhook 已完成"
                          : webhookInactive
                            ? "差一步：請開 Use webhook 開關"
                            : "Webhook 設定失敗"}
                      </p>
                      <span
                        className={`${styles.badge} ${
                          webhookActive
                            ? styles.badgeActive
                            : webhookInactive
                              ? styles.badgePending
                              : styles.badgeDisabled
                        }`}
                      >
                        {webhookActive
                          ? "已完成"
                          : webhookInactive
                            ? "待開開關"
                            : "失敗"}
                      </span>
                    </div>
                    <p className={styles.webhookStatusText}>
                      {webhookActive
                        ? "Webhook URL 已設定為本店專屬網址，且 LINE 的 Use webhook 已啟用。"
                        : webhookInactive
                          ? effectiveWebhookStatus.reason ||
                            "Webhook URL 已設定為本店專屬網址，但 LINE 的 Use webhook 開關尚未開啟。"
                          : `失敗原因：${effectiveWebhookStatus.reason || "尚未設定 Webhook。"}`}
                    </p>
                    {webhookInactive && (
                      <div className={styles.webhookGuide}>
                        <p className={styles.webhookGuideTitle}>
                          請開啟 Use webhook 開關（LINE 官方 API 只能設定 URL，無法代開）：
                        </p>
                        <ol className={styles.webhookSteps}>
                          <li>
                            到{" "}
                            <a
                              href="https://developers.line.biz/console/"
                              target="_blank"
                              rel="noreferrer"
                            >
                              LINE Developers Console
                            </a>{" "}
                            選擇本店 Messaging API channel →「Messaging API」分頁 →
                            開啟「Use webhook」。
                          </li>
                          <li>
                            到{" "}
                            <a
                              href={oamResponseUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              LINE Official Account Manager 回應設定
                            </a>{" "}
                            → 開啟「Webhook」。
                          </li>
                          <li>
                            回到上方按「重新檢查」，狀態更新為「Webhook
                            已完成」後才會出現郵件內容與寄出按鈕。
                          </li>
                        </ol>
                      </div>
                    )}
                    {effectiveWebhookError && (
                      <p className={styles.webhookError} role="alert">
                        {effectiveWebhookError}
                      </p>
                    )}
                    {!webhookActive && (
                      <button
                        type="button"
                        className={styles.webhookSetupButton}
                        disabled={webhookPending}
                        onClick={() => void handleWebhookAction()}
                      >
                        {webhookPending
                          ? "設定中…"
                          : webhookInactive
                            ? "重新檢查"
                            : "重新設定"}
                      </button>
                    )}
                  </div>
                )}

                {webhookActive && (
                  <div className={`${styles.keyCard} ${styles.sendMailSection}`}>
                    <h4 className={`${styles.sendMailTitle} ${styles.serif}`}>
                      發送開通信
                    </h4>
                    <p className={styles.sendMailIntro}>
                      Webhook 已完成，現在可以將一次性開通金鑰與登入連結寄給客戶。
                    </p>
                    <div className={styles.sendMailPreview}>
                      <p className={styles.keyLabel}>收件人</p>
                      <p className={styles.sendMailValue}>
                        {state.result.recipientEmail}
                      </p>
                      <p className={styles.keyLabel}>主旨</p>
                      <p className={styles.sendMailValue}>
                        【美業通mini】{state.result.shopName} 後台開通金鑰
                      </p>
                      <p className={styles.keyLabel}>
                        一次性開通金鑰（只顯示此次；郵件僅寄金鑰與登入連結）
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
                    </div>
                    <button
                      type="button"
                      className={`${styles.submitButton} ${styles.sendMailButton}`}
                      disabled={emailPending}
                      onClick={() => void handleSendEmail()}
                    >
                      {emailPending
                        ? "寄送中…"
                        : emailState?.emailStatus === "sent"
                          ? "重新寄出開通信"
                          : "寄出開通信"}
                    </button>
                    {emailState && (
                      <p
                        className={
                          emailState.emailStatus === "sent"
                            ? styles.success
                            : styles.error
                        }
                        role={emailState.emailStatus === "sent" ? "status" : "alert"}
                      >
                        {emailState.emailStatus === "sent"
                          ? `已寄出至 ${emailState.recipientEmail || state.result.recipientEmail}（僅含金鑰與登入連結，未寄送 token）。`
                          : emailState.emailStatus === "skipped"
                            ? `寄信服務未設定（${emailState.emailDetail}），請自行提供上方金鑰與連結給店家；郵件內容不含 token。`
                            : `寄信失敗（${emailState.emailDetail || emailState.error || "未知原因"}），請自行提供上方金鑰與連結給店家；郵件內容不含 token。`}
                      </p>
                    )}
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
                  </div>
                )}
              </div>
            )}

            <div className={styles.formActions}>
              <p className={styles.formNote}>
                送出後將建立待開通店家並停用前台顯示，確認 Webhook
                完成後才會出現郵件內容與寄出按鈕；待店家完成 LINE
                好友檢查、輸入金鑰及填寫店家資料後才啟用。
              </p>
              <BusyButton type="submit" className={styles.submitButton}>
                建立店家並產生一次性金鑰
              </BusyButton>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
