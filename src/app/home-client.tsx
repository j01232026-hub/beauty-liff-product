"use client";

import { useEffect, useState } from "react";
import type {
  WallCategory,
  WallPortfolio,
  WallService,
  WallShop,
} from "@/lib/home-wall-data";
import type { ProductMode, PublicProduct } from "@/lib/products";
import HomeWall from "./home-wall";
import styles from "./page.module.css";

type HomeData = {
  shop: WallShop;
  productMode?: ProductMode;
  categories: WallCategory[];
  services: WallService[];
  portfolio: WallPortfolio[];
  hasMore: boolean;
  portfolioTagsByCategory?: Record<string, string[]>;
  products?: PublicProduct[];
};

type HomeMe = {
  customer: {
    name: string;
    avatarUrl: string | null;
    needsPhone: boolean;
  } | null;
  favoriteKeys: string[];
};

function HomeSkeleton() {
  return (
    <div className={styles.page} aria-busy="true" aria-label="首頁載入中">
      <div className={styles.topBar}>
        <div className={styles.header}>
          <div className={styles.headerInner}>
            <div className={styles.brand}>
              <span className={`${styles.skeletonBlock} ${styles.skeletonLogo}`} />
              <div className={styles.brandText}>
                <span className={`${styles.skeletonBlock} ${styles.skeletonTitle}`} />
                <span className={`${styles.skeletonBlock} ${styles.skeletonSubtitle}`} />
              </div>
            </div>
            <span className={`${styles.skeletonBlock} ${styles.skeletonPill}`} />
          </div>
        </div>
        <div className={styles.pills}>
          {Array.from({ length: 6 }).map((_, index) => (
            <span
              key={index}
              className={`${styles.skeletonBlock} ${styles.skeletonChip}`}
            />
          ))}
        </div>
      </div>
      <main className={styles.main}>
        <section className={styles.masonry} aria-hidden="true">
          {[0, 1].map((column) => (
            <div key={column} className={styles.masonryColumn}>
              {Array.from({ length: 3 }).map((_, index) => (
                <div
                  key={index}
                  className={`${styles.skeletonBlock} ${styles.skeletonCard}`}
                  style={{ height: `${238 + ((column + index) % 3) * 26}px` }}
                />
              ))}
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}

export default function HomeClient() {
  const [data, setData] = useState<HomeData | null>(null);
  const [me, setMe] = useState<HomeMe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [dataResponse, meResponse] = await Promise.all([
          fetch("/api/home-data", { cache: "no-store" }),
          fetch("/api/home-me", { cache: "no-store" }),
        ]);
        const dataJson = (await dataResponse.json()) as HomeData & {
          error?: string;
        };
        if (!dataResponse.ok || !dataJson.shop) {
          throw new Error(dataJson.error || "目前無法載入店家資訊");
        }
        const meJson = (await meResponse.json().catch(() => null)) as
          | HomeMe
          | null;
        if (cancelled) return;
        setData(dataJson);
        setMe(
          meJson ?? {
            customer: null,
            favoriteKeys: [],
          },
        );
        setError(null);
      } catch (caught) {
        if (cancelled) return;
        setError(
          caught instanceof Error && caught.message
            ? caught.message
            : "目前無法載入店家資訊，請稍後再試。",
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  if (error && !data) {
    return (
      <main className={styles.errorPage}>
        <section className={styles.noticeCard} role="alert">
          <p>{error}</p>
          <button
            type="button"
            className={styles.loadMoreRetry}
            onClick={() => setReloadKey((key) => key + 1)}
          >
            重新載入
          </button>
        </section>
      </main>
    );
  }

  if (!data || !me) {
    return <HomeSkeleton />;
  }

  return (
    <HomeWall
      categories={data.categories}
      services={data.services}
      portfolio={data.portfolio}
      initialPortfolioHasMore={data.hasMore}
      productMode={data.productMode ?? "inventory"}
      portfolioTagsByCategory={data.portfolioTagsByCategory ?? {}}
      products={data.products ?? []}
      shop={data.shop}
      customer={me.customer}
      initialFavoriteKeys={me.favoriteKeys}
    />
  );
}
