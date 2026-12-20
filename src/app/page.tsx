import { connection } from "next/server";
import {
  buildPublicTree,
  formatBusinessHours,
  loadPublicCatalog,
} from "@/lib/customer-catalog";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getCategoryColorVar } from "@/lib/theme";
import styles from "./page.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function Home() {
  await connection();

  const supabase = getSupabaseAdmin();
  const result = supabase ? await loadPublicCatalog(supabase) : null;

  if (!result || !result.ok) {
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          <section className={styles.noticeCard} role="alert">
            目前無法載入店家資訊，請稍後再試。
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

  // 店名與英文副標優先讀 shops 設定；舊資料（尚未拆分）才退回以空白拆分
  const legacyParts = shop.name.split(" ").filter(Boolean);
  const brandMain = shop.name_en ? shop.name : (legacyParts[0] ?? shop.name);
  const brandSub = shop.name_en || legacyParts.slice(1).join(" ");
  const hours = formatBusinessHours(shop.open_time, shop.close_time);
  const footerName = [shop.name, shop.name_en].filter(Boolean).join(" ");

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <header className={styles.hero}>
          {brandSub && <p className={styles.brandEn}>{brandSub}</p>}
          <h1 className={`${styles.brand} ${styles.serif}`}>{brandMain}</h1>
          <div className={styles.divider} aria-hidden="true" />

          {(hours || shop.address) && (
            <div className={styles.infoCard}>
              {hours && (
                <div className={styles.infoRow}>
                  <span className={styles.infoLabel}>營業時間</span>
                  <span className={styles.infoValue}>{hours}</span>
                </div>
              )}
              {shop.address && (
                <div className={styles.infoRow}>
                  <span className={styles.infoLabel}>地址</span>
                  <span className={styles.infoValue}>{shop.address}</span>
                </div>
              )}
            </div>
          )}
        </header>

        <section aria-label="服務分類">
          <div className={styles.sectionHeader}>
            <h2 className={`${styles.sectionTitle} ${styles.serif}`}>
              服務分類
            </h2>
            <span className={styles.sectionHint}>選擇分類查看服務</span>
          </div>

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
                    <span className={styles.categoryName}>
                      {category.name}
                    </span>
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
        </section>

        <footer className={styles.footer}>{footerName}</footer>
      </div>
    </main>
  );
}
