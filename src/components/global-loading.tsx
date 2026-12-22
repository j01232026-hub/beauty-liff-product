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
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  const isAdmin = Boolean(pathname?.startsWith("/admin"));

  const [errorVisible, setErrorVisible] = useState(false);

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

  const setOverlayVisible = useCallback((next: boolean) => {
    const overlay = document.getElementById("system-loading");
    if (!overlay) return;
    overlay.setAttribute("data-visible", next ? "1" : "0");
    overlay.setAttribute("aria-hidden", next ? "false" : "true");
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
    setOverlayVisible(false);
  }, [clearHideTimer, clearMaxTimer, setOverlayVisible]);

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
      setOverlayVisible(true);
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
    setOverlayVisible,
  ]);

  // 接手伺服器輸出的靜態 Loading：首次載入最短 600ms、最長 8 秒；站內換頁不閃 Loading
  useEffect(() => {
    const overlay = document.getElementById("system-loading");
    if (!overlay) return;

    overlay.setAttribute("data-react-managed", "1");
    const rootEl = document.documentElement;

    // 由 RouteFeedback 標記的站內換頁：直接沿用頂部進度條，不顯示全屏 Loading
    if (rootEl.getAttribute(SKIP_ATTRIBUTE) === "1") {
      const timer = window.setTimeout(() => {
        visibleRef.current = false;
        setOverlayVisible(false);
        rootEl.removeAttribute(SKIP_ATTRIBUTE);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    // 若 inline fallback 已在 React hydration 前強制隱藏並顯示逾時提示
    if (overlay.getAttribute("data-visible") === "0") {
      const timer = window.setTimeout(() => {
        visibleRef.current = false;
        setOverlayVisible(false);
        document.getElementById("system-loading-fallback-error")?.remove();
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
  }, [armMaxTimer, scheduleHideWhenIdle, setOverlayVisible, showError]);

  // 靜態 Logo 載入完成才蓋掉首字色塊；失敗時切換首字色塊，避免破圖或空白圓
  useEffect(() => {
    const logo = document.querySelector<HTMLElement>(
      "[data-system-loading-logo]",
    );
    const image = logo?.querySelector<HTMLImageElement>("img");
    if (!logo || !image) return;
    const markLoaded = () => logo.setAttribute("data-loaded", "1");
    const markFailed = () => {
      logo.setAttribute("data-failed", "1");
      logo.setAttribute("data-loaded", "0");
    };
    if (image.complete) {
      if (image.naturalWidth === 0) markFailed();
      else markLoaded();
    }
    image.addEventListener("load", markLoaded);
    image.addEventListener("error", markFailed);
    return () => {
      image.removeEventListener("load", markLoaded);
      image.removeEventListener("error", markFailed);
    };
  }, []);

  // 讓後台字樣在 client 端路由切換時也能即時顯示／隱藏
  useEffect(() => {
    const rootEl = document.documentElement;
    if (isAdmin) {
      rootEl.setAttribute("data-admin-route", "1");
    } else {
      rootEl.removeAttribute("data-admin-route");
    }
  }, [isAdmin]);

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

  return (
    <GlobalLoadingContext.Provider value={contextValue}>
      {children}

      {errorVisible && (
        <div className="system-loading-error" role="alert">
          <span>載入時間較長，請檢查網路後重新整理。</span>
          <button
            type="button"
            className="system-loading-error__close"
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
