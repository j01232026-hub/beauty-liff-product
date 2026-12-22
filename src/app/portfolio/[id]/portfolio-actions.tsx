"use client";

import { useState } from "react";
import { buildPortfolioBookingNote } from "@/lib/portfolio-price";
import styles from "../portfolio.module.css";

export default function PortfolioActions({
  portfolioTitle,
  serviceId,
  serviceName,
  imageUrl,
  lineOaUrl,
}: {
  portfolioTitle: string;
  serviceId: string | null;
  serviceName: string;
  imageUrl: string;
  lineOaUrl: string;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const consultLabel = portfolioTitle || serviceName || "作品";
  const consultText = `我想諮詢「${consultLabel}」這個款式`;
  const bookingHref = serviceId
    ? `/book/${serviceId}?note=${encodeURIComponent(
        buildPortfolioBookingNote(portfolioTitle, imageUrl),
      )}`
    : null;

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

  const consultButton = lineOaUrl ? (
    <a
      href={lineOaUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={
        serviceId ? styles.secondaryButton : styles.primaryButton
      }
      onClick={handleConsult}
    >
      先諮詢
    </a>
  ) : (
    <button
      type="button"
      className={
        serviceId ? styles.secondaryButton : styles.primaryButton
      }
      onClick={handleConsult}
    >
      先諮詢
    </button>
  );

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
            bookingHref ? "" : styles.actionButtonsSingle
          }`}
        >
          {bookingHref && (
            <a href={bookingHref} className={styles.primaryButton}>
              預約這個款式
            </a>
          )}
          {consultButton}
        </div>
      </div>
    </div>
  );
}
