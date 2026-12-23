"use client";

import { useEffect, useState } from "react";
import CustomerFrame, {
  CustomerPageHeader,
} from "@/components/customer-frame";
import {
  CLIENT_CACHE_KEYS,
  fetchJsonWithCache,
  peekCachedData,
} from "@/lib/client-data-cache";
import ServicesCatalog, {
  type CatalogRootCategory,
} from "./services-catalog-client";
import styles from "./page.module.css";

type ServicesPayload = {
  ok: boolean;
  brandName?: string;
  lineOaId?: string;
  rootCards?: CatalogRootCategory[];
  error?: string;
};

function ServicesSkeleton() {
  return (
    <div aria-busy="true" aria-label="服務價目載入中">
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
  const [payload, setPayload] = useState<ServicesPayload | null>(() =>
    peekCachedData<ServicesPayload>(CLIENT_CACHE_KEYS.servicesCatalog),
  );
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const cached = peekCachedData<ServicesPayload>(
      CLIENT_CACHE_KEYS.servicesCatalog,
    );
    void fetchJsonWithCache<ServicesPayload>(
      CLIENT_CACHE_KEYS.servicesCatalog,
      "/api/services-catalog",
      { maxAgeMs: 30_000, force: reloadKey > 0 },
    )
      .then((data) => {
        if (cancelled) return;
        if (!data.ok || !Array.isArray(data.rootCards)) {
          if (!cached) setFailed(true);
          return;
        }
        setFailed(false);
        setPayload(data);
      })
      .catch(() => {
        if (!cancelled && !cached) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  if (failed) {
    return (
      <CustomerFrame active="services">
        <div className={styles.container}>
          <CustomerPageHeader
            title="服務價目"
            description="瀏覽各類服務價目，選擇項目即可查看或預約。"
          />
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
      </CustomerFrame>
    );
  }

  const rootCards = payload?.rootCards ?? [];

  return (
    <CustomerFrame active="services">
      <div className={styles.container}>
        <CustomerPageHeader
          title="服務價目"
          description="瀏覽各類服務價目，選擇項目即可查看或預約。"
        />
        {!payload ? (
          <ServicesSkeleton />
        ) : rootCards.length === 0 ? (
          <p className={styles.empty}>目前沒有可顯示的服務分類。</p>
        ) : (
          <ServicesCatalog
            categories={rootCards}
            lineOaId={payload.lineOaId ?? ""}
          />
        )}
      </div>
    </CustomerFrame>
  );
}
