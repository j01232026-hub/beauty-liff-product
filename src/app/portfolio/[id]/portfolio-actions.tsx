"use client";

import { useState } from "react";
import {
  LINE_CONSULT_BLOCKED_MESSAGE,
  LINE_CONSULT_MISSING_MESSAGE,
  openLineConsult,
} from "@/lib/line-consult";
import { buildPortfolioBookingNote } from "@/lib/portfolio-price";
import styles from "../portfolio.module.css";

export default function PortfolioActions({
  portfolioTitle,
  serviceId,
  serviceName,
  imageUrl,
  lineOaId,
}: {
  portfolioTitle: string;
  serviceId: string | null;
  serviceName: string;
  imageUrl: string;
  lineOaId: string;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const consultLabel = portfolioTitle || serviceName || "作品";
  const bookingHref = serviceId
    ? `/book/${serviceId}?note=${encodeURIComponent(
        buildPortfolioBookingNote(portfolioTitle, imageUrl),
      )}`
    : null;

  const handleConsult = () => {
    const result = openLineConsult(lineOaId, consultLabel);
    if (result === "missing") {
      setMessage(LINE_CONSULT_MISSING_MESSAGE);
      return;
    }
    if (result === "blocked") {
      setMessage(LINE_CONSULT_BLOCKED_MESSAGE);
      return;
    }
    setMessage("已開啟 LINE 官方帳號，預填訊息已帶入。");
  };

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
          <button
            type="button"
            className={
              serviceId ? styles.secondaryButton : styles.primaryButton
            }
            onClick={handleConsult}
          >
            先諮詢
          </button>
        </div>
      </div>
    </div>
  );
}
