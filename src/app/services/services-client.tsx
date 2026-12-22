"use client";

import { useEffect, useState } from "react";
import ServicesCatalog, {
  type CatalogRootCategory,
} from "./services-catalog-client";
import styles from "./page.module.css";

type ServicesPayload = {
  ok: boolean;
  brandName?: string;
  lineOaUrl?: string;
  rootCards?: CatalogRootCategory[];
  error?: string;
};

function ServicesSkeleton() {
  return (
    <div aria-busy="true" aria-label="服務價目載入中">
      <header className={styles.header}>
        <span className={`${styles.skeletonBlock} ${styles.skeletonTitle}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonSubtitle}`} />
      </header>
      <div className={styles.skeletonGrid} aria-hidden="true">
        {Array.from({ length: 6 }).map((_, index) => (
          <span
            key={index}
            className={`${styles.skeletonBlock} ${styles.skeletonCard}`}
          />
        ))}
      </div>
    </div>
  );
}

export default function ServicesClient() {
  const [payload, setPayload] = useState<ServicesPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/services-catalog", {
          cache: "no-store",
        });
        const data = (await response.json()) as ServicesPayload;
        if (cancelled) return;
        if (!response.ok || !data.ok || !Array.isArray(data.rootCards)) {
          setFailed(true);
          return;
        }
        setFailed(false);
        setPayload(data);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  if (failed) {
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className={styles.backLink}>
            ‹ 返回首頁
          </a>
          <section className={styles.noticeCard} role="alert">
            <p>目前無法載入服務資料，請稍後再試。</p>
            <button
              type="button"
              className={styles.retryButton}
              onClick={() => {
                setFailed(false);
                setReloadKey((key) => key + 1);
              }}
            >
              重新載入
            </button>
          </section>
        </div>
      </main>
    );
  }

  const brandName = payload?.brandName ?? "";
  const rootCards = payload?.rootCards ?? [];

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>
        {!payload ? (
          <ServicesSkeleton />
        ) : (
          <>
            <header className={styles.header}>
              <h1 className={`${styles.title} ${styles.serif}`}>服務價目</h1>
              {brandName && <p className={styles.subtitle}>{brandName}</p>}
            </header>
            {rootCards.length === 0 ? (
              <p className={styles.empty}>目前沒有可顯示的服務分類。</p>
            ) : (
              <ServicesCatalog
                categories={rootCards}
                lineOaUrl={payload.lineOaUrl ?? ""}
              />
            )}
          </>
        )}
      </div>
    </main>
  );
}
