"use client";

import { useState } from "react";
import styles from "../../customer.module.css";

export default function BookingActions({
  serviceId,
  serviceName,
  lineOaUrl,
  bookable,
  consultFirst,
}: {
  serviceId: string;
  serviceName: string;
  lineOaUrl: string;
  bookable: boolean;
  consultFirst: boolean;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const consultText = `我想諮詢「${serviceName}」`;

  const handleConsult = () => {
    if (!lineOaUrl) {
      setMessage("店家尚未設定 LINE 官方帳號連結，請直接來電或稍後再試。");
      return;
    }
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(consultText).catch(() => {});
    }
    setMessage(`已複製「${consultText}」，開啟 LINE 後可直接貼上給店家。`);
  };

  if (!bookable && !consultFirst) return null;

  const showBoth = bookable && consultFirst;

  return (
    <div className={styles.actionBar}>
      <div className={styles.actionBarInner}>
        {message && (
          <p className={styles.toast} role="status">
            {message}
          </p>
        )}
        <div
          className={`${styles.actionButtons} ${
            showBoth ? styles.actionButtonsSplit : styles.actionButtonsSingle
          }`}
        >
          {consultFirst &&
            (lineOaUrl ? (
              <a
                href={lineOaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.secondaryButton}
                onClick={handleConsult}
              >
                先諮詢
              </a>
            ) : (
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleConsult}
              >
                先諮詢
              </button>
            ))}
          {bookable && (
            // 原生連結：確保進入預約頁時讀取最新資料
            <a href={`/book/${serviceId}`} className={styles.primaryButton}>
              直接預約
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
