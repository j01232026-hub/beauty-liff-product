"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { ProductMode, PublicProduct } from "@/lib/products";
import styles from "./products.module.css";

type ProductsPayload = {
  shopName?: string;
  mode?: ProductMode;
  products?: PublicProduct[];
  error?: string;
};

function ProductsSkeleton() {
  return (
    <div
      className={styles.grid}
      aria-busy="true"
      aria-label="商品列表載入中"
    >
      {Array.from({ length: 4 }).map((_, index) => (
        <div key={index} className={styles.card}>
          <span className={`${styles.skeletonBlock} ${styles.skeletonImage}`} />
          <div className={styles.cardBody}>
            <span className={`${styles.skeletonBlock} ${styles.skeletonName}`} />
            <span className={`${styles.skeletonBlock} ${styles.skeletonPrice}`} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function ProductsPage() {
  const [payload, setPayload] = useState<ProductsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/products", { cache: "no-store" });
        const data = (await response.json()) as ProductsPayload;
        if (cancelled) return;
        if (!response.ok || !Array.isArray(data.products)) {
          setError(data.error || "目前無法載入商品資料，請稍後再試。");
          return;
        }
        setPayload(data);
        setError(null);
      } catch {
        if (!cancelled) setError("目前無法載入商品資料，請稍後再試。");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const products = payload?.products ?? [];
  const isOff = payload?.mode === "off";

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <Link href="/" className={styles.backLink}>
          ‹ 返回首頁
        </Link>

        <header className={styles.header}>
          <h1 className={`${styles.title} ${styles.serif}`}>好物推薦</h1>
          {payload?.shopName && (
            <p className={styles.subtitle}>{payload.shopName}</p>
          )}
        </header>

        {error && !payload ? (
          <section className={styles.stateCard} role="alert">
            <p className={styles.stateTitle}>無法載入商品</p>
            <p className={styles.stateText}>{error}</p>
            <button
              type="button"
              className={styles.stateButton}
              onClick={() => {
                setError(null);
                setReloadKey((key) => key + 1);
              }}
            >
              重新載入
            </button>
          </section>
        ) : !payload ? (
          <ProductsSkeleton />
        ) : isOff ? (
          <section className={styles.stateCard}>
            <p className={styles.stateTitle}>商品目前暫停販售</p>
            <p className={styles.stateText}>
              店家目前未開放商品，歡迎先看看服務價目，或預約到店由人員為您介紹。
            </p>
            <Link href="/services" className={styles.stateButton}>
              查看服務價目
            </Link>
          </section>
        ) : products.length === 0 ? (
          <section className={styles.stateCard}>
            <p className={styles.stateTitle}>尚無上架商品</p>
            <p className={styles.stateText}>
              店家正在整理好物推薦，之後再回來看看；也可以先查看服務價目或預約到店。
            </p>
            <div className={styles.stateActions}>
              <Link href="/services" className={styles.stateButton}>
                查看服務價目
              </Link>
              <Link href="/" className={styles.stateButtonGhost}>
                回首頁逛逛
              </Link>
            </div>
          </section>
        ) : (
          <div className={styles.grid}>
            {products.map((product) => (
              <Link
                key={product.id}
                href={`/products/${product.id}`}
                className={styles.card}
              >
                <span className={styles.media}>
                  {product.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={product.imageUrl}
                      alt={product.name}
                      loading="lazy"
                      decoding="async"
                      className={styles.image}
                    />
                  ) : (
                    <span
                      className={styles.placeholder}
                      style={{ background: "var(--cat-1)" }}
                      aria-hidden="true"
                    >
                      {Array.from(product.name.trim())[0] ?? "商"}
                    </span>
                  )}
                  <span className={styles.productTag}>商品</span>
                </span>
                <span className={styles.cardBody}>
                  <span className={styles.productName}>{product.name}</span>
                  <span className={styles.priceRow}>
                    <span className={styles.price}>
                      NT$ {product.price.toLocaleString("zh-TW")}
                    </span>
                    {product.stockStatus === "low" && (
                      <span className={styles.stockLow}>剩少量</span>
                    )}
                    {product.stockStatus === "sold_out" && (
                      <span className={styles.stockSoldOut}>已售完</span>
                    )}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
