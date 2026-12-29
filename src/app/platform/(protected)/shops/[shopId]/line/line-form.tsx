"use client";

import { useActionState, useEffect, useState } from "react";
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
  const [state, action, pending] = useActionState(
    updatePlatformShopLineAction,
    INITIAL_STATE,
  );
  const [oaId, setOaId] = useState(initial.oaId);
  const [token, setToken] = useState("");
  const [testPending, setTestPending] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (state.success) router.refresh();
  }, [state.success, router]);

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
            設定官方帳號 ID 與 Messaging API Access Token；客人端「先諮詢」會開啟 LINE
            官方帳號並帶入預填訊息。LINE 連線只由平台最高管理員管理。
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
          尚未套用 LINE 連線 migration（20261223_0030_line_connection.sql），儲存後才會生效。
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
      <p className={styles.secretNote}>
        Token 以 AES-256-GCM 加密儲存，只顯示末碼，頁面原始碼與單店後台都看不到完整
        Token。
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
