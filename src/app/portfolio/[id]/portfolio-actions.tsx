"use client";

import { useState } from "react";
import styles from "../portfolio.module.css";

export default function PortfolioActions({
  portfolioTitle,
  serviceId,
  serviceName,
  lineOaUrl,
}: {
  portfolioTitle: string;
  serviceId: string | null;
  serviceName: string;
  lineOaUrl: string;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const consultLabel = portfolioTitle || serviceName || "作品";
  const consultText = `我想諮詢「${consultLabel}」這個款式`;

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

  return (
    <div className={styles.actionBar}>
      <div className={styles.actionBarInner}>
        {message && (
          <p className={styles.toast} role="status">
            {message}
          </p>
        )}
        <div className={styles.actionButtons}>
          {serviceId ? (
            <a href={`/book/${serviceId}`} className={styles.primaryButton}>
              預約這個款式
            </a>
          ) : (
            <button
              type="button"
              className={styles.primaryButton}
              disabled
              title="此作品尚未對應可預約的服務"
            >
              預約這個款式
            </button>
          )}
          {lineOaUrl ? (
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
          )}
        </div>
      </div>
    </div>
  );
}
