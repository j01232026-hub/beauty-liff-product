"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import BusyButton from "@/components/busy-button";
import {
  activateOnboardingKeyAction,
  resumeOwnerAdminAction,
} from "./actions";
import type { ActivateKeyState } from "@/lib/platform-types";
import styles from "./onboard.module.css";

type LiffSdk = {
  init: (options: { liffId: string }) => Promise<void>;
  isLoggedIn: () => boolean;
  login: (options?: { redirectUri?: string }) => void;
  getIDToken: () => string | null;
};

type OnboardUser = {
  lineUserId: string;
  displayName: string;
  pictureUrl: string;
};

type FriendStatus =
  | { ok: true; following: boolean }
  | { ok: false; error: string }
  | null;

type Props = {
  shopId: string;
  shopName: string;
  oaAddFriendUrl: string;
  ownerEmail: string;
  liffId: string;
  liffSdkUrl: string;
  lineLoginEnabled: boolean;
  onboardUser: OnboardUser | null;
  friendStatus: FriendStatus;
  setupCompleted: boolean;
  isOwner: boolean;
  initialKey: string;
};

const INITIAL_KEY_STATE: ActivateKeyState = { error: null };

function loadLiffSdk(src: string): Promise<LiffSdk> {
  const existing = (window as Window & { liff?: LiffSdk }).liff;
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      const liff = (window as Window & { liff?: LiffSdk }).liff;
      if (liff) resolve(liff);
      else reject(new Error("LINE LIFF SDK 載入失敗"));
    };
    script.onerror = () => reject(new Error("LINE LIFF SDK 載入失敗"));
    document.head.appendChild(script);
  });
}

export default function OnboardFlow({
  shopId,
  shopName,
  oaAddFriendUrl,
  ownerEmail,
  liffId,
  liffSdkUrl,
  lineLoginEnabled,
  onboardUser,
  friendStatus,
  setupCompleted,
  isOwner,
  initialKey,
}: Props) {
  const router = useRouter();
  const [loginBusy, setLoginBusy] = useState(false);
  const [checkBusy, setCheckBusy] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [keyState, keyAction] = useActionState(
    activateOnboardingKeyAction,
    INITIAL_KEY_STATE,
  );

  const following = friendStatus?.ok === true && friendStatus.following;
  const step = !onboardUser ? 1 : !following ? 2 : 3;

  async function handleLineLogin() {
    setClientError(null);
    if (!lineLoginEnabled || !liffId) {
      setClientError("LINE 登入尚未設定，請聯絡平台管理員。");
      return;
    }
    setLoginBusy(true);
    try {
      const liff = await loadLiffSdk(liffSdkUrl);
      try {
        await liff.init({ liffId });
      } catch {
        // 已由全站 LINE Provider 初始化時忽略重複 init
      }
      if (!liff.isLoggedIn()) {
        liff.login({ redirectUri: window.location.href });
        return;
      }
      const idToken = liff.getIDToken();
      if (!idToken) throw new Error("無法取得 LINE 登入驗證，請重新登入。");
      const response = await fetch("/api/onboard/line", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || "LINE 登入失敗，請稍後再試。");
      }
      router.refresh();
    } catch (error) {
      setClientError(
        error instanceof Error ? error.message : "LINE 登入失敗，請稍後再試。",
      );
    } finally {
      setLoginBusy(false);
    }
  }

  function handleRecheckFriend() {
    setCheckBusy(true);
    router.refresh();
    window.setTimeout(() => setCheckBusy(false), 1200);
  }

  return (
    <>
      <div className={styles.steps} aria-label="開通步驟">
        <span
          className={`${styles.step} ${
            step === 1 ? styles.stepActive : step > 1 ? styles.stepDone : ""
          }`}
        >
          1 LINE 登入
        </span>
        <span
          className={`${styles.step} ${
            step === 2 ? styles.stepActive : step > 2 ? styles.stepDone : ""
          }`}
        >
          2 加好友
        </span>
        <span
          className={`${styles.step} ${
            step === 3 ? styles.stepActive : ""
          }`}
        >
          3 輸入金鑰
        </span>
      </div>

      <div className={styles.body}>
        {step === 1 && (
          <>
            <h2 className={styles.sectionTitle}>先使用 LINE 登入</h2>
            <p className={styles.hint}>
              請使用店家管理員的 LINE 帳號登入，系統會確認你已加入 {shopName} 的 LINE
              官方帳號好友後，才開放輸入一次性金鑰。
            </p>
            {clientError && (
              <p className={styles.error} role="alert">
                {clientError}
              </p>
            )}
            <div className={styles.actions}>
              <BusyButton
                type="button"
                className={styles.primaryButton}
                disabled={loginBusy}
                onClick={handleLineLogin}
              >
                {loginBusy ? "登入中…" : "使用 LINE 登入"}
              </BusyButton>
            </div>
            <p className={styles.footerNote}>
              一次性金鑰會寄到 {ownerEmail || "平台登記的收件信箱"}，點擊 Email
              中的登入連結會自動帶入金鑰，不需複製貼上。
            </p>
          </>
        )}

        {step === 2 && onboardUser && (
          <>
            <div className={styles.userChip}>
              {onboardUser.pictureUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={onboardUser.pictureUrl}
                  alt=""
                  className={styles.avatar}
                />
              ) : (
                <span className={styles.avatarFallback} aria-hidden="true">
                  {Array.from(onboardUser.displayName)[0] ?? "L"}
                </span>
              )}
              <div className={styles.userMeta}>
                <span className={styles.userName}>
                  {onboardUser.displayName}
                </span>
                <span className={styles.userSub}>已使用 LINE 登入</span>
              </div>
            </div>
            <h2 className={styles.sectionTitle} style={{ marginTop: 16 }}>
              請先加入官方帳號好友
            </h2>
            <p className={styles.hint}>
              完成加入 {shopName} 官方帳號好友後，按下方「重新檢查」，通過才能輸入開通金鑰。
            </p>
            {friendStatus && !friendStatus.ok && (
              <p className={styles.error} role="alert">
                {friendStatus.error}
              </p>
            )}
            <div className={styles.actions}>
              <a
                href={oaAddFriendUrl}
                target="_blank"
                rel="noreferrer"
                className={styles.primaryButton}
              >
                加入官方帳號好友
              </a>
              <BusyButton
                type="button"
                className={styles.secondaryButton}
                disabled={checkBusy}
                onClick={handleRecheckFriend}
              >
                {checkBusy ? "檢查中…" : "我已加入，重新檢查"}
              </BusyButton>
            </div>
          </>
        )}

        {step === 3 && onboardUser && (
          <>
            <div className={styles.userChip}>
              {onboardUser.pictureUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={onboardUser.pictureUrl}
                  alt=""
                  className={styles.avatar}
                />
              ) : (
                <span className={styles.avatarFallback} aria-hidden="true">
                  {Array.from(onboardUser.displayName)[0] ?? "L"}
                </span>
              )}
              <div className={styles.userMeta}>
                <span className={styles.userName}>
                  {onboardUser.displayName}
                </span>
                <span className={styles.userSub}>已加入官方帳號好友</span>
              </div>
            </div>

            {setupCompleted ? (
              <>
                <h2 className={styles.sectionTitle} style={{ marginTop: 16 }}>
                  此店家已完成開通
                </h2>
                {isOwner ? (
                  <>
                    <p className={styles.hint}>
                      你是此店家的管理員，可直接進入後台；自己的管理員可直接編輯店家資料。
                    </p>
                    <form action={resumeOwnerAdminAction} className={styles.actions}>
                      <input type="hidden" name="shopId" value={shopId} />
                      <BusyButton type="submit" className={styles.primaryButton}>
                        進入後台
                      </BusyButton>
                    </form>
                  </>
                ) : (
                  <p className={styles.hint}>
                    一次性金鑰已使用完畢；若不是店家管理員，請聯絡平台管理員協助。
                  </p>
                )}
              </>
            ) : (
              <>
                <h2 className={styles.sectionTitle} style={{ marginTop: 16 }}>
                  {initialKey ? "金鑰已自動帶入" : "輸入一次性開通金鑰"}
                </h2>
                <p className={styles.hint}>
                  {initialKey
                    ? "已從 Email 連結自動帶入一次性金鑰，不需複製貼上；確認已加入官方帳號好友後，直接按下方按鈕即可完成開通。"
                    : "請輸入 Email 中的金鑰。驗證成功後會進入全新後台，先填寫店家資料（不需再填官方帳號欄位）。"}
                </p>
                {friendStatus && !friendStatus.ok && (
                  <p className={styles.error} role="alert">
                    {friendStatus.error}
                  </p>
                )}
                <form action={keyAction} className={styles.keyForm}>
                  <input type="hidden" name="shopId" value={shopId} />
                  <label className={styles.label} htmlFor="onboard-key">
                    一次性金鑰
                  </label>
                  <input
                    id="onboard-key"
                    name="key"
                    type="text"
                    required
                    autoComplete="off"
                    spellCheck={false}
                    defaultValue={initialKey}
                    placeholder="XXXX-XXXX-XXXX-XXXX"
                    className={styles.keyInput}
                  />
                  {(keyState.error || clientError) && (
                    <p className={styles.error} role="alert">
                      {keyState.error || clientError}
                    </p>
                  )}
                  <div className={styles.actions}>
                    <BusyButton type="submit" className={styles.primaryButton}>
                      驗證金鑰並開始設定
                    </BusyButton>
                  </div>
                </form>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
