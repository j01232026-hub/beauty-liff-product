"use client";

import {
  useActionState,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import BusyButton from "@/components/busy-button";
import {
  activateOnboardingLinkAction,
  resumeOwnerAdminAction,
} from "./actions";
import type { ActivateKeyState } from "@/lib/platform-types";
import {
  clearOnboardLoginAttempt,
  clearOnboardLoginPending,
  forgetOnboardLink,
  hasOnboardLoginAttempt,
  hasOnboardLoginPending,
  markOnboardLoginAttempt,
  markOnboardLoginPending,
  rememberOnboardLink,
} from "@/lib/onboard-browser-context";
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

function isLineInAppBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return /\bLine\//i.test(navigator.userAgent);
}

type LineLoginMode = "manual" | "resume" | "line-auto";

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
  oaMessageUrl: string;
  ownerEmail: string;
  liffId: string;
  liffSdkUrl: string;
  lineLoginEnabled: boolean;
  onboardUser: OnboardUser | null;
  friendStatus: FriendStatus;
  setupCompleted: boolean;
  isOwner: boolean;
  linkToken: string;
  initialInLineClient: boolean;
  liffAdminUrl: string;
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
  oaMessageUrl,
  ownerEmail,
  liffId,
  liffSdkUrl,
  lineLoginEnabled,
  onboardUser,
  friendStatus,
  setupCompleted,
  isOwner,
  linkToken,
  initialInLineClient,
  liffAdminUrl,
}: Props) {
  const router = useRouter();
  const [loginBusy, setLoginBusy] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [autoLoginStatus, setAutoLoginStatus] = useState<
    "idle" | "running" | "failed"
  >(
    initialInLineClient && lineLoginEnabled && !onboardUser
      ? "running"
      : "idle",
  );
  const [autoPending, startAutoTransition] = useTransition();
  const autoResumeRef = useRef(false);
  const autoSubmittedRef = useRef(false);
  const initialAutoRef = useRef(false);
  const liffHandoffRef = useRef(false);
  const reloginGuardKey = `nuna:onboard:relogin:${shopId}`;
  const [linkState, linkAction] = useActionState(
    activateOnboardingLinkAction,
    INITIAL_KEY_STATE,
  );

  const following = friendStatus?.ok === true && friendStatus.following;
  const step = !onboardUser ? 1 : !following ? 2 : 3;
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
  const friendActionUrl =
    verificationPending && oaMessageUrl ? oaMessageUrl : oaAddFriendUrl;
  const liffHandoffReady = Boolean(
    liffAdminUrl &&
      onboardUser &&
      following &&
      (linkState.ok || (setupCompleted && isOwner)),
  );

  // LINE 內完成登入與好友確認後，直接以該店 LIFF 入口前往 LINE 後台；
  // 外部瀏覽器不自動跳走，改顯示「在 LINE 開啟後台」大按鈕。
  useEffect(() => {
    if (!liffHandoffReady || !liffAdminUrl) return;
    if (!initialInLineClient && !isLineInAppBrowser()) return;
    if (liffHandoffRef.current) return;
    liffHandoffRef.current = true;
    console.info(
      "[onboard] redirect to LIFF admin",
      JSON.stringify({
        event: "redirect_liff_admin",
        shopId,
        liffId,
        targetPath: "/liff/owner",
        result: "ok",
      }),
    );
    window.location.replace(liffAdminUrl);
  }, [
    initialInLineClient,
    liffAdminUrl,
    liffHandoffReady,
    liffId,
    shopId,
  ]);

  // 好友狀態尚未通過時，回到頁面（focus／visibilitychange／pageshow）或每 4 秒
  // 自動重新查詢；已是好友或備援驗證碼經 webhook 通過後都自動進入下一步，不需手動檢查。
  useEffect(() => {
    if (!onboardUser || following) return;
    const refresh = () => router.refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = window.setInterval(refresh, 4000);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [following, onboardUser, router]);

  // 已是好友（linked bot API 或備援驗證碼通過）→ 自動完成開通並直接進填資料，
  // 不再顯示驗證步驟或手動完成按鈕。
  const shouldAutoComplete =
    Boolean(onboardUser) && following && !(setupCompleted && isOwner);
  useEffect(() => {
    if (!shouldAutoComplete || autoSubmittedRef.current) return;
    autoSubmittedRef.current = true;
    const formData = new FormData();
    formData.set("shopId", shopId);
    formData.set("token", linkToken);
    formData.set("auto", "1");
    startAutoTransition(() => {
      linkAction(formData);
    });
  }, [
    linkAction,
    linkToken,
    shouldAutoComplete,
    shopId,
    startAutoTransition,
  ]);

  const startLineLogin = useCallback(
    async (mode: LineLoginMode) => {
      if (mode === "manual") {
        setClientError(null);
        setAutoLoginStatus("running");
      }
      if (!lineLoginEnabled || !liffId) {
        clearOnboardLoginPending();
        setAutoLoginStatus("failed");
        setClientError("LINE 登入尚未設定，請聯絡平台管理員。");
        return;
      }
      setLoginBusy(true);
      try {
        const liff = await loadLiffSdk(liffSdkUrl);
        const params = new URLSearchParams(window.location.search);
        if (params.get("error")) {
          clearLineCallbackParams();
          clearOnboardLoginPending();
          setAutoLoginStatus("failed");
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
          clearOnboardLoginPending();
          throw new Error("LINE 登入驗證已失效，請重新按「重試 LINE 登入」。");
        }

        const wasLoggedIn = liff.isLoggedIn();
        const idToken = wasLoggedIn ? liff.getIDToken() : null;
        const accessToken = liff.getAccessToken();
        if (!wasLoggedIn || !isLineIdTokenFresh(idToken)) {
          const hasCallback = hasLineCallbackParams();
          // 自動續登時若尚未登入（授權碼已失效／遺失），不要自動再跳 LINE 一次，
          // 直接顯示明確原因與重試按鈕。
          if (mode === "resume" && !wasLoggedIn) {
            clearLineCallbackParams();
            clearOnboardLoginPending();
            setAutoLoginStatus("failed");
            setClientError(
              hasCallback
                ? "LINE 登入未完成，請按「重試 LINE 登入」再試一次。"
                : "LINE 登入已取消或未完成，請重新登入。",
            );
            return;
          }
          // 自動啟動（LINE 內首次自動登入、或授權回來後 token 失效）只允許
          // 自動重新導向一次；再次失敗就停下來顯示原因與重試按鈕。
          if (mode !== "manual") {
            if (hasOnboardLoginAttempt(shopId)) {
              clearLineCallbackParams();
              clearOnboardLoginPending();
              setAutoLoginStatus("failed");
              setClientError(
                wasLoggedIn
                  ? "LINE 登入狀態已過期，請按「重試 LINE 登入」重新登入。"
                  : "LINE 自動登入未完成，請按「重試 LINE 登入」再試一次。",
              );
              return;
            }
            markOnboardLoginAttempt(shopId);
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
          const redirectUri = buildLineLoginRedirectUri();
          markOnboardLoginPending(shopId);
          liff.login({ redirectUri });
          return;
        }

        const requestBody = {
          idToken,
          accessToken,
          shopId,
          token: linkToken,
        };
        let response: Response;
        try {
          response = await fetch("/api/onboard/line", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(requestBody),
          });
        } catch {
          throw new Error("無法連線至 LINE 登入服務，請檢查網路後再試。");
        }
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
              markOnboardLoginPending(shopId);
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
        clearOnboardLoginPending();
        clearOnboardLoginAttempt(shopId);
        forgetOnboardLink(shopId);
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
        clearOnboardLoginPending();
        setAutoLoginStatus("failed");
        setClientError(
          error instanceof Error
            ? error.message
            : "LINE 登入失敗，請稍後再試。",
        );
      } finally {
        setLoginBusy(false);
      }
    },
    [
      liffId,
      liffSdkUrl,
      lineLoginEnabled,
      linkToken,
      reloginGuardKey,
      router,
      shopId,
    ],
  );

  // 在有效開通頁面保存連結 token，登入中途經站點根目錄時可還原。
  useEffect(() => {
    if (linkToken) rememberOnboardLink(shopId, linkToken);
  }, [linkToken, shopId]);

  // 從 LINE 授權頁導回時自動完成登入：可能是直接帶 code/state 回 /onboard，
  // 或正式 LIFF 先回根目錄再由全站 Provider 以 liff.state 導回（靠 pending 旗標）。
  useEffect(() => {
    if (onboardUser) return;
    const callback = hasLineCallbackParams();
    const pending = hasOnboardLoginPending(shopId);
    if (!callback && !pending) return;
    if (autoResumeRef.current) return;
    const timer = window.setTimeout(() => {
      autoResumeRef.current = true;
      setAutoLoginStatus("running");
      void startLineLogin("resume");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [onboardUser, shopId, startLineLogin]);

  // 在 LINE 內開啟專屬開通連結時自動走 LIFF 登入一次，不顯示登入按鈕。
  useEffect(() => {
    if (onboardUser || autoResumeRef.current) return;
    const inLine = initialInLineClient || isLineInAppBrowser();
    if (!inLine) return;
    if (hasLineCallbackParams() || hasOnboardLoginPending(shopId)) return;
    const timer = window.setTimeout(() => {
      if (autoResumeRef.current || initialAutoRef.current) return;
      if (!lineLoginEnabled) {
        setAutoLoginStatus("failed");
        setClientError("LINE 登入尚未設定，請聯絡平台管理員。");
        return;
      }
      initialAutoRef.current = true;
      if (hasOnboardLoginAttempt(shopId)) {
        setAutoLoginStatus("failed");
        setClientError("LINE 自動登入未完成，請按「重試 LINE 登入」再試一次。");
        return;
      }
      setAutoLoginStatus("running");
      void startLineLogin("line-auto");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialInLineClient, lineLoginEnabled, onboardUser, shopId, startLineLogin]);

  function handleLineLogin() {
    setClientError(null);
    clearOnboardLoginAttempt(shopId);
    clearOnboardLoginPending();
    try {
      window.sessionStorage.removeItem(reloginGuardKey);
    } catch {
      // ignore
    }
    setAutoLoginStatus("running");
    void startLineLogin("manual");
  }

  return (
    <>
      <div className={styles.steps} aria-label="開通步驟">
        {following ? (
          <>
            <span className={`${styles.step} ${styles.stepDone}`}>
              1 LINE 登入
            </span>
            <span className={`${styles.step} ${styles.stepActive}`}>
              2 填寫店家資料
            </span>
          </>
        ) : (
          <>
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
              2 好友確認
            </span>
            <span
              className={`${styles.step} ${
                step === 3 ? styles.stepActive : ""
              }`}
            >
              3 填寫店家資料
            </span>
          </>
        )}
      </div>

      <div className={styles.body}>
        {step === 1 && (
          <>
            <h2 className={styles.sectionTitle}>先使用 LINE 登入</h2>
            <p className={styles.hint}>
              請使用店家管理員的 LINE 帳號登入，系統會確認你已加入 {shopName} 的 LINE
              官方帳號好友後，才能完成後台開通。
            </p>
            {clientError && (
              <p className={styles.error} role="alert">
                {clientError}
              </p>
            )}
            {autoLoginStatus === "running" ? (
              <p className={styles.friendAutoHint}>
                正在使用 LINE 登入，請稍候…
              </p>
            ) : (
              <div className={styles.actions}>
                <BusyButton
                  type="button"
                  className={styles.primaryButton}
                  disabled={loginBusy}
                  onClick={handleLineLogin}
                >
                  {loginBusy
                    ? "登入中…"
                    : clientError
                      ? "重試 LINE 登入"
                      : "使用 LINE 登入"}
                </BusyButton>
              </div>
            )}
            <p className={styles.footerNote}>
              專屬開通連結已寄到 {ownerEmail || "平台登記的收件信箱"}，點擊 Email
              中的連結即可開啟本頁，不需輸入金鑰。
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
              加入好友並驗證
            </h2>
            <p className={styles.friendLead}>
              {verificationPending
                ? `請按下方按鈕加入 ${shopName} 官方帳號好友並送出驗證碼`
                : `請按下方按鈕加入 ${shopName} 官方帳號好友`}
            </p>
            {verificationPending ? (
              <p className={styles.hint}>
                官方帳號對話框會自動預填驗證碼，打開後只要按「送出」即可。
              </p>
            ) : (
              <p className={styles.hint}>
                加入後回到此頁會自動確認，不需再手動檢查。
              </p>
            )}
            {verificationCode && (
              <div className={styles.verifyBox}>
                <p className={styles.verifyActionCallout}>
                  請按下方按鈕驗證，並將預填驗證碼送出
                  <svg
                    className={styles.verifySendIcon}
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path
                      fill="currentColor"
                      d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"
                    />
                  </svg>
                </p>
                <p className={styles.verifyCode}>{verificationCode.code}</p>
                <p className={styles.verifyHint}>
                  驗證碼 15 分鐘內有效；按下方按鈕開啟 {shopName}{" "}
                  官方帳號對話框後直接按送出，回到此頁會自動解鎖。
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
                href={friendActionUrl}
                target="_blank"
                rel="noreferrer"
                className={`${styles.primaryButton} ${styles.friendButton}`}
              >
                加入好友並驗證
              </a>
            </div>
            <p className={styles.friendAutoHint}>
              加入或送出後回到此頁，系統會自動確認並直接進入填寫店家資料。
            </p>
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

            {liffHandoffReady ? (
              <>
                <h2 className={styles.sectionTitle} style={{ marginTop: 16 }}>
                  開通完成，請在 LINE 開啟後台
                </h2>
                <p className={styles.hint}>
                  店鋪資料與後台功能需在 LINE 內操作，請按下方按鈕開啟 LINE 後台。
                </p>
                {initialInLineClient ? (
                  <p className={styles.friendAutoHint}>
                    正在前往 LINE 後台…
                  </p>
                ) : (
                  <div className={styles.actions}>
                    <a
                      href={liffAdminUrl}
                      className={`${styles.primaryButton} ${styles.friendButton}`}
                    >
                      在 LINE 開啟後台
                    </a>
                  </div>
                )}
              </>
            ) : setupCompleted && isOwner ? (
              <>
                <h2 className={styles.sectionTitle} style={{ marginTop: 16 }}>
                  此店家已完成開通
                </h2>
                <p className={styles.hint}>
                  你是此店家的管理員，可直接進入後台；自己的管理員可直接編輯店家資料。
                </p>
                <form action={resumeOwnerAdminAction} className={styles.actions}>
                  <input type="hidden" name="shopId" value={shopId} />
                  <input type="hidden" name="token" value={linkToken} />
                  <BusyButton type="submit" className={styles.primaryButton}>
                    進入後台
                  </BusyButton>
                </form>
              </>
            ) : (
              <>
                <h2 className={styles.sectionTitle} style={{ marginTop: 16 }}>
                  {setupCompleted ? "店主 LINE 重新綁定" : "正在進入填寫店家資料"}
                </h2>
                <p className={styles.friendLead}>
                  好友狀態已確認，系統會自動完成開通並直接進入填寫店家資料。
                </p>
                {linkState.error || clientError ? (
                  <>
                    <p className={styles.error} role="alert">
                      {linkState.error || clientError}
                    </p>
                    <form action={linkAction} className={styles.actions}>
                      <input type="hidden" name="shopId" value={shopId} />
                      <input type="hidden" name="token" value={linkToken} />
                      <input type="hidden" name="auto" value="1" />
                      <BusyButton type="submit" className={styles.primaryButton}>
                        {setupCompleted
                          ? "重新完成店主 LINE 綁定"
                          : "重新完成開通並開始設定"}
                      </BusyButton>
                    </form>
                  </>
                ) : linkState.ok && !liffAdminUrl ? (
                  <p className={styles.error} role="alert">
                    後台 LIFF 尚未設定完成，請聯絡平台管理員。
                  </p>
                ) : (
                  <p className={styles.friendAutoHint}>
                    {autoPending
                      ? "正在完成開通，請稍候…"
                      : "正在自動完成開通，請稍候…"}
                  </p>
                )}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
