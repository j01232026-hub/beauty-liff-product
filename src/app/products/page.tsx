"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import CustomerFrame, {
  CustomerPageHeader,
} from "@/components/customer-frame";
import {
  CLIENT_CACHE_KEYS,
  fetchJsonWithCache,
  peekCachedData,
} from "@/lib/client-data-cache";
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
  const [payload, setPayload] = useState<ProductsPayload | null>(() =>
    peekCachedData<ProductsPayload>(CLIENT_CACHE_KEYS.products),
  );
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const cached = peekCachedData<ProductsPayload>(CLIENT_CACHE_KEYS.products);
    void fetchJsonWithCache<ProductsPayload>(
      CLIENT_CACHE_KEYS.products,
      "/api/products",
      { maxAgeMs: 0, force: reloadKey > 0 },
    )
      .then((data) => {
        if (cancelled) return;
        if (!Array.isArray(data.products)) {
          if (!cached) {
            setError(data.error || "目前無法載入商品資料，請稍後再試。");
          }
          return;
        }
        setPayload(data);
        setError(null);
      })
      .catch(() => {
        if (!cancelled && !cached) {
          setError("目前無法載入商品資料，請稍後再試。");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const products = payload?.products ?? [];
  const isOff = payload?.mode === "off";

  return (
    <CustomerFrame active="products">
      <div className={styles.container}>
        <CustomerPageHeader
          title="好物推薦"
          description="精選店內好物，線上瀏覽商品與庫存狀態。"
        />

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
                      width={1200}
                      height={1200}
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
    </CustomerFrame>
  );
}
