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
import { usePathname } from "next/navigation";
import styles from "./global-loading.module.css";

const MIN_VISIBLE_MS = 600;
const MAX_VISIBLE_MS = 8000;
const ERROR_VISIBLE_MS = 10000;
const SKIP_ATTRIBUTE = "data-skip-initial-loading";

type LoadingHandle = {
  finish: () => void;
};

type GlobalLoadingContextValue = {
  beginLoading: () => LoadingHandle;
};

const GlobalLoadingContext = createContext<GlobalLoadingContextValue | null>(
  null,
);

export function useGlobalLoading(): GlobalLoadingContextValue {
  const value = useContext(GlobalLoadingContext);
  if (!value) {
    throw new Error("useGlobalLoading must be used inside GlobalLoadingProvider");
  }
  return value;
}

function parseShownAt(): number {
  const now = Date.now();
  const parsed = Number(
    (window as typeof window & { __systemLoadingShownAt?: number })
      .__systemLoadingShownAt ?? 0,
  );
  if (Number.isFinite(parsed) && parsed > 0 && now - parsed < 60_000) {
    return parsed;
  }
  return now;
}

export default function GlobalLoadingProvider({
  shopName,
  logoUrl,
  children,
}: {
  shopName: string;
  logoUrl: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const isAdmin = Boolean(pathname?.startsWith("/admin"));
  const safeShopName = shopName.trim() || "線上服務";
  const firstChar = Array.from(safeShopName)[0] ?? "店";

  // SSR 首次輸出就顯示 Loading，避免瀏覽器先畫出純白畫面
  const [visible, setVisible] = useState(true);
  const [errorVisible, setErrorVisible] = useState(false);
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const visibleRef = useRef(true);
  const startedAtRef = useRef(0);
  const reasonsRef = useRef<Set<symbol>>(new Set());
  const sessionIdRef = useRef(1);
  const hideTimerRef = useRef<number | null>(null);
  const maxTimerRef = useRef<number | null>(null);
  const errorTimerRef = useRef<number | null>(null);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const clearMaxTimer = useCallback(() => {
    if (maxTimerRef.current) {
      window.clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }
  }, []);

  const clearErrorTimer = useCallback(() => {
    if (errorTimerRef.current) {
      window.clearTimeout(errorTimerRef.current);
      errorTimerRef.current = null;
    }
  }, []);

  const showError = useCallback(
    (fallbackDismissed = false) => {
      clearErrorTimer();
      setErrorVisible(true);
      if (!fallbackDismissed) {
        errorTimerRef.current = window.setTimeout(() => {
          errorTimerRef.current = null;
          setErrorVisible(false);
        }, ERROR_VISIBLE_MS);
      }
    },
    [clearErrorTimer],
  );

  const hideNow = useCallback(() => {
    clearHideTimer();
    clearMaxTimer();
    sessionIdRef.current += 1;
    reasonsRef.current.clear();
    visibleRef.current = false;
    setVisible(false);
  }, [clearHideTimer, clearMaxTimer]);

  const scheduleHideWhenIdle = useCallback(() => {
    if (reasonsRef.current.size > 0) return;
    if (!startedAtRef.current) startedAtRef.current = Date.now();
    const elapsed = Date.now() - startedAtRef.current;
    const remaining = Math.max(0, MIN_VISIBLE_MS - elapsed);
    clearHideTimer();
    if (remaining === 0) {
      hideNow();
      return;
    }
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      if (reasonsRef.current.size === 0) hideNow();
    }, remaining);
  }, [clearHideTimer, hideNow]);

  const armMaxTimer = useCallback(
    (delay: number) => {
      clearMaxTimer();
      maxTimerRef.current = window.setTimeout(() => {
        maxTimerRef.current = null;
        hideNow();
        showError();
      }, Math.max(0, delay));
    },
    [clearMaxTimer, hideNow, showError],
  );

  const beginLoading = useCallback((): LoadingHandle => {
    if (!visibleRef.current) {
      setErrorVisible(false);
      clearErrorTimer();
      clearHideTimer();
      clearMaxTimer();
      sessionIdRef.current += 1;
      startedAtRef.current = Date.now();
      visibleRef.current = true;
      setVisible(true);
      armMaxTimer(MAX_VISIBLE_MS);
    }
    const sessionId = sessionIdRef.current;
    const reason = Symbol("loading");
    reasonsRef.current.add(reason);
    let finished = false;
    return {
      finish: () => {
        if (finished) return;
        finished = true;
        if (sessionId !== sessionIdRef.current) return;
        reasonsRef.current.delete(reason);
        if (!visibleRef.current) return;
        scheduleHideWhenIdle();
      },
    };
  }, [
    armMaxTimer,
    clearErrorTimer,
    clearHideTimer,
    clearMaxTimer,
    scheduleHideWhenIdle,
  ]);

  // 首次載入：最短顯示 600ms、最長 8 秒；內部換頁（route_progress_pending）不閃 Loading
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;

    overlay.setAttribute("data-react-managed", "1");
    const rootEl = document.documentElement;

    // 由 RouteFeedback 標記的站內換頁：直接沿用頂部進度條，不顯示全屏 Loading
    if (rootEl.getAttribute(SKIP_ATTRIBUTE) === "1") {
      const timer = window.setTimeout(() => {
        visibleRef.current = false;
        setVisible(false);
        rootEl.removeAttribute(SKIP_ATTRIBUTE);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    // 若 inline fallback 已在 React hydration 前強制隱藏並顯示逾時提示
    if (overlay.getAttribute("data-visible") === "0") {
      const timer = window.setTimeout(() => {
        visibleRef.current = false;
        setVisible(false);
        showError(true);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    const shownAt = parseShownAt();
    startedAtRef.current = shownAt;
    const elapsed = Date.now() - shownAt;
    const reasons = reasonsRef.current;
    const initialReason = Symbol("initial-loading");
    reasons.add(initialReason);
    armMaxTimer(Math.max(0, MAX_VISIBLE_MS - elapsed));

    const minTimer = window.setTimeout(
      () => {
        reasons.delete(initialReason);
        scheduleHideWhenIdle();
      },
      Math.max(0, MIN_VISIBLE_MS - elapsed),
    );

    return () => {
      window.clearTimeout(minTimer);
      reasons.delete(initialReason);
    };
  }, [armMaxTimer, scheduleHideWhenIdle, showError]);

  useEffect(() => {
    return () => {
      clearHideTimer();
      clearMaxTimer();
      clearErrorTimer();
    };
  }, [clearErrorTimer, clearHideTimer, clearMaxTimer]);

  const contextValue = useMemo<GlobalLoadingContextValue>(
    () => ({ beginLoading }),
    [beginLoading],
  );

  const hasLogo = Boolean(logoUrl) && failedLogoUrl !== logoUrl;

  return (
    <GlobalLoadingContext.Provider value={contextValue}>
      {children}

      <div
        id="system-loading"
        ref={overlayRef}
        className={`${styles.overlay} ${visible ? styles.visible : styles.hidden}`}
        data-visible={visible ? "1" : "0"}
        aria-hidden={!visible}
        aria-label={`${safeShopName} 載入中`}
        role="status"
        aria-live="polite"
        suppressHydrationWarning
      >
        <div className={styles.center}>
          {hasLogo ? (
            <span className={styles.logoCircle}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                key={logoUrl}
                src={logoUrl}
                alt=""
                className={styles.logoImage}
                decoding="async"
                ref={(node) => {
                  if (node && node.complete && node.naturalWidth === 0) {
                    setFailedLogoUrl(logoUrl);
                  }
                }}
                onError={() => setFailedLogoUrl(logoUrl)}
              />
            </span>
          ) : (
            <span
              className={`${styles.logoCircle} ${styles.logoFallback} ${styles.serif}`}
              aria-hidden="true"
            >
              {firstChar}
            </span>
          )}
          <p className={`${styles.shopName} ${styles.serif}`}>{safeShopName}</p>
          {isAdmin && <p className={styles.adminLabel}>管理後台</p>}
          <div className={styles.dots} aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        </div>
      </div>

      {errorVisible && (
        <div className={styles.errorNotice} role="alert">
          <span>載入時間較長，請檢查網路後重新整理。</span>
          <button
            type="button"
            className={styles.errorClose}
            onClick={() => setErrorVisible(false)}
            aria-label="關閉載入提示"
          >
            ×
          </button>
        </div>
      )}
    </GlobalLoadingContext.Provider>
  );
}
