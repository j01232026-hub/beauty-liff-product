"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { useParams } from "next/navigation";
import type { PublicProduct } from "@/lib/products";
import styles from "./product.module.css";

type ProductDetailPayload = {
  product: PublicProduct;
  shop: { name: string; lineOaUrl: string };
};

function ProductSkeleton() {
  return (
    <div aria-busy="true" aria-label="商品載入中">
      <div className={`${styles.skeletonBlock} ${styles.skeletonImage}`} />
      <div className={styles.info}>
        <span className={`${styles.skeletonBlock} ${styles.skeletonTitle}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonPrice}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonText}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonText}`} />
      </div>
    </div>
  );
}

export default function ProductDetailPage() {
  const params = useParams<{ id: string }>();
  const productId = typeof params?.id === "string" ? params.id : "";
  const [payload, setPayload] = useState<ProductDetailPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!productId) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(
          `/api/products/${encodeURIComponent(productId)}`,
          { cache: "no-store" },
        );
        const data = (await response.json()) as ProductDetailPayload & {
          error?: string;
        };
        if (cancelled) return;
        if (!response.ok || !data.product) {
          setError(data.error || "找不到此商品。");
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
  }, [productId]);

  if (error) {
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className={styles.backLink}>
            ‹ 返回首頁
          </a>
          <section className={styles.card} role="alert">
            <p className={styles.errorText}>{error}</p>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" className={styles.primaryButton}>
              回到首頁逛逛
            </a>
          </section>
        </div>
      </main>
    );
  }

  if (!payload) {
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className={styles.backLink}>
            ‹ 返回首頁
          </a>
          <section className={styles.card}>
            <ProductSkeleton />
          </section>
        </div>
      </main>
    );
  }

  const { product, shop } = payload;
  const stockClass =
    product.stockStatus === "sold_out"
      ? styles.stockSoldOut
      : product.stockStatus === "low"
        ? styles.stockLow
        : styles.stockInStock;

  const handleConsult = (event: MouseEvent<HTMLAnchorElement>) => {
    if (shop.lineOaUrl) return;
    event.preventDefault();
    setNotice("店家尚未設定 LINE 連結，請直接聯絡店家或先查看服務項目。");
  };

  const handleStoreBuy = () => {
    if (product.stockStatus === "sold_out") {
      setNotice("此商品目前已售完，可先諮詢補貨時間。");
      return;
    }
    setNotice("可於預約到店時向櫃檯加購，結帳時由人員協助將商品加入應收。");
  };

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>
        <article className={styles.card}>
          <div className={styles.media}>
            {product.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={product.imageUrl}
                alt={product.name}
                className={styles.image}
                decoding="async"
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
          </div>
          <div className={styles.info}>
            <p className={styles.eyebrow}>{shop.name}</p>
            <h1 className={`${styles.title} ${styles.serif}`}>{product.name}</h1>
            <div className={styles.priceRow}>
              <p className={styles.price}>
                NT$ {product.price.toLocaleString("zh-TW")}
              </p>
              <span className={`${styles.stockBadge} ${stockClass}`}>
                {product.stockLabel}
              </span>
            </div>
            {product.description ? (
              <p className={styles.description}>{product.description}</p>
            ) : (
              <p className={styles.descriptionMuted}>商品說明整理中。</p>
            )}
          </div>
          <div className={styles.actions}>
            <a
              href={shop.lineOaUrl || undefined}
              target={shop.lineOaUrl ? "_blank" : undefined}
              rel={shop.lineOaUrl ? "noreferrer" : undefined}
              className={styles.secondaryButton}
              onClick={handleConsult}
            >
              先諮詢
            </a>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={handleStoreBuy}
            >
              到店購買
            </button>
          </div>
          {notice && (
            <p className={styles.notice} role="status">
              {notice}
            </p>
          )}
        </article>
      </div>
    </main>
  );
}
