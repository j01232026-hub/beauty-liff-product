"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import BusyButton from "@/components/busy-button";
import { useGlobalLoading } from "@/components/global-loading";
import { buildLiffStateTargetUrl, parseLiffStatePath } from "@/lib/liff-path";
import { recallOnboardLink } from "@/lib/onboard-browser-context";
import { clearClientDataCache } from "@/lib/client-data-cache";
import styles from "./line-auth.module.css";

type LiffSdk = {
  init: (config: { liffId: string }) => Promise<void>;
  isLoggedIn: () => boolean;
  login: (options?: { redirectUri?: string }) => void;
  getIDToken: () => string | null;
};

declare global {
  interface Window {
    liff?: LiffSdk;
  }
}

type LineAuthContextValue = {
  enabled: boolean;
  busy: boolean;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  showNotice: (message: string) => void;
};

const LineAuthContext = createContext<LineAuthContextValue | null>(null);
const SDK_LOAD_TIMEOUT_MS = 8000;
const LIFF_INIT_TIMEOUT_MS = 10000;
const AUTH_REQUEST_TIMEOUT_MS = 15000;

export function useLineAuth(): LineAuthContextValue {
  const value = useContext(LineAuthContext);
  if (!value) {
    throw new Error("useLineAuth must be used inside LineAuthProvider");
  }
  return value;
}

type LoginApiResponse = {
  ok?: boolean;
  connected?: boolean;
  needsPhone?: boolean;
  pendingToken?: string;
  error?: string;
  code?: string;
};

let liffScriptPromise: Promise<void> | null = null;
let liffStateRestorePromise: Promise<string | null> | null = null;

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function clearLineCallbackParams() {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    let changed = false;
    for (const key of ["code", "state", "error", "error_description"]) {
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

function loadLiffSdk(src: string): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.liff) return Promise.resolve();
  if (liffScriptPromise) return liffScriptPromise;

  liffScriptPromise = new Promise<void>((resolve, reject) => {
    // 重試時先移除上次失敗的 script，避免對已失敗節點掛 listener 而永遠 pending
    document
      .querySelectorAll('script[data-line-liff="true"]')
      .forEach((node) => node.remove());

    const script = document.createElement("script");
    let settled = false;
    let timer = 0;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (error) {
        liffScriptPromise = null;
        script.remove();
        reject(error);
      } else {
        resolve();
      }
    };

    timer = window.setTimeout(() => {
      finish(
        new Error("LINE 登入程式載入逾時，請檢查網路後再試。"),
      );
    }, SDK_LOAD_TIMEOUT_MS);

    script.addEventListener(
      "load",
      () => {
        if (window.liff) {
          finish();
        } else {
          finish(new Error("LINE 登入程式載入失敗，請稍後再試。"));
        }
      },
      { once: true },
    );
    script.addEventListener(
      "error",
      () => {
        finish(new Error("LINE 登入程式載入失敗，請檢查網路後再試。"));
      },
      { once: true },
    );

    script.src = src;
    script.async = true;
    script.dataset.lineLiff = "true";
    document.head.appendChild(script);
  });
  return liffScriptPromise;
}

async function initLiff(liffId: string, sdkUrl: string): Promise<LiffSdk> {
  await loadLiffSdk(sdkUrl);
  const sdk = window.liff;
  if (!sdk) throw new Error("LINE 登入程式載入失敗，請稍後再試。");
  try {
    await withTimeout(
      sdk.init({ liffId }),
      LIFF_INIT_TIMEOUT_MS,
      "LINE 登入初始化逾時，請稍後再試。",
    );
  } catch (error) {
    console.error("[line-auth] liff.init failed", error);
    if (error instanceof Error && error.message.includes("逾時")) {
      throw error;
    }
    throw new Error(
      "LINE 登入初始化失敗，請確認 LIFF Endpoint 與網域設定後再試。",
    );
  }
  return sdk;
}

function normalizeComparableUrl(url: URL): string {
  const cleaned = new URL(url.href);
  for (const key of [...cleaned.searchParams.keys()]) {
    if (key.startsWith("liff.")) cleaned.searchParams.delete(key);
  }
  return `${cleaned.pathname}${cleaned.search}${cleaned.hash}`;
}

// 從 LIFF URL 進入時，LINE 會先轉導到 Endpoint 根目錄並把原路徑放在 liff.state；
// `liff.init()` 完成後會由 SDK 轉導到正確路徑；若 SDK 未轉導或初始化失敗，再由前端 fallback 導頁。
async function restoreLiffStatePath(
  liffId: string,
  liffSdkUrl: string,
): Promise<string | null> {
  const initial = new URL(window.location.href);
  if (!initial.searchParams.get("liff.state")) return null;
  try {
    await initLiff(liffId, liffSdkUrl);
  } catch (error) {
    console.warn("[line-auth] liff.state init failed, fallback to path restore", error);
  }
  const current = new URL(window.location.href);
  const stateValue = current.searchParams.get("liff.state");
  if (!stateValue) return null;
  const targetUrl = buildLiffStateTargetUrl(
    stateValue,
    window.location.origin,
  );
  if (!targetUrl) return null;
  const target = new URL(targetUrl);
  if (
    target.pathname === current.pathname &&
    normalizeComparableUrl(target) === normalizeComparableUrl(current)
  ) {
    return null;
  }
  return targetUrl;
}

async function postLineAuth(
  path: string,
  body: Record<string, unknown>,
): Promise<LoginApiResponse> {
  const controller = new AbortController();
  const timer = window.setTimeout(
    () => controller.abort(),
    AUTH_REQUEST_TIMEOUT_MS,
  );
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
    });
    const data = (await response.json().catch(() => null)) as
      | LoginApiResponse
      | null;
    if (!data) {
      return {
        ok: false,
        error:
          response.status >= 500
            ? "LINE 登入服務暫時無法使用，請稍後再試。"
            : `LINE 登入失敗（HTTP ${response.status}）。`,
      };
    }
    if (!response.ok && data.ok !== false) {
      return {
        ok: false,
        error: `LINE 登入失敗（HTTP ${response.status}）。`,
      };
    }
    return data;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return {
        ok: false,
        error: "LINE 登入驗證逾時，請檢查網路後再試。",
      };
    }
    console.error("[line-auth] request failed", error);
    return {
      ok: false,
      error: "無法連線至 LINE 登入服務，請檢查網路後再試。",
    };
  } finally {
    window.clearTimeout(timer);
  }
}

type LineAuthProviderProps = {
  enabled: boolean;
  liffId: string;
  liffSdkUrl: string;
  loggedIn: boolean;
  disabledMessage: string;
  children: ReactNode;
};

export default function LineAuthProvider({
  enabled,
  liffId,
  liffSdkUrl,
  loggedIn,
  disabledMessage,
  children,
}: LineAuthProviderProps) {
  const router = useRouter();
  const { beginLoading } = useGlobalLoading();
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [modalBusy, setModalBusy] = useState<"submit" | "skip" | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const startedResume = useRef(false);

  const showNotice = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 6000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const submitIdToken = useCallback(
    async (
      idToken: string,
    ): Promise<"connected" | "needsPhone" | "error"> => {
      const result = await postLineAuth("/api/auth/line", { idToken });
      if (!result.ok) {
        showNotice(result.error ?? "LINE 登入失敗，請稍後再試。");
        return "error";
      }
      if (result.needsPhone && result.pendingToken) {
        try {
          sessionStorage.removeItem("line_login_pending");
        } catch {
          // ignore
        }
        clearLineCallbackParams();
        setPendingToken(result.pendingToken);
        setPhone("");
        setModalError(null);
        return "needsPhone";
      }
      if (result.connected) {
        try {
          sessionStorage.removeItem("line_login_pending");
        } catch {
          // ignore
        }
        clearLineCallbackParams();
        window.location.reload();
        return "connected";
      }
      showNotice("LINE 登入未完成，請重新登入。");
      return "error";
    },
    [showNotice],
  );

  const login = useCallback(async () => {
    if (!enabled || !liffId) {
      showNotice(disabledMessage);
      return;
    }
    if (busy) return;
    setBusy(true);
    const loading = beginLoading();
    try {
      const sdk = await initLiff(liffId, liffSdkUrl);
      if (!sdk.isLoggedIn()) {
        try {
          sessionStorage.setItem("line_login_pending", "1");
        } catch {
          // ignore
        }
        sdk.login({ redirectUri: window.location.href });
        return;
      }
      const idToken = sdk.getIDToken();
      if (!idToken) {
        showNotice(
          "無法取得 LINE 驗證資訊（idToken），請確認 LIFF 已開啟 OpenID Connect，或重新登入 LINE 後再試。",
        );
        return;
      }
      await submitIdToken(idToken);
    } catch (error) {
      try {
        sessionStorage.removeItem("line_login_pending");
      } catch {
        // ignore
      }
      console.error("[line-auth] login failed", error);
      showNotice(
        error instanceof Error && error.message
          ? error.message
          : "LINE 登入暫時無法使用，請稍後再試。",
      );
    } finally {
      loading.finish();
      setBusy(false);
    }
  }, [beginLoading, busy, disabledMessage, enabled, liffId, liffSdkUrl, showNotice, submitIdToken]);

  const logout = useCallback(async () => {
    try {
      await fetch("/api/auth/line/logout", { method: "POST" });
    } catch {
      // ignore
    }
    clearClientDataCache();
    router.push("/");
    router.refresh();
  }, [router]);

  // 圖文選單等 LIFF 連結開啟 /services、/products 等路徑時，
  // LINE 會先導到根目錄並帶 liff.state；需先初始化 LIFF 或 fallback 還原路徑。
  useEffect(() => {
    if (typeof window === "undefined") return;
    const stateValue = new URLSearchParams(window.location.search).get(
      "liff.state",
    );
    if (!stateValue) return;
    const parsedStatePath = parseLiffStatePath(stateValue);
    const onboardTargetUrl = buildLiffStateTargetUrl(
      stateValue,
      window.location.origin,
    );
    if (onboardTargetUrl && parsedStatePath) {
      const parsedTarget = new URL(onboardTargetUrl, window.location.origin);
      const isOnboardTarget =
        parsedTarget.pathname === "/onboard" ||
        parsedTarget.pathname.startsWith("/onboard/");
      const isLiffOwnerTarget =
        parsedTarget.pathname === "/liff/owner" ||
        parsedTarget.pathname.startsWith("/liff/owner/");
      if (isOnboardTarget || isLiffOwnerTarget) {
        // /onboard 與 /liff/owner 各自有店家 LIFF 設定與登入流程；根目錄 Provider
        // 不可用公開店家（或空設定）的 LIFF 去初始化，否則會吃掉授權碼或直接丟掉
        // code/state。這裡只負責把授權碼、state 與開通 token 原樣帶回目標頁，
        // 由目標頁以「連結所屬店家」的 LIFF 完成 token 交換。
        const currentParams = new URLSearchParams(window.location.search);
        for (const key of [
          "code",
          "state",
          "error",
          "error_description",
          "liffClientId",
          "liffRedirectUri",
        ]) {
          const value = currentParams.get(key);
          if (value && !parsedTarget.searchParams.has(key)) {
            parsedTarget.searchParams.set(key, value);
          }
        }
        const targetShopId = parsedTarget.searchParams.get("shop") ?? "";
        if (
          isOnboardTarget &&
          targetShopId &&
          !parsedTarget.searchParams.get("token")
        ) {
          const savedToken = recallOnboardLink(targetShopId);
          if (savedToken) parsedTarget.searchParams.set("token", savedToken);
        }
        if (parsedTarget.href !== window.location.href) {
          window.location.replace(parsedTarget.href);
        }
        return;
      }
    }
    if (!liffId) {
      const target = buildLiffStateTargetUrl(
        stateValue,
        window.location.origin,
      );
      if (target && target !== window.location.href) {
        window.location.replace(target);
      }
      return;
    }
    const loading = beginLoading();
    if (!liffStateRestorePromise) {
      liffStateRestorePromise = restoreLiffStatePath(liffId, liffSdkUrl).finally(
        () => {
          liffStateRestorePromise = null;
        },
      );
    }
    let cancelled = false;
    void liffStateRestorePromise.then((target) => {
      if (cancelled) return;
      if (target) {
        window.location.replace(target);
        return;
      }
      loading.finish();
    });
    return () => {
      cancelled = true;
      loading.finish();
    };
  }, [beginLoading, liffId, liffSdkUrl]);

  // 從 LINE 授權頁導回後，自動以 LIFF idToken 換取後端 session；
  // 每一步都有逾時與錯誤訊息，失敗會清除暫存旗標與 callback 參數，避免無限等待。
  useEffect(() => {
    if (!enabled || !liffId || loggedIn || startedResume.current) return;
    // 開通頁有自己的 LINE 登入流程；避免全站會員登入邏輯攔截開通 callback
    // （包含正式 LIFF 授權後回到根目錄、liff.state 指向 /onboard 的情況）
    if (
      window.location.pathname === "/onboard" ||
      window.location.pathname.startsWith("/onboard/") ||
      window.location.pathname === "/liff/owner" ||
      window.location.pathname.startsWith("/liff/owner/") ||
      parseLiffStatePath(
        new URLSearchParams(window.location.search).get("liff.state"),
      )?.startsWith("/onboard") ||
      parseLiffStatePath(
        new URLSearchParams(window.location.search).get("liff.state"),
      )?.startsWith("/liff/owner")
    ) {
      return;
    }
    let pending = false;
    try {
      pending = sessionStorage.getItem("line_login_pending") === "1";
    } catch {
      pending = false;
    }
    const params = new URLSearchParams(window.location.search);
    const hasCallbackParams =
      params.has("code") || params.has("state") || params.has("error");
    if (!pending && !hasCallbackParams) return;

    startedResume.current = true;
    (async () => {
      setBusy(true);
      const loading = beginLoading();
      try {
        if (params.get("error")) {
          console.warn(
            "[line-auth] callback returned error",
            params.get("error"),
          );
          try {
            sessionStorage.removeItem("line_login_pending");
          } catch {
            // ignore
          }
          clearLineCallbackParams();
          showNotice("LINE 登入已取消或未完成，請重新登入。");
          return;
        }
        const sdk = await initLiff(liffId, liffSdkUrl);
        if (!sdk.isLoggedIn()) {
          try {
            sessionStorage.removeItem("line_login_pending");
          } catch {
            // ignore
          }
          clearLineCallbackParams();
          showNotice("LINE 登入未完成，請重新點擊 LINE 登入。");
          return;
        }
        const idToken = sdk.getIDToken();
        if (!idToken) {
          try {
            sessionStorage.removeItem("line_login_pending");
          } catch {
            // ignore
          }
          clearLineCallbackParams();
          showNotice(
            "無法取得 LINE 驗證資訊（idToken），請確認 LIFF 已開啟 OpenID Connect 後再試。",
          );
          return;
        }
        await submitIdToken(idToken);
      } catch (error) {
        console.error("[line-auth] resume failed", error);
        try {
          sessionStorage.removeItem("line_login_pending");
        } catch {
          // ignore
        }
        clearLineCallbackParams();
        showNotice(
          error instanceof Error && error.message
            ? error.message
            : "LINE 登入暫時無法使用，請稍後再試。",
        );
      } finally {
        loading.finish();
        setBusy(false);
      }
    })();
  }, [beginLoading, enabled, liffId, liffSdkUrl, loggedIn, showNotice, submitIdToken]);

  const completePending = async (mode: "submit" | "skip") => {
    if (!pendingToken || modalBusy) return;
    if (mode === "submit" && !phone.trim()) {
      setModalError("請輸入手機號碼，或按「先略過」稍後再補填。");
      return;
    }
    setModalBusy(mode);
    setModalError(null);
    const loading = beginLoading();
    try {
      const result = await postLineAuth("/api/auth/line/complete", {
        pendingToken,
        phone: mode === "submit" ? phone : "",
      });
      if (!result.ok) {
        setModalError(result.error ?? "完成綁定失敗，請稍後再試。");
        return;
      }
      try {
        sessionStorage.removeItem("line_login_pending");
      } catch {
        // ignore
      }
      if (result.needsPhone) {
        try {
          sessionStorage.setItem("line_login_needs_phone", "1");
        } catch {
          // ignore
        }
      }
      window.location.reload();
    } catch {
      setModalError("完成綁定失敗，請檢查網路後再試。");
    } finally {
      loading.finish();
      setModalBusy(null);
    }
  };

  const closeModal = () => {
    if (modalBusy) return;
    setPendingToken(null);
    setModalError(null);
    try {
      sessionStorage.removeItem("line_login_pending");
    } catch {
      // ignore
    }
  };

  const contextValue = useMemo<LineAuthContextValue>(
    () => ({ enabled, busy, login, logout, showNotice }),
    [busy, enabled, login, logout, showNotice],
  );

  return (
    <LineAuthContext.Provider value={contextValue}>
      {children}

      {pendingToken && (
        <div className={styles.overlay} role="presentation">
          <div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="line-phone-title"
          >
            <div className={styles.modalHead}>
              <h2 id="line-phone-title" className={`${styles.modalTitle} ${styles.serif}`}>
                完成 LINE 登入
              </h2>
              <button
                type="button"
                className={styles.closeButton}
                onClick={closeModal}
                disabled={modalBusy !== null}
                aria-label="關閉"
              >
                ×
              </button>
            </div>
            <p className={styles.modalText}>
              首次登入請輸入手機號碼，方便綁定既有會員資料與查詢預約；若沒有對應資料，系統會建立新會員。之後預約仍需要手機號碼。
            </p>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>手機號碼</span>
              <input
                className={styles.input}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="0912345678"
                maxLength={20}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                disabled={modalBusy !== null}
              />
            </label>
            {modalError && (
              <p className={styles.modalError} role="alert">
                {modalError}
              </p>
            )}
            <div className={styles.modalActions}>
              <BusyButton
                type="button"
                className={styles.secondaryButton}
                busy={modalBusy === "skip"}
                disabled={modalBusy !== null}
                onClick={() => completePending("skip")}
              >
                先略過
              </BusyButton>
              <BusyButton
                type="button"
                className={styles.primaryButton}
                busy={modalBusy === "submit"}
                disabled={modalBusy !== null}
                onClick={() => completePending("submit")}
              >
                完成綁定
              </BusyButton>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={styles.toast} role="status">
          {toast}
        </div>
      )}
    </LineAuthContext.Provider>
  );
}

export function LineLoginButton({
  className,
  children,
  busyText,
}: {
  className?: string;
  children?: ReactNode;
  busyText?: string;
}) {
  const { enabled, busy, login, showNotice } = useLineAuth();
  return (
    <BusyButton
      type="button"
      className={className}
      busy={busy}
      busyText={busyText ?? "登入中…"}
      aria-disabled={!enabled || undefined}
      onClick={() => {
        if (!enabled) {
          showNotice("LINE 登入尚未設定，暫時無法使用。");
          return;
        }
        void login();
      }}
    >
      {children ?? "LINE 登入"}
    </BusyButton>
  );
}

export function LineLogoutButton({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  const { logout } = useLineAuth();
  const [pending, setPending] = useState(false);
  return (
    <BusyButton
      type="button"
      className={className}
      busy={pending}
      busyText="登出中…"
      onClick={async () => {
        if (pending) return;
        setPending(true);
        await logout();
      }}
    >
      {children ?? "登出"}
    </BusyButton>
  );
}
