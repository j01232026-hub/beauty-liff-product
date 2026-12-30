"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import BusyButton from "@/components/busy-button";
import {
  updatePlatformShopLineAction,
  type PlatformLineState,
} from "@/app/platform/line-actions";
import styles from "@/app/platform/platform.module.css";

type LineConnectionInitial = {
  oaId: string;
  tokenMask: string;
  configured: boolean;
  secretMask: string;
  secretConfigured: boolean;
  liffId: string;
  liffConfigured: boolean;
  migrationMissing: boolean;
};

const INITIAL_STATE: PlatformLineState = { error: null, success: null };

export default function PlatformLineForm({
  shopId,
  shopName,
  initial,
}: {
  shopId: string;
  shopName: string;
  initial: LineConnectionInitial;
}) {
  const router = useRouter();
  const [oaId, setOaId] = useState(initial.oaId);
  const [liffId, setLiffId] = useState(initial.liffId);
  const [token, setToken] = useState("");
  const [channelSecret, setChannelSecret] = useState("");
  const [state, action, pending] = useActionState(
    async (prev: PlatformLineState, formData: FormData) => {
      const result = await updatePlatformShopLineAction(prev, formData);
      if (result.success) {
        setToken("");
        setChannelSecret("");
        router.refresh();
      }
      return result;
    },
    INITIAL_STATE,
  );
  const [testPending, setTestPending] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const handleTest = async () => {
    if (testPending) return;
    setTestPending(true);
    setTestResult(null);
    try {
      const response = await fetch("/api/platform/line-connection/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shopId, token }),
      });
      const data = (await response.json().catch(() => null)) as
        | { ok: true; displayName: string; basicId?: string }
        | { ok: false; error?: string }
        | null;
      if (!response.ok || !data || !data.ok) {
        setTestResult({
          ok: false,
          message:
            data && "error" in data && data.error
              ? data.error
              : "測試連線失敗，請稍後再試。",
        });
        return;
      }
      const basicId = data.basicId ? `（${data.basicId}）` : "";
      setTestResult({
        ok: true,
        message: `測試連線成功：${data.displayName}${basicId}`,
      });
    } catch {
      setTestResult({
        ok: false,
        message: "測試連線失敗，請檢查網路後再試。",
      });
    } finally {
      setTestPending(false);
    }
  };

  return (
    <form action={action} className={`${styles.formCard} ${styles.lineForm}`}>
      <input type="hidden" name="shopId" value={shopId} />
      <div className={styles.lineHead}>
        <div>
          <h2 className={`${styles.formTitle} ${styles.serif}`}>
            {shopName} 官方帳號
          </h2>
          <p className={styles.formHint}>
            設定官方帳號 ID、LIFF ID、Messaging API Access Token 與 Channel Secret；LIFF ID
            用於本店客人端 LINE 登入，Channel Secret 用於本店 Webhook 驗簽章，Token
            用於推播與官方帳號連線。LINE 連線只由平台最高管理員管理。
          </p>
        </div>
        <span
          className={initial.configured ? styles.badgeOn : styles.badgeOff}
        >
          {initial.configured ? "Token 已設定" : "Token 未設定"}
        </span>
      </div>

      {initial.migrationMissing && (
        <p className={styles.formError} role="alert">
          尚未套用 LINE 連線／平台開通 migration（0030、0031），儲存後才會生效。
        </p>
      )}

      <label className={styles.field}>
        <span>官方帳號 ID（@開頭）</span>
        <input
          name="line_oa_id"
          value={oaId}
          onChange={(event) => {
            setOaId(event.target.value);
            setTestResult(null);
          }}
          className={styles.fieldInput}
          maxLength={80}
          placeholder="例如 @nuna_beauty"
          autoComplete="off"
          spellCheck={false}
          required
        />
      </label>

      <label className={styles.field}>
        <span className={styles.lineTokenLabelRow}>
          <span>LIFF ID</span>
          <span className={styles.lineTokenHint}>
            {initial.liffConfigured ? "目前值（加密儲存）" : "尚未設定，請輸入 LIFF ID"}
          </span>
        </span>
        <input
          name="line_liff_id"
          type="text"
          value={liffId}
          onChange={(event) => setLiffId(event.target.value)}
          className={styles.fieldInput}
          maxLength={120}
          placeholder="1234567890-abcdefgh"
          autoComplete="off"
          spellCheck={false}
          required
        />
        <span className={styles.fieldHint}>格式：Channel ID-隨機字串</span>
      </label>

      <label className={styles.field}>
        <span className={styles.lineTokenLabelRow}>
          <span>Messaging API Access Token</span>
          <span className={styles.lineTokenHint}>
            {initial.configured ? "留空表示不變更" : "尚未設定，請輸入 Token"}
          </span>
        </span>
        <input
          name="line_messaging_token"
          type="password"
          value={token}
          onChange={(event) => {
            setToken(event.target.value);
            setTestResult(null);
          }}
          className={styles.fieldInput}
          maxLength={500}
          placeholder={
            initial.tokenMask
              ? initial.tokenMask
              : initial.configured
                ? "已設定（無法顯示末碼，建議重新輸入）"
                : "請輸入 Messaging API Access Token"
          }
          autoComplete="new-password"
          spellCheck={false}
        />
      </label>

      <label className={styles.field}>
        <span className={styles.lineTokenLabelRow}>
          <span>LINE Channel Secret</span>
          <span className={styles.lineTokenHint}>
            {initial.secretConfigured
              ? `已設定（${initial.secretMask || "••••••••••••"}），留空表示不變更`
              : "尚未設定，請輸入 Channel Secret"}
          </span>
        </span>
        <input
          name="line_channel_secret"
          type="password"
          value={channelSecret}
          onChange={(event) => setChannelSecret(event.target.value)}
          className={styles.fieldInput}
          maxLength={200}
          placeholder={
            initial.secretConfigured
              ? initial.secretMask || "已設定，留空表示不變更"
              : "請輸入 Messaging API Channel Secret"
          }
          autoComplete="new-password"
          spellCheck={false}
        />
        <span className={styles.fieldHint}>
          用於本店 Webhook 驗簽章；請填 LINE Developers Console 的 Messaging API Channel
          Secret。
        </span>
      </label>
      <p className={styles.secretNote}>
        Access Token 與 Channel Secret 皆以 AES-256-GCM 加密儲存，只顯示遮罩末碼，
        頁面原始碼與單店後台都看不到完整內容；Secret 留空送出不會變更原值。
      </p>

      {state.error && (
        <p className={styles.formError} role="alert">
          {state.error}
        </p>
      )}
      {state.success && (
        <p className={styles.notice} role="status">
          {state.success}
        </p>
      )}
      {state.webhookStatus && (
        <p
          className={
            state.webhookStatus.state === "active"
              ? styles.notice
              : state.webhookStatus.state === "inactive"
                ? styles.warning
                : styles.formError
          }
          role={state.webhookStatus.state === "active" ? "status" : "alert"}
        >
          {state.webhookStatus.state === "active"
            ? "Webhook 已完成：Webhook URL 已設定為本店專屬網址，且 LINE 的 Use webhook 已啟用。"
            : state.webhookStatus.state === "inactive"
              ? "差一步：請開 Use webhook 開關（Webhook URL 已設定完成，請到平台卡片依步驟開啟後按「重新檢查」）。"
              : `Webhook 設定失敗：${state.webhookStatus.reason || "未知原因"}（請到平台卡片按「重新設定」重試）。`}
        </p>
      )}

      <div className={styles.lineActions}>
        <BusyButton
          type="submit"
          className={styles.primaryButton}
          busy={pending}
          busyText="儲存中…"
        >
          儲存 LINE 連線
        </BusyButton>
        <BusyButton
          type="button"
          className={styles.secondaryButton}
          busy={testPending}
          busyText="測試中…"
          onClick={() => void handleTest()}
        >
          測試連線
        </BusyButton>
      </div>
      {testResult && (
        <p
          className={testResult.ok ? styles.notice : styles.formError}
          role={testResult.ok ? "status" : "alert"}
        >
          {testResult.message}
        </p>
      )}
    </form>
  );
}
