import { connection } from "next/server";
import {
  buildPublicTree,
  getCategoryPath,
  getPublicCatalogCached,
  type PublicCategory,
  type PublicService,
} from "@/lib/customer-catalog";
import { formatServicePrice } from "@/lib/price-format";
import { getCategoryColorVar } from "@/lib/theme";
import styles from "../customer.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type CategoryPageProps = {
  params: Promise<{ categoryId: string }>;
};

function ServiceList({
  services,
  colorById,
}: {
  services: PublicService[];
  colorById: Map<string, string>;
}) {
  return (
    <ul className={styles.serviceList}>
      {services.map((service) => {
        const placeholderColor = colorById.get(service.id) ?? "var(--cat-1)";
        const initial = service.name.trim().slice(0, 1) || "服";
        return (
          <li key={service.id} className={styles.serviceItem}>
            <a
              href={`/services/item/${service.id}`}
              className={styles.serviceCard}
            >
              <span
                className={styles.serviceThumb}
                style={
                  service.image_url ? undefined : { background: placeholderColor }
                }
              >
                {service.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={service.image_url}
                    alt=""
                    loading="lazy"
                    className={styles.serviceThumbImage}
                  />
                ) : (
                  <span className={styles.artworkPlaceholder} aria-hidden="true">
                    <span className={`${styles.artworkInitial} ${styles.thumbInitial}`}>
                      {initial}
                    </span>
                  </span>
                )}
              </span>
              <span className={styles.serviceMain}>
                <span className={styles.serviceNameLine}>
                  <span className={styles.serviceName}>{service.name}</span>
                  {service.consult_first && (
                    <span className={styles.tagConsult}>先諮詢</span>
                  )}
                </span>
                <span className={styles.serviceMeta}>
                  {formatServicePrice(service)} · {service.duration_minutes} 分鐘
                </span>
              </span>
              <span className={styles.chevron} aria-hidden="true">
                ›
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export default async function CustomerCategoryPage({
  params,
}: CategoryPageProps) {
  await connection();

  const { categoryId } = await params;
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

  const { categories, services } = result.catalog;
  const tree = buildPublicTree(categories);
  const category = tree.byId.get(categoryId);

  if (!category) {
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          {/* 原生連結：確保每次進入都向伺服器取得最新資料 */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className={styles.backLink}>
            ‹ 返回首頁
          </a>
          <section className={styles.noticeCard} role="alert">
            此分類目前未開放或不存在。
          </section>
        </div>
      </main>
    );
  }

  const path = getCategoryPath(tree.byId, category.id);
  const root = path[0];
  const rootIndex = Math.max(
    0,
    tree.roots.findIndex((item) => item.id === root.id),
  );
  const accent = getCategoryColorVar(rootIndex);
  const colorById = new Map(
    services.map((service, index) => [service.id, getCategoryColorVar(index)]),
  );

  const parent = category.parent_id
    ? tree.byId.get(category.parent_id)
    : undefined;
  const backHref = parent ? `/services/${parent.id}` : "/";
  const backLabel = parent ? "‹ 返回上一層" : "‹ 返回首頁";

  const servicesByCategory = new Map<string, PublicService[]>();
  for (const service of services) {
    if (!tree.byId.has(service.category_id)) continue;
    const list = servicesByCategory.get(service.category_id) ?? [];
    list.push(service);
    servicesByCategory.set(service.category_id, list);
  }

  const directServices = servicesByCategory.get(category.id) ?? [];

  const groups: { category: PublicCategory; services: PublicService[] }[] =
    [];
  const collectGroups = (categoryIdKey: string) => {
    for (const child of tree.childrenMap.get(categoryIdKey) ?? []) {
      const childServices = servicesByCategory.get(child.id) ?? [];
      if (childServices.length > 0) {
        groups.push({ category: child, services: childServices });
      }
      collectGroups(child.id);
    }
  };
  collectGroups(category.id);

  const totalCount =
    directServices.length +
    groups.reduce((sum, group) => sum + group.services.length, 0);

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <a href={backHref} className={styles.backLink}>
          {backLabel}
        </a>

        {path.length > 1 && (
          <p className={styles.breadcrumb}>
            {path.map((item) => item.name).join(" › ")}
          </p>
        )}

        <header className={styles.pageHeader}>
          <h1 className={`${styles.pageTitle} ${styles.serif}`}>
            {category.name}
          </h1>
          <p className={styles.pageSubtitle}>共 {totalCount} 項服務</p>
        </header>

        {totalCount === 0 ? (
          <p className={styles.empty}>此分類目前沒有可顯示的服務。</p>
        ) : (
          <>
            {directServices.length > 0 && (
              <section className={styles.group}>
                <ServiceList
                  services={directServices}
                  colorById={colorById}
                />
              </section>
            )}

            {groups.map((group) => (
              <section key={group.category.id} className={styles.group}>
                <a
                  href={`/services/${group.category.id}`}
                  className={styles.groupHeader}
                >
                  <span
                    className={styles.groupDot}
                    style={{ background: accent }}
                    aria-hidden="true"
                  />
                  <h2 className={`${styles.groupTitle} ${styles.serif}`}>
                    {group.category.name}
                  </h2>
                  <span className={styles.groupCount}>
                    {group.services.length} 項
                  </span>
                  <span className={styles.chevron} aria-hidden="true">
                    ›
                  </span>
                </a>
                <ServiceList services={group.services} colorById={colorById} />
              </section>
            ))}
          </>
        )}
      </div>
    </main>
  );
}
