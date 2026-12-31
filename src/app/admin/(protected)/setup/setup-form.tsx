"use client";

import { useEffect, useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import styles from "./setup.module.css";

type SetupInitial = {
  name: string;
  nameEn: string;
  phone: string;
  address: string;
  openTime: string;
  closeTime: string;
  closedWeekdays: number[];
  contactEmail: string;
};

type SetupSaveResponse = {
  ok?: boolean;
  error?: string;
  redirectTo?: string;
  requestId?: string;
};

const WEEKDAYS = [
  { value: 1, label: "週一" },
  { value: 2, label: "週二" },
  { value: 3, label: "週三" },
  { value: 4, label: "週四" },
  { value: 5, label: "週五" },
  { value: 6, label: "週六" },
  { value: 0, label: "週日" },
];

type ReturnLiffSdk = {
  closeWindow?: () => void;
  isInClient?: () => boolean;
};

type WindowWithLiff = Window & { liff?: ReturnLiffSdk };

let returnLiffScriptPromise: Promise<ReturnLiffSdk | null> | null = null;

function isLineInAppBrowser(): boolean {
  return (
    typeof navigator !== "undefined" && /\bLine\//i.test(navigator.userAgent)
  );
}

function loadReturnLiffSdk(src: string): Promise<ReturnLiffSdk | null> {
  if (typeof window === "undefined" || !src) return Promise.resolve(null);
  const existing = (window as WindowWithLiff).liff;
  if (existing) return Promise.resolve(existing);
  if (returnLiffScriptPromise) return returnLiffScriptPromise;

  returnLiffScriptPromise = new Promise((resolve) => {
    document
      .querySelectorAll('script[data-nuna-liff-return="1"]')
      .forEach((node) => node.remove());

    const script = document.createElement("script");
    let settled = false;
    let timer = 0;
    const finish = (sdk: ReturnLiffSdk | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (!sdk) {
        returnLiffScriptPromise = null;
        script.remove();
      }
      resolve(sdk);
    };

    timer = window.setTimeout(() => finish(null), 5000);
    script.addEventListener(
      "load",
      () => finish((window as WindowWithLiff).liff ?? null),
      { once: true },
    );
    script.addEventListener("error", () => finish(null), { once: true });
    script.src = src;
    script.async = true;
    script.dataset.nunaLiffReturn = "1";
    document.head.appendChild(script);
  });
  return returnLiffScriptPromise;
}

async function closeLiffToShopChat(
  shopId: string,
  liffSdkUrl: string,
): Promise<boolean> {
  if (!isLineInAppBrowser()) return false;
  try {
    const sdk =
      (window as WindowWithLiff).liff ?? (await loadReturnLiffSdk(liffSdkUrl));
    if (!sdk || typeof sdk.closeWindow !== "function") return false;
    if (typeof sdk.isInClient === "function" && !sdk.isInClient()) return false;
    sdk.closeWindow();
    console.info(
      "[admin/setup] return to LINE chat",
      JSON.stringify({
        event: "close_liff_to_chat",
        shopId,
        method: "closeWindow",
        result: "ok",
      }),
    );
    return true;
  } catch (error) {
    console.warn("[admin/setup] closeWindow failed", {
      shopId,
      message: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export default function SetupForm({
  initial,
  onboarding,
  shopId,
  liffSdkUrl,
  lineChatUrl,
}: {
  initial: SetupInitial;
  onboarding: boolean;
  shopId: string;
  liffSdkUrl: string;
  lineChatUrl: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [redirectTarget, setRedirectTarget] = useState<string | null>(null);
  const [returningToLine, setReturningToLine] = useState(false);

  useEffect(() => {
    if (!redirectTarget) return;
    // 整頁導向，確保拿到最新版頁面與快取資料
    window.location.assign(redirectTarget);
  }, [redirectTarget]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || redirectTarget || returningToLine) return;
    const form = event.currentTarget;
    if (!form.reportValidity()) return;

    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/admin/setup", {
        method: "POST",
        body: new FormData(form),
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        cache: "no-store",
      });
      let data: SetupSaveResponse | null = null;
      try {
        data = (await response.json()) as SetupSaveResponse;
      } catch {
        data = null;
      }
      if (response.status === 401 && data?.redirectTo) {
        window.location.assign(data.redirectTo);
        return;
      }
      if (!response.ok || !data?.ok) {
        console.error("[admin/setup] save failed", {
          status: response.status,
          requestId: data?.requestId ?? null,
          error: data?.error ?? null,
        });
        setError(
          data?.error ??
            `儲存失敗（HTTP ${response.status}），資料尚未更新，請再試一次。`,
        );
        setSubmitting(false);
        return;
      }
      const redirectTo = data.redirectTo;
      if (redirectTo) {
        if (isLineInAppBrowser()) {
          setReturningToLine(true);
          const closed = await closeLiffToShopChat(shopId, liffSdkUrl);
          if (closed) {
            // closeWindow 沒有 callback；LINE 未關閉時退回本店官帳聊天室
            window.setTimeout(() => {
              if (lineChatUrl) {
                console.info(
                  "[admin/setup] return to LINE chat",
                  JSON.stringify({
                    event: "close_liff_to_chat",
                    shopId,
                    method: "openChatUrl",
                    result: "fallback",
                  }),
                );
                window.location.assign(lineChatUrl);
              } else {
                setRedirectTarget(redirectTo);
              }
            }, 2000);
            return;
          }
          if (lineChatUrl) {
            console.info(
              "[admin/setup] return to LINE chat",
              JSON.stringify({
                event: "close_liff_to_chat",
                shopId,
                method: "openChatUrl",
                result: "fallback",
              }),
            );
            window.location.assign(lineChatUrl);
            return;
          }
          setReturningToLine(false);
        }
        setRedirectTarget(redirectTo);
        return;
      }
      setError("儲存成功但找不到導向頁面，請重新整理頁面。");
      setSubmitting(false);
    } catch (requestError) {
      console.error("[admin/setup] save request failed", requestError);
      setError("網路連線或伺服器暫時異常，資料尚未儲存，請確認網路後再試一次。");
      setSubmitting(false);
    }
  }

  const busy = submitting || Boolean(redirectTarget) || returningToLine;

  return (
    <form
      onSubmit={handleSubmit}
      className={styles.form}
      aria-busy={busy || undefined}
    >
      <div className={styles.field}>
        <label className={styles.label} htmlFor="setup-name">
          店家名稱 <span className={styles.required}>*</span>
        </label>
        <input
          id="setup-name"
          name="name"
          type="text"
          required
          maxLength={80}
          defaultValue={initial.name}
          className={styles.input}
          placeholder="例如：帑娜美學"
        />
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="setup-name-en">
          英文名稱
        </label>
        <input
          id="setup-name-en"
          name="name_en"
          type="text"
          maxLength={80}
          defaultValue={initial.nameEn}
          className={styles.input}
          placeholder="例如：NUNA BEAUTY"
        />
      </div>

      <div className={styles.row}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="setup-phone">
            店家電話 <span className={styles.required}>*</span>
          </label>
          <input
            id="setup-phone"
            name="phone"
            type="tel"
            required
            maxLength={40}
            defaultValue={initial.phone}
            className={styles.input}
            placeholder="02-1234-5678"
          />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="setup-email">
            聯絡 Email
          </label>
          <input
            id="setup-email"
            name="contact_email"
            type="email"
            maxLength={200}
            defaultValue={initial.contactEmail}
            className={styles.input}
            placeholder="hello@example.com"
          />
        </div>
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="setup-address">
          店家地址 <span className={styles.required}>*</span>
        </label>
        <input
          id="setup-address"
          name="address"
          type="text"
          required
          maxLength={200}
          defaultValue={initial.address}
          className={styles.input}
          placeholder="門市完整地址"
        />
      </div>

      <div className={styles.row}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="setup-open">
            開始營業時間 <span className={styles.required}>*</span>
          </label>
          <input
            id="setup-open"
            name="open_time"
            type="time"
            required
            defaultValue={initial.openTime}
            className={styles.input}
          />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="setup-close">
            結束營業時間 <span className={styles.required}>*</span>
          </label>
          <input
            id="setup-close"
            name="close_time"
            type="time"
            required
            defaultValue={initial.closeTime}
            className={styles.input}
          />
        </div>
      </div>

      <fieldset className={styles.weekdayFieldset}>
        <legend className={styles.label}>公休日</legend>
        <div className={styles.weekdays}>
          {WEEKDAYS.map((day) => (
            <label key={day.value} className={styles.weekdayChip}>
              <input
                type="checkbox"
                name="closed_weekdays"
                value={day.value}
                defaultChecked={initial.closedWeekdays.includes(day.value)}
              />
              <span>{day.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <BusyButton
        type="submit"
        className={styles.submitButton}
        busy={busy}
        busyText={
          returningToLine
            ? "已儲存，正在返回 LINE 聊天室…"
            : redirectTarget
              ? "已儲存，正在重新整理…"
              : "處理中…"
        }
      >
        {onboarding ? "完成開通" : "儲存開通資料"}
      </BusyButton>
    </form>
  );
}
