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

function loadLiffSdk(src: string): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.liff) return Promise.resolve();
  if (liffScriptPromise) return liffScriptPromise;

  liffScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-line-liff="true"]',
    );
    const script = existing ?? document.createElement("script");
    const handleLoad = () => resolve();
    const handleError = () => {
      liffScriptPromise = null;
      reject(new Error("LINE SDK 載入失敗"));
    };
    script.addEventListener("load", handleLoad, { once: true });
    script.addEventListener("error", handleError, { once: true });
    if (!existing) {
      script.src = src;
      script.async = true;
      script.dataset.lineLiff = "true";
      document.head.appendChild(script);
    }
  });
  return liffScriptPromise;
}

async function initLiff(liffId: string, sdkUrl: string): Promise<LiffSdk> {
  await loadLiffSdk(sdkUrl);
  const sdk = window.liff;
  if (!sdk) throw new Error("LINE SDK 載入失敗");
  await sdk.init({ liffId });
  return sdk;
}

async function postLineAuth(
  path: string,
  body: Record<string, unknown>,
): Promise<LoginApiResponse> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as LoginApiResponse | null;
  if (!data) return { ok: false, error: "LINE 登入失敗，請稍後再試。" };
  return data;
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
    toastTimer.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const submitIdToken = useCallback(
    async (idToken: string) => {
      const result = await postLineAuth("/api/auth/line", { idToken });
      if (!result.ok) {
        showNotice(result.error ?? "LINE 登入失敗，請稍後再試。");
        return;
      }
      if (result.needsPhone && result.pendingToken) {
        setPendingToken(result.pendingToken);
        setPhone("");
        setModalError(null);
        return;
      }
      try {
        sessionStorage.removeItem("line_login_pending");
      } catch {
        // ignore
      }
      if (result.connected) {
        window.location.reload();
      }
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
    try {
      const sdk = await initLiff(liffId, liffSdkUrl);
      try {
        sessionStorage.setItem("line_login_pending", "1");
      } catch {
        // ignore
      }
      if (!sdk.isLoggedIn()) {
        sdk.login({ redirectUri: window.location.href });
        return;
      }
      const idToken = sdk.getIDToken();
      if (!idToken) {
        setBusy(false);
        showNotice("無法取得 LINE 驗證資訊，請重新登入。");
        return;
      }
      await submitIdToken(idToken);
    } catch {
      showNotice("LINE 登入暫時無法使用，請稍後再試。");
    } finally {
      setBusy(false);
    }
  }, [busy, disabledMessage, enabled, liffId, liffSdkUrl, showNotice, submitIdToken]);

  const logout = useCallback(async () => {
    try {
      await fetch("/api/auth/line/logout", { method: "POST" });
    } catch {
      // ignore
    }
    router.push("/");
    router.refresh();
  }, [router]);

  // 從 LINE 授權頁導回後，自動以 LIFF idToken 換取後端 session
  useEffect(() => {
    if (!enabled || !liffId || loggedIn || startedResume.current) return;
    let pending = false;
    try {
      pending = sessionStorage.getItem("line_login_pending") === "1";
    } catch {
      pending = false;
    }
    const hasCallbackParams =
      /[?&](code|state|liff\.state)=/.test(window.location.search);
    if (!pending && !hasCallbackParams) return;

    startedResume.current = true;
    (async () => {
      try {
        const sdk = await initLiff(liffId, liffSdkUrl);
        if (!sdk.isLoggedIn()) return;
        const idToken = sdk.getIDToken();
        if (!idToken) return;
        await submitIdToken(idToken);
      } catch {
        showNotice("LINE 登入暫時無法使用，請稍後再試。");
      }
    })();
  }, [enabled, liffId, liffSdkUrl, loggedIn, showNotice, submitIdToken]);

  const completePending = async (mode: "submit" | "skip") => {
    if (!pendingToken || modalBusy) return;
    if (mode === "submit" && !phone.trim()) {
      setModalError("請輸入手機號碼，或按「先略過」稍後再補填。");
      return;
    }
    setModalBusy(mode);
    setModalError(null);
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
