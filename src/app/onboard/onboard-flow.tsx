"use client";

import { useActionState, useCallback, useEffect, useRef, useState } from "react";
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
  logout: () => void;
  getIDToken: () => string | null;
  getAccessToken: () => string | null;
};

const LINE_CALLBACK_PARAMS = [
  "code",
  "state",
  "error",
  "error_description",
  "liffClientId",
  "liffRedirectUri",
] as const;

function readJwtPayload(
  token: string | null | undefined,
): { exp?: number; iat?: number } | null {
  const raw = String(token ?? "").trim();
  const parts = raw.split(".");
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const binary = window.atob(
      base64 + "=".repeat((4 - (base64.length % 4)) % 4),
    );
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as {
      exp?: unknown;
      iat?: unknown;
    };
    return {
      exp: typeof payload.exp === "number" ? payload.exp : undefined,
      iat: typeof payload.iat === "number" ? payload.iat : undefined,
    };
  } catch {
    return null;
  }
}

// LINE 的 ID token 只有 1 小時有效，但 access token 有 30 天；LIFF 的
// isLoggedIn() 只看 access token、getIDToken() 也不檢查到期，因此必須自行檢查 exp。
function isLineIdTokenFresh(token: string | null | undefined): boolean {
  const payload = readJwtPayload(token);
  if (!payload || typeof payload.exp !== "number") return false;
  return payload.exp * 1000 > Date.now() + 30_000;
}

function buildLineLoginRedirectUri(): string {
  const url = new URL(window.location.href);
  for (const key of LINE_CALLBACK_PARAMS) url.searchParams.delete(key);
  return url.toString();
}

function clearLineCallbackParams(): void {
  try {
    const url = new URL(window.location.href);
    let changed = false;
    for (const key of LINE_CALLBACK_PARAMS) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (changed) {
      window.history.replaceState(
        {},
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
    }
  } catch {
    // ignore
  }
}

function hasLineCallbackParams(): boolean {
  const params = new URLSearchParams(window.location.search);
  return (
    params.has("code") ||
    params.has("state") ||
    params.has("error") ||
    params.has("liffClientId")
  );
}

const LINE_LOGIN_PENDING_KEY = "nuna:onboard:line-login-pending";
const LINE_LOGIN_PENDING_TTL_MS = 10 * 60 * 1000;

// 正式 LIFF 授權完成後會先回到站點根目錄（帶 liff.state），由全站 Provider
// 還原路徑導回 /onboard；用 sessionStorage 記住「剛從 LINE 登入回來」以便自動續登。
function setLineLoginPending(): void {
  try {
    window.sessionStorage.setItem(LINE_LOGIN_PENDING_KEY, String(Date.now()));
  } catch {
    // ignore
  }
}

function clearLineLoginPending(): void {
  try {
    window.sessionStorage.removeItem(LINE_LOGIN_PENDING_KEY);
  } catch {
    // ignore
  }
}

function hasPendingLineLogin(): boolean {
  try {
    const raw = window.sessionStorage.getItem(LINE_LOGIN_PENDING_KEY);
    if (!raw) return false;
    const at = Number(raw);
    if (!Number.isFinite(at) || Date.now() - at > LINE_LOGIN_PENDING_TTL_MS) {
      window.sessionStorage.removeItem(LINE_LOGIN_PENDING_KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

type OnboardUser = {
  lineUserId: string;
  displayName: string;
  pictureUrl: string;
};

type FriendStatus =
  | {
      ok: true;
      following: boolean;
      method: "linked_bot" | "verification_code";
      linkedBot: boolean;
      verification?: { code: string; expiresAt: number };
    }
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
  const [keyValue, setKeyValue] = useState(initialKey);
  const [autoFilled, setAutoFilled] = useState(Boolean(initialKey));
  const [copiedCode, setCopiedCode] = useState(false);
  const manualEditRef = useRef(false);
  const codeTimerRef = useRef<number | null>(null);
  const autoResumeRef = useRef(false);
  const storageKey = `nuna:onboard:key:${shopId}`;
  const reloginGuardKey = `nuna:onboard:relogin:${shopId}`;
  const [keyState, keyAction] = useActionState(
    activateOnboardingKeyAction,
    INITIAL_KEY_STATE,
  );

  const following = friendStatus?.ok === true && friendStatus.following;
  const step = !onboardUser ? 1 : !following ? 2 : 3;
  const showAutoFilled = autoFilled && keyValue.trim().length > 0;
  const verificationPending =
    step === 2 &&
    friendStatus?.ok === true &&
    friendStatus.method === "verification_code" &&
    !friendStatus.following;
  const verificationCode =
    verificationPending && friendStatus?.ok === true
      ? friendStatus.verification
      : undefined;
  const verificationMethod =
    friendStatus?.ok === true && friendStatus.method === "verification_code";

  useEffect(() => {
    return () => {
      if (codeTimerRef.current) window.clearTimeout(codeTimerRef.current);
    };
  }, []);

  // 驗證碼模式：店家傳送驗證碼到官方帳號後，webhook 會更新狀態；每 4 秒自動刷新，
  // 也可按「我已加入，重新檢查」立即查詢。
  useEffect(() => {
    if (!verificationPending) return;
    const timer = window.setInterval(() => router.refresh(), 4000);
    return () => window.clearInterval(timer);
  }, [verificationPending, router]);

  async function handleCopyVerificationCode(code: string) {
    const fallbackCopy = () => {
      const textarea = document.createElement("textarea");
      textarea.value = code;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      textarea.style.pointerEvents = "none";
      document.body.appendChild(textarea);
      textarea.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      document.body.removeChild(textarea);
      if (!ok) throw new Error("copy_failed");
    };
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(code);
      else fallbackCopy();
      setCopiedCode(true);
      if (codeTimerRef.current) window.clearTimeout(codeTimerRef.current);
      codeTimerRef.current = window.setTimeout(() => setCopiedCode(false), 2200);
    } catch {
      try {
        fallbackCopy();
        setCopiedCode(true);
      } catch {
        setCopiedCode(false);
      }
    }
  }

  // 進頁先保留 Email 連結帶入的金鑰；LINE 登入或跳去加好友回來若 query 參數遺失，
  // 仍可從 sessionStorage 還原，等加好友完成解鎖金鑰欄位後自動填入。
  useEffect(() => {
    const normalizeKey = (value: string | null | undefined) => {
      const normalized = (value ?? "").trim().toUpperCase();
      return /^[A-Z0-9-]{4,40}$/.test(normalized) ? normalized : "";
    };
    let cancelled = false;

    const hydrateStoredKey = () => {
      if (cancelled) return;
      let stored = "";
      try {
        stored = normalizeKey(window.sessionStorage.getItem(storageKey));
      } catch {
        stored = "";
      }
      const fromUrl = normalizeKey(
        new URLSearchParams(window.location.search).get("key"),
      );
      const candidate =
        fromUrl || stored || normalizeKey(initialKey);
      if (!candidate) return;
      try {
        window.sessionStorage.setItem(storageKey, candidate);
      } catch {
        // sessionStorage 不可用時仍保留網址帶入的 initialKey
      }
      if (!manualEditRef.current) {
        setKeyValue((current) => (current ? current : candidate));
        setAutoFilled(true);
      }
    };

    hydrateStoredKey();
    window.addEventListener("focus", hydrateStoredKey);
    window.addEventListener("pageshow", hydrateStoredKey);
    document.addEventListener("visibilitychange", hydrateStoredKey);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", hydrateStoredKey);
      window.removeEventListener("pageshow", hydrateStoredKey);
      document.removeEventListener("visibilitychange", hydrateStoredKey);
    };
  }, [initialKey, storageKey]);

  const startLineLogin = useCallback(
    async (auto: boolean) => {
      if (!auto) setClientError(null);
      if (!lineLoginEnabled || !liffId) {
        if (!auto) setClientError("LINE 登入尚未設定，請聯絡平台管理員。");
        return;
      }
      setLoginBusy(true);
      try {
        const liff = await loadLiffSdk(liffSdkUrl);
        const params = new URLSearchParams(window.location.search);
        if (params.get("error")) {
          clearLineCallbackParams();
          clearLineLoginPending();
          setClientError("LINE 登入已取消或未完成，請重新登入。");
          return;
        }
        try {
          await liff.init({ liffId });
        } catch (initError) {
          console.warn("[onboard] liff.init failed", initError);
          try {
            liff.logout();
          } catch {
            // ignore
          }
          clearLineCallbackParams();
          clearLineLoginPending();
          throw new Error("LINE 登入驗證已失效，請重新按「使用 LINE 登入」。");
        }

        const wasLoggedIn = liff.isLoggedIn();
        const idToken = wasLoggedIn ? liff.getIDToken() : null;
        if (!wasLoggedIn || !isLineIdTokenFresh(idToken)) {
          const hasCallback = hasLineCallbackParams();
          // 自動續登時若尚未登入（例如已清掉舊 token、但授權未完成），
          // 不要自動再跳 LINE 一次，避免使用者按返回鍵被困在重複跳轉。
          if (auto && !wasLoggedIn) {
            clearLineCallbackParams();
            clearLineLoginPending();
            setClientError(
              hasCallback
                ? "LINE 登入未完成，請重新按「使用 LINE 登入」。"
                : "LINE 登入已取消或未完成，請重新登入。",
            );
            return;
          }
          const payload = readJwtPayload(idToken);
          const nowSec = Math.floor(Date.now() / 1000);
          // 舊 access token 仍在時 liff.init 不會用新的 code 換 token，且過期的
          // ID token 會被 LINE verify 拒絕；先 logout 清掉狀態再重新授權。
          if (wasLoggedIn) {
            try {
              liff.logout();
            } catch {
              // ignore
            }
          }
          console.info(
            "[onboard] redirect to LINE login",
            JSON.stringify({
              reason: wasLoggedIn ? "id_token_stale" : "not_logged_in",
              tokenExp: payload?.exp ?? null,
              expiredAgoSec:
                typeof payload?.exp === "number"
                  ? Math.max(0, nowSec - payload.exp)
                  : null,
            }),
          );
          setLineLoginPending();
          liff.login({ redirectUri: buildLineLoginRedirectUri() });
          return;
        }

        const accessToken = liff.getAccessToken();
        const response = await fetch("/api/onboard/line", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idToken, accessToken, shopId }),
        });
        const data = (await response.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          reason?: string;
        } | null;
        if (!response.ok || !data?.ok) {
          const errorMessage =
            data?.error || "LINE 登入失敗，請稍後再試。";
          const staleToken =
            data?.reason === "token_expired" ||
            data?.reason === "token_invalid" ||
            data?.reason === "missing_token" ||
            (!data?.reason && /LINE 驗證失敗|LINE 登入已過期/.test(errorMessage));
          if (staleToken) {
            let alreadyRetried = false;
            try {
              alreadyRetried = Boolean(
                window.sessionStorage.getItem(reloginGuardKey),
              );
            } catch {
              alreadyRetried = false;
            }
            if (!alreadyRetried) {
              try {
                window.sessionStorage.setItem(
                  reloginGuardKey,
                  String(Date.now()),
                );
              } catch {
                // ignore
              }
              try {
                liff.logout();
              } catch {
                // ignore
              }
              console.warn(
                "[onboard] idToken rejected, retry LINE login",
                JSON.stringify({
                  status: response.status,
                  reason: data?.reason ?? null,
                  error: errorMessage,
                }),
              );
              setLineLoginPending();
              liff.login({ redirectUri: buildLineLoginRedirectUri() });
              return;
            }
            try {
              window.sessionStorage.removeItem(reloginGuardKey);
            } catch {
              // ignore
            }
          }
          throw new Error(errorMessage);
        }

        clearLineCallbackParams();
        clearLineLoginPending();
        try {
          window.sessionStorage.removeItem(reloginGuardKey);
        } catch {
          // ignore
        }
        console.info("[onboard] LINE login session created");
        router.refresh();
      } catch (error) {
        console.error("[onboard] LINE login failed", error);
        clearLineCallbackParams();
        clearLineLoginPending();
        setClientError(
          error instanceof Error
            ? error.message
            : "LINE 登入失敗，請稍後再試。",
        );
      } finally {
        setLoginBusy(false);
      }
    },
    [liffId, liffSdkUrl, lineLoginEnabled, reloginGuardKey, router, shopId],
  );

  // 從 LINE 授權頁導回時自動完成登入：可能是直接帶 code/state 回 /onboard，
  // 或正式 LIFF 先回根目錄再由全站 Provider 以 liff.state 導回（靠 pending 旗標）。
  useEffect(() => {
    if (!hasLineCallbackParams() && !hasPendingLineLogin()) return;
    const timer = window.setTimeout(() => {
      if (autoResumeRef.current) return;
      autoResumeRef.current = true;
      void startLineLogin(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [startLineLogin]);

  function handleLineLogin() {
    void startLineLogin(false);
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
              {verificationPending
                ? "請先加入官方帳號好友並傳送驗證碼"
                : "請先加入官方帳號好友"}
            </h2>
            <p className={styles.hint}>
              {verificationPending
                ? `因 LINE 登入頻道未連結官方帳號，無法自動查詢好友狀態。請先加入 ${shopName} 官方帳號好友，並把下方驗證碼傳送到 ${shopName} 的官方帳號聊天室；系統收到後會自動解鎖，也可按下方「我已加入，重新檢查」。`
                : `完成加入 ${shopName} 官方帳號好友後，按下方「重新檢查」，通過才能輸入開通金鑰。`}
            </p>
            {autoFilled && (
              <p className={styles.notice}>
                已保留 Email 連結中的一次性金鑰，加入好友完成後會自動帶入金鑰欄位，不需重新輸入或複製貼上。
              </p>
            )}
            {verificationCode && (
              <div className={styles.verifyBox}>
                <p className={styles.verifyLabel}>
                  好友驗證碼（傳送到官方帳號聊天室）
                </p>
                <p className={styles.verifyCode}>{verificationCode.code}</p>
                <button
                  type="button"
                  className={styles.copyCodeButton}
                  onClick={() =>
                    void handleCopyVerificationCode(verificationCode.code)
                  }
                >
                  {copiedCode ? "已複製" : "複製驗證碼"}
                </button>
                <p className={styles.verifyHint}>
                  驗證碼 15 分鐘內有效，請直接傳送此驗證碼給 {shopName}{" "}
                  官方帳號，不需加其他文字；收到後此頁會自動解鎖。
                </p>
              </div>
            )}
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
                <span className={styles.userSub}>
                  {verificationMethod ? "已完成好友驗證" : "已加入官方帳號好友"}
                </span>
              </div>
            </div>

            {setupCompleted && isOwner ? (
              <>
                <h2 className={styles.sectionTitle} style={{ marginTop: 16 }}>
                  此店家已完成開通
                </h2>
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
              <>
                <h2 className={styles.sectionTitle} style={{ marginTop: 16 }}>
                  {setupCompleted
                    ? "店主 LINE 重新綁定"
                    : showAutoFilled
                      ? "金鑰已自動帶入"
                      : "輸入一次性開通金鑰"}
                </h2>
                <p className={styles.hint}>
                  {setupCompleted
                    ? "此店家已完成開通。若平台已為你產生重新綁定金鑰，請確認目前使用本店 LINE 帳號登入並已加入官方帳號好友，輸入金鑰即可把本店店主 LINE 綁定更新為目前登入的帳號（只影響目前店家，不需刪店重開）。"
                    : showAutoFilled
                      ? "已從 Email 連結自動帶入一次性金鑰，不需複製貼上；確認已加入官方帳號好友後，直接按下方按鈕即可完成開通（仍可手動修改金鑰）。"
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
                    {setupCompleted ? "一次性重新綁定金鑰" : "一次性金鑰"}
                  </label>
                  <input
                    id="onboard-key"
                    name="key"
                    type="text"
                    required
                    autoComplete="off"
                    spellCheck={false}
                    value={keyValue}
                    onChange={(event) => {
                      manualEditRef.current = true;
                      setKeyValue(event.target.value);
                    }}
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
                      {setupCompleted ? "驗證金鑰並重新綁定" : "驗證金鑰並開始設定"}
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
