"use client";

import { useState } from "react";
import styles from "../../customer.module.css";

export default function BookingActions() {
  const [message, setMessage] = useState<string | null>(null);

  const showComingSoon = () => {
    setMessage("即將開放，敬請期待。");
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
          <button
            type="button"
            className={styles.primaryButton}
            onClick={showComingSoon}
          >
            直接預約
          </button>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={showComingSoon}
          >
            先諮詢
          </button>
        </div>
      </div>
    </div>
  );
}
