"use client";

import { useState } from "react";
import Link from "next/link";
import {
  formatProductPrice,
  PRODUCT_MODE_LABELS,
  type ProductMode,
  type ProductRecord,
} from "@/lib/products";
import { setProductActiveAction } from "./actions";
import styles from "./products.module.css";

export default function ProductsManager({
  initialProducts,
  mode,
  initialNotice = null,
}: {
  initialProducts: ProductRecord[];
  mode: ProductMode;
  initialNotice?: string | null;
}) {
  const [products, setProducts] = useState(initialProducts);
  const [notice, setNotice] = useState<string | null>(initialNotice);
  const [error, setError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const handleToggleActive = async (product: ProductRecord) => {
    if (togglingId) return;
    const nextActive = !product.isActive;
    const previous = products;
    setTogglingId(product.id);
    setError(null);
    setNotice(null);
    setProducts((current) =>
      current.map((item) =>
        item.id === product.id ? { ...item, isActive: nextActive } : item,
      ),
    );
    try {
      const result = await setProductActiveAction({
        id: product.id,
        isActive: nextActive,
      });
      if (!result.ok) {
        setProducts(previous);
        setError(result.error);
        return;
      }
      setNotice(nextActive ? `已上架「${product.name}」` : `已下架「${product.name}」`);
    } catch {
      setProducts(previous);
      setError("更新上架狀態失敗，請檢查網路後再試。");
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.pageHeader}>
        <div>
          <h1 className={`${styles.pageTitle} ${styles.serif}`}>商品管理</h1>
          <p className={styles.pageSubtitle}>
            共 {products.length} 件・{PRODUCT_MODE_LABELS[mode]}
          </p>
        </div>
        <Link href="/admin/products/new" className={styles.primaryCapsule}>
          ＋ 新增商品
        </Link>
      </header>

      {mode === "off" && (
        <p className={styles.infoBanner} role="status">
          商品模式目前為「關閉商品」，客人端與結帳都不會顯示商品；可到
          <a href="/admin/settings">店家設定</a>開啟。
        </p>
      )}
      {mode === "simple" && (
        <p className={styles.infoBanner} role="status">
          目前為簡單模式：結帳只累計售出數量，不扣減庫存數量。
        </p>
      )}
      {notice && (
        <p className={styles.noticeSuccess} role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className={styles.noticeError} role="alert">
          {error}
        </p>
      )}

      {products.length === 0 ? (
        <section className={styles.emptyCard}>
          <p className={styles.emptyTitle}>尚未新增商品</p>
          <p className={styles.emptyHint}>
            新增第一個商品並上架後，就會出現在客人首頁與結帳商品清單。
          </p>
          <Link href="/admin/products/new" className={styles.primaryCapsule}>
            ＋ 新增商品
          </Link>
        </section>
      ) : (
        <>
          <div className={styles.list}>
            {products.map((product) => {
              const soldOut =
                mode !== "simple" && product.stockQuantity <= 0;
              const lowStock =
                mode !== "simple" &&
                product.stockQuantity > 0 &&
                product.stockQuantity <= product.lowStockThreshold;
              const stockText =
                mode === "simple"
                  ? `已售出 ${product.soldCount} 件`
                  : soldOut
                    ? "庫存 0・已售完"
                    : lowStock
                      ? `庫存 ${product.stockQuantity}・低庫存`
                      : `庫存 ${product.stockQuantity}`;
              return (
                <article key={product.id} className={styles.productCard}>
                  <Link
                    href={`/admin/products/${product.id}`}
                    className={styles.productLink}
                  >
                    <span className={styles.thumb}>
                      {product.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={product.imageUrl}
                          alt=""
                          className={styles.thumbImage}
                          loading="lazy"
                        />
                      ) : (
                        <span className={styles.thumbPlaceholder} aria-hidden="true">
                          {Array.from(product.name.trim())[0] ?? "商"}
                        </span>
                      )}
                    </span>
                    <span className={styles.productInfo}>
                      <span className={styles.nameRow}>
                        <span className={styles.productName}>{product.name}</span>
                        {product.isDemo && (
                          <span className={styles.demoBadge}>示範</span>
                        )}
                      </span>
                      <span className={styles.productPrice}>
                        {formatProductPrice(product.price)}
                      </span>
                      <span
                        className={
                          soldOut || lowStock
                            ? `${styles.stockText} ${styles.stockDanger}`
                            : styles.stockText
                        }
                      >
                        {stockText}
                      </span>
                    </span>
                  </Link>
                  <label className={styles.activeToggle}>
                    <input
                      type="checkbox"
                      checked={product.isActive}
                      disabled={togglingId === product.id}
                      onChange={() => void handleToggleActive(product)}
                      aria-label={`${product.name} 上架開關`}
                    />
                    <span className={styles.toggleTrack} />
                    <span className={styles.toggleLabel}>
                      {product.isActive ? "上架中" : "已下架"}
                    </span>
                  </label>
                </article>
              );
            })}
          </div>
          <p className={styles.listHint}>
            低庫存提醒：庫存數量小於或等於商品門檻時以紅字顯示；門檻預設為 3。
          </p>
        </>
      )}
    </div>
  );
}
