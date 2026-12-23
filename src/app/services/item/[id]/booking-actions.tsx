"use client";

import { useState } from "react";
import {
  LINE_CONSULT_BLOCKED_MESSAGE,
  LINE_CONSULT_MISSING_MESSAGE,
  openLineConsult,
} from "@/lib/line-consult";
import styles from "../../customer.module.css";

export default function BookingActions({
  serviceId,
  serviceName,
  lineOaId,
  bookable,
  consultFirst,
}: {
  serviceId: string;
  serviceName: string;
  lineOaId: string;
  bookable: boolean;
  consultFirst: boolean;
}) {
  const [message, setMessage] = useState<string | null>(null);

  const handleConsult = () => {
    const result = openLineConsult(lineOaId, serviceName);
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
          {consultFirst && (
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={handleConsult}
            >
              先諮詢
            </button>
          )}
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
