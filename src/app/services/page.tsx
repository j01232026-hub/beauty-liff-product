import { connection } from "next/server";
import { buildPublicTree, loadPublicCatalog } from "@/lib/customer-catalog";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getCategoryColorVar } from "@/lib/theme";
import styles from "./page.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function CustomerServicesIndexPage() {
  await connection();

  const supabase = getSupabaseAdmin();
  const result = supabase ? await loadPublicCatalog(supabase) : null;

  if (!result || !result.ok) {
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          {/* 原生連結：確保每次進入都向伺服器取得最新資料 */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className={styles.backLink}>
            ‹ 返回首頁
          </a>
          <section className={styles.noticeCard} role="alert">
            目前無法載入服務資料，請稍後再試。
          </section>
        </div>
      </main>
    );
  }

  const { shop, categories, services } = result.catalog;
  const tree = buildPublicTree(categories);

  const directCounts = new Map<string, number>();
  for (const service of services) {
    if (!tree.byId.has(service.category_id)) continue;
    directCounts.set(
      service.category_id,
      (directCounts.get(service.category_id) ?? 0) + 1,
    );
  }

  const totals = new Map<string, number>();
  const countServices = (categoryId: string): number => {
    const cached = totals.get(categoryId);
    if (cached !== undefined) return cached;
    let total = directCounts.get(categoryId) ?? 0;
    for (const child of tree.childrenMap.get(categoryId) ?? []) {
      total += countServices(child.id);
    }
    totals.set(categoryId, total);
    return total;
  };

  const rootCards = tree.roots.map((category, index) => ({
    id: category.id,
    name: category.name,
    serviceCount: countServices(category.id),
    color: getCategoryColorVar(index),
  }));

  const brandName = [shop.name, shop.name_en].filter(Boolean).join(" ");

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* 原生連結：確保每次進入都向伺服器取得最新資料 */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>

        <header className={styles.header}>
          <h1 className={`${styles.title} ${styles.serif}`}>服務價目</h1>
          {brandName && <p className={styles.subtitle}>{brandName}</p>}
        </header>

        {rootCards.length === 0 ? (
          <p className={styles.empty}>目前沒有可顯示的服務分類。</p>
        ) : (
          <div className={styles.categoryList}>
            {rootCards.map((category) => (
              <a
                key={category.id}
                href={`/services/${category.id}`}
                className={styles.categoryCard}
              >
                <span
                  className={styles.colorBar}
                  style={{ background: category.color }}
                  aria-hidden="true"
                />
                <span className={styles.categoryMain}>
                  <span className={styles.categoryName}>{category.name}</span>
                  <span className={styles.categoryCount}>
                    {category.serviceCount} 項服務
                  </span>
                </span>
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </a>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
