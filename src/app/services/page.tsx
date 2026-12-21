import { connection } from "next/server";
import {
  buildPublicTree,
  getPublicCatalogCached,
  type PublicService,
} from "@/lib/customer-catalog";
import { formatServicePrice } from "@/lib/price-format";
import { getCategoryColorVar } from "@/lib/theme";
import styles from "./page.module.css";
import ServicesCatalog, {
  type CatalogPanelGroup,
  type CatalogPanelService,
  type CatalogRootCategory,
} from "./services-catalog-client";

export const instant = false;
export const prefetch = "force-disabled";

// 抽屜項目列較窄，男女雙價與體驗價省略第二個 NT$，避免被右側按鈕擠到換行
function formatPanelPrice(service: PublicService): string {
  const text = formatServicePrice(service);
  if (service.price_type === "dual") return text.replace("／NT$ ", "／");
  if (service.price_type === "trial") {
    return text.replace("（體驗價 NT$ ", "（體驗價 ");
  }
  return text;
}

export default async function CustomerServicesIndexPage() {
  await connection();

  const result = await getPublicCatalogCached();

  if (!result.ok) {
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
  const servicesByCategory = new Map<string, PublicService[]>();
  for (const service of services) {
    if (!tree.byId.has(service.category_id)) continue;
    directCounts.set(
      service.category_id,
      (directCounts.get(service.category_id) ?? 0) + 1,
    );
    const list = servicesByCategory.get(service.category_id) ?? [];
    list.push(service);
    servicesByCategory.set(service.category_id, list);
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

  const colorById = new Map(
    services.map((service, index) => [service.id, getCategoryColorVar(index)]),
  );
  const toPanelService = (service: PublicService): CatalogPanelService => ({
    id: service.id,
    name: service.name,
    imageUrl: service.image_url,
    placeholderColor: colorById.get(service.id) ?? "var(--cat-1)",
    priceText: formatPanelPrice(service),
    durationMinutes: service.duration_minutes,
    bookable: service.is_bookable,
    consultFirst: service.consult_first,
  });

  const rootCards: CatalogRootCategory[] = tree.roots.map(
    (category, index) => {
      const directServices = (servicesByCategory.get(category.id) ?? []).map(
        toPanelService,
      );
      const groups: CatalogPanelGroup[] = [];
      const collectGroups = (categoryId: string) => {
        for (const child of tree.childrenMap.get(categoryId) ?? []) {
          const childServices = servicesByCategory.get(child.id) ?? [];
          if (childServices.length > 0) {
            groups.push({
              id: child.id,
              name: child.name,
              services: childServices.map(toPanelService),
            });
          }
          collectGroups(child.id);
        }
      };
      collectGroups(category.id);

      return {
        id: category.id,
        name: category.name,
        serviceCount: countServices(category.id),
        color: getCategoryColorVar(index),
        imageUrl: category.image_url,
        directServices,
        groups,
      };
    },
  );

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
          <ServicesCatalog
            categories={rootCards}
            lineOaUrl={shop.line_oa_url ?? ""}
          />
        )}
      </div>
    </main>
  );
}
