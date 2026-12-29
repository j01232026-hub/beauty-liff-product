"use client";

import { useEffect } from "react";
import {
  autoReloadForStaleError,
  readErrorDiagnostic,
} from "@/lib/error-recovery";
import styles from "./error.module.css";

export default function AdminProtectedError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error("[admin-error-boundary]", error);
    autoReloadForStaleError(error, "admin");
  }, [error]);

  const diagnostic = readErrorDiagnostic(error);

  return (
    <div className={styles.wrap} role="alert">
      <section className={styles.card}>
        <p className={`${styles.brandEn} ${styles.serif}`}>NUNA BEAUTY</p>
        <h1 className={`${styles.title} ${styles.serif}`}>頁面暫時無法載入</h1>
        <p className={styles.lead}>
          可能是網路不穩，或系統剛剛更新版本。請重新載入頁面；若你剛才正在儲存，資料通常已寫入，重新載入後即可看到最新內容。
        </p>
        {diagnostic.digest && (
          <p className={styles.digest}>錯誤代碼：{diagnostic.digest}</p>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={() => window.location.reload()}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 3v6h-6" />
            </svg>
            重新載入
          </button>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => retry()}
          >
            再試一次
          </button>
          <a href="/admin" className={styles.secondaryButton}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m12 19-7-7 7-7" />
              <path d="M19 12H5" />
            </svg>
            返回後台
          </a>
        </div>
      </section>
    </div>
  );
}
