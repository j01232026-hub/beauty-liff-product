"use client";

import { useEffect, useState } from "react";
import CustomerFrame, {
  CustomerPageHeader,
} from "@/components/customer-frame";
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
            lineOaUrl={payload.lineOaUrl ?? ""}
          />
        )}
      </div>
    </CustomerFrame>
  );
}
