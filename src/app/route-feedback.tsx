"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

const MIN_VISIBLE_MS = 280;
const SAFETY_TIMEOUT_MS = 12000;
const GROW_DELAY_MS = 30;
const NAV_STORAGE_KEY = "route_progress_pending";
const NAV_STORAGE_MAX_AGE_MS = 10000;

function readPendingNavigation(): boolean {
  try {
    const raw = window.sessionStorage.getItem(NAV_STORAGE_KEY);
    if (!raw) return false;
    window.sessionStorage.removeItem(NAV_STORAGE_KEY);
    const startedAt = Number(raw);
    if (!Number.isFinite(startedAt)) return false;
    return Date.now() - startedAt <= NAV_STORAGE_MAX_AGE_MS;
  } catch {
    return false;
  }
}

function writePendingNavigation() {
  try {
    window.sessionStorage.setItem(NAV_STORAGE_KEY, String(Date.now()));
  } catch {
    // 忽略無痕或停用 storage 的環境
  }
}

function clearPendingNavigation() {
  try {
    window.sessionStorage.removeItem(NAV_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export default function RouteFeedback() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const routeKey = `${pathname}?${searchParams.toString()}`;

  const [active, setActive] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [runId, setRunId] = useState(0);

  const activeRef = useRef(false);
  const timersRef = useRef<number[]>([]);
  const startedAtRef = useRef(0);
  const lastKeyRef = useRef(routeKey);
  const firstRenderRef = useRef(true);

  const clearTimers = useCallback(() => {
    for (const timer of timersRef.current) {
      window.clearTimeout(timer);
    }
    timersRef.current = [];
  }, []);

  const schedule = useCallback((callback: () => void, delay: number) => {
    const timer = window.setTimeout(callback, delay);
    timersRef.current.push(timer);
    return timer;
  }, []);

  const triggerContentFade = useCallback(() => {
    const root = document.documentElement;
    root.classList.remove("route-enter");
    void root.offsetWidth;
    root.classList.add("route-enter");
    window.setTimeout(() => {
      root.classList.remove("route-enter");
    }, 200);
  }, []);

  const finish = useCallback(() => {
    if (!activeRef.current) return;
    clearTimers();
    const elapsed = Date.now() - startedAtRef.current;
    const wait = Math.max(0, MIN_VISIBLE_MS - elapsed);

    const complete = () => {
      setFinishing(true);
      setProgress(100);
      schedule(() => {
        activeRef.current = false;
        setActive(false);
        setFinishing(false);
        setProgress(0);
      }, 220);
    };

    if (wait > 0) {
      schedule(complete, wait);
    } else {
      complete();
    }
  }, [clearTimers, schedule]);

  const begin = useCallback(() => {
    clearTimers();
    activeRef.current = true;
    startedAtRef.current = Date.now();
    writePendingNavigation();
    setFinishing(false);
    setActive(true);
    setRunId((value) => value + 1);
    setProgress(8);

    // 下一個 frame 才把寬度推到約 80%，確保 CSS transition 有起點
    schedule(() => {
      if (!activeRef.current) return;
      setProgress(82);
    }, GROW_DELAY_MS);

    schedule(() => {
      clearPendingNavigation();
      finish();
    }, SAFETY_TIMEOUT_MS);
  }, [clearTimers, finish, schedule]);

  // 若跨文件導覽（原生 <a>）載入新頁面，接續把進度條跑滿並淡出
  const resumeRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (resumeRef.current === null) {
      resumeRef.current = readPendingNavigation();
    }
    if (!resumeRef.current) return;
    activeRef.current = true;
    startedAtRef.current = Date.now();
    setActive(true);
    setFinishing(false);
    setRunId((value) => value + 1);
    setProgress(82);
    schedule(() => {
      setFinishing(true);
      setProgress(100);
    }, 30);
    schedule(() => {
      activeRef.current = false;
      setActive(false);
      setFinishing(false);
      setProgress(0);
    }, 280);
    schedule(() => {
      document.documentElement.classList.remove("route-enter");
    }, 200);
  }, [schedule]);

  // 點擊站內連結時開始進度條
  useEffect(() => {
    const handleDocumentClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;

      const rawHref = anchor.getAttribute("href");
      if (
        !rawHref ||
        rawHref.startsWith("#") ||
        rawHref.startsWith("mailto:") ||
        rawHref.startsWith("tel:") ||
        rawHref.startsWith("javascript:")
      ) {
        return;
      }

      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (
        url.pathname === window.location.pathname &&
        url.search === window.location.search
      ) {
        return;
      }

      begin();
    };

    const handlePopState = () => {
      begin();
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      clearPendingNavigation();
      clearTimers();
      finish();
      triggerContentFade();
    };

    document.addEventListener("click", handleDocumentClick);
    window.addEventListener("popstate", handlePopState);
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      document.removeEventListener("click", handleDocumentClick);
      window.removeEventListener("popstate", handlePopState);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [begin, clearTimers, finish, triggerContentFade]);

  // 路由變化時完成進度條並讓新頁面內容淡入
  useEffect(() => {
    if (firstRenderRef.current) {
      firstRenderRef.current = false;
      lastKeyRef.current = routeKey;
      return;
    }
    if (lastKeyRef.current === routeKey) return;
    lastKeyRef.current = routeKey;

    clearPendingNavigation();
    finish();
    triggerContentFade();
  }, [routeKey, finish, triggerContentFade]);

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  return (
    <div
      className={`route-progress${active ? " route-progress-active" : ""}`}
      aria-hidden="true"
    >
      <div
        key={runId}
        className={`route-progress-bar${
          finishing ? " route-progress-bar-finishing" : ""
        }`}
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}
