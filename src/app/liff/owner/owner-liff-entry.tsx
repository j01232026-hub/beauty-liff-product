"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  clearLiffOwnerPending,
  hasLiffOwnerPending,
  markLiffOwnerPending,
} from "@/lib/liff-owner-storage";
import styles from "@/app/onboard/onboard.module.css";

type LiffSdk = {
  init: (options: { liffId: string }) => Promise<void>;
  isLoggedIn: () => boolean;
  getIDToken: () => string | null;
  getAccessToken: () => string | null;
  logout: () => void;
  login: (options?: { redirectUri?: string }) => void;
};

type WindowWithLiff = Window & { liff?: LiffSdk };

const CALLBACK_PARAMS = [
  "code",
  "state",
  "error",
  "error_description",
  "liffClientId",
  "liffRedirectUri",
];

function loadLiffSdk(src: string): Promise<LiffSdk> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("LIFF SDK 只能在瀏覽器載入。"));
  }
  const existingSdk = (window as WindowWithLiff).liff;
  if (existingSdk) return Promise.resolve(existingSdk);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-nuna-liff-owner="1"]',
    );
    if (existing) {
      existing.addEventListener("load", () => {
        const sdk = (window as WindowWithLiff).liff;
        if (sdk) resolve(sdk);
        else reject(new Error("LIFF SDK 載入失敗"));
      });
      existing.addEventListener("error", () =>
        reject(new Error("LIFF SDK 載入失敗")),
      );
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.dataset.nunaLiffOwner = "1";
    script.onload = () => {
      const sdk = (window as WindowWithLiff).liff;
      if (sdk) resolve(sdk);
      else reject(new Error("LIFF SDK 載入失敗"));
    };
    script.onerror = () => reject(new Error("LIFF SDK 載入失敗"));
    document.head.appendChild(script);
  });
}

function readJwtExp(token: string | null): number | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof payload.exp === "number" ? payload.exp : null;
  } catch {
    return null;
  }
}

function isFreshIdToken(token: string | null): boolean {
  const exp = readJwtExp(token);
  if (!exp) return false;
  return exp > Math.floor(Date.now() / 1000) + 30;
}

function buildCallbackFreeUrl(): string {
  const url = new URL(window.location.href);
  for (const key of CALLBACK_PARAMS) {
    url.searchParams.delete(key);
  }
  return url.href;
}

function clearCallbackParams(): void {
  const url = new URL(window.location.href);
  for (const key of CALLBACK_PARAMS) {
    url.searchParams.delete(key);
  }
  window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
}

type Props = {
  shopId: string;
  shopName: string;
  liffId: string;
  liffSdkUrl: string;
  nextPath: string;
};

type EntryStatus = "running" | "failed" | "success";

export default function OwnerLiffEntry({
  shopId,
  shopName,
  liffId,
  liffSdkUrl,
  nextPath,
}: Props) {
  const [status, setStatus] = useState<EntryStatus>("running");
  const [error, setError] = useState<string | null>(null);
  const startedRef = useRef(false);

  const runEntry = useCallback(
    async (mode: "auto" | "manual") => {
      setStatus("running");
      if (mode === "manual") {
        setError(null);
        clearLiffOwnerPending(shopId);
      }
      try {
        const liff = await loadLiffSdk(liffSdkUrl);
        const params = new URLSearchParams(window.location.search);
        if (params.get("error")) {
          clearCallbackParams();
          clearLiffOwnerPending(shopId);
          throw new Error("LINE 登入已取消或未完成，請按「重試 LINE 驗證」再試一次。");
        }
        try {
          await liff.init({ liffId });
        } catch (initError) {
          console.warn("[liff-owner] liff.init failed", initError);
          try {
            liff.logout();
          } catch {
            // ignore
          }
          clearCallbackParams();
          clearLiffOwnerPending(shopId);
          throw new Error("LINE LIFF 初始化失敗，請按「重試 LINE 驗證」再試一次。");
        }

        const wasLoggedIn = liff.isLoggedIn();
        const idToken = wasLoggedIn ? liff.getIDToken() : null;
        if (!wasLoggedIn || !isFreshIdToken(idToken)) {
          if (mode === "auto" && hasLiffOwnerPending(shopId)) {
            clearCallbackParams();
            clearLiffOwnerPending(shopId);
            throw new Error(
              "LINE 登入驗證未完成，請按「重試 LINE 驗證」再試一次。",
            );
          }
          if (wasLoggedIn) {
            try {
              liff.logout();
            } catch {
              // ignore
            }
          }
          markLiffOwnerPending(shopId);
          const redirectUri = buildCallbackFreeUrl();
          console.info(
            "[liff-owner] redirect to LINE login",
            JSON.stringify({
              shopId,
              liffId,
              redirectParamKeys: [
                ...new URL(redirectUri).searchParams.keys(),
              ],
            }),
          );
          liff.login({ redirectUri });
          return;
        }

        const accessToken = liff.getAccessToken();
        let response: Response;
        try {
          response = await fetch("/api/liff-owner/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ shopId, idToken, accessToken }),
          });
        } catch {
          throw new Error("無法連線至後台登入服務，請檢查網路後再試。");
        }
        const data = (await response.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          nextPath?: string;
        } | null;
        if (!response.ok || !data?.ok) {
          throw new Error(data?.error || "店主身分驗證失敗，請稍後再試。");
        }
        clearCallbackParams();
        clearLiffOwnerPending(shopId);
        const target =
          typeof data.nextPath === "string" &&
          (data.nextPath === "/admin" || data.nextPath.startsWith("/admin/"))
            ? data.nextPath
            : nextPath;
        setStatus("success");
        console.info(
          "[liff-owner] owner verified, redirect admin",
          JSON.stringify({ shopId, liffId, target }),
        );
        window.location.replace(target);
      } catch (caught) {
        console.warn("[liff-owner] entry failed", caught);
        clearCallbackParams();
        clearLiffOwnerPending(shopId);
        setError(
          caught instanceof Error
            ? caught.message
            : "LINE 身分驗證失敗，請稍後再試。",
        );
        setStatus("failed");
      }
    },
    [liffId, liffSdkUrl, nextPath, shopId],
  );

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void runEntry("auto");
  }, [runEntry]);

  return (
    <div>
      <div className={styles.userChip}>
        <span className={styles.avatarFallback}>
          {(shopName || "店").trim().slice(0, 1)}
        </span>
        <div className={styles.userMeta}>
          <span className={styles.userName}>{shopName}</span>
          <span className={styles.userSub}>LINE 店主後台</span>
        </div>
      </div>
      {status === "failed" ? (
        <>
          <p className={styles.error} role="alert">
            {error ?? "LINE 身分驗證失敗，請稍後再試。"}
          </p>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => void runEntry("manual")}
            >
              重試 LINE 驗證
            </button>
          </div>
        </>
      ) : status === "success" ? (
        <p className={styles.friendAutoHint}>正在進入店家後台…</p>
      ) : (
        <p className={styles.friendAutoHint}>
          正在驗證店主 LINE 身分，請稍候…
        </p>
      )}
    </div>
  );
}
