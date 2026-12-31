import { connection } from "next/server";
import {
  buildPublicTree,
  getCategoryPath,
  getPublicCatalogCached,
} from "@/lib/customer-catalog";
import { formatServicePrice } from "@/lib/price-format";
import { getCategoryColorVar } from "@/lib/theme";
import BookingActions from "./booking-actions";
import styles from "../../customer.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type ServiceItemPageProps = {
  params: Promise<{ id: string }>;
};

export default async function CustomerServiceItemPage({
  params,
}: ServiceItemPageProps) {
  await connection();

  const { id } = await params;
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
  const service = services.find((item) => item.id === id);

  if (!service || !tree.byId.has(service.category_id)) {
    console.warn(
      "[services/item] rejected",
      JSON.stringify({
        shopId: result.catalog.shop.id ?? null,
        serviceId: id,
        reason: "not_found_or_other_shop",
      }),
    );
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          {/* 原生連結：確保每次進入都向伺服器取得最新資料 */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className={styles.backLink}>
            ‹ 返回首頁
          </a>
          <section className={styles.noticeCard} role="alert">
            此服務目前未開放或不存在。
          </section>
        </div>
      </main>
    );
  }

  const path = getCategoryPath(tree.byId, service.category_id);
  const root = path[0];
  const rootIndex = Math.max(
    0,
    tree.roots.findIndex((item) => item.id === root.id),
  );
  const serviceIndex = services.findIndex((item) => item.id === service.id);
  const placeholderColor = getCategoryColorVar(
    serviceIndex >= 0 ? serviceIndex : rootIndex,
  );
  const serviceInitial = service.name.trim().slice(0, 1) || "服";

  return (
    <main className={styles.page}>
      <div className={`${styles.container} ${styles.detailContainer}`}>
        <a href={`/services/${service.category_id}`} className={styles.backLink}>
          ‹ 返回分類
        </a>

        <nav className={styles.breadcrumb} aria-label="分類路徑">
          {path.map((category, index) => (
            <span key={category.id}>
              {index > 0 && (
                <span className={styles.crumbSep} aria-hidden="true">
                  {" › "}
                </span>
              )}
              <a
                href={`/services/${category.id}`}
                className={styles.crumbLink}
              >
                {category.name}
              </a>
            </span>
          ))}
        </nav>

        <div
          className={styles.detailHero}
          style={service.image_url ? undefined : { background: placeholderColor }}
        >
          {service.image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={service.image_url}
              alt={service.name}
              width={1200}
              height={900}
              loading="eager"
              fetchPriority="high"
              decoding="async"
              className={styles.detailHeroImage}
            />
          ) : (
            <span className={styles.artworkPlaceholder} aria-hidden="true">
              <span className={`${styles.artworkInitial} ${styles.heroInitial}`}>
                {serviceInitial}
              </span>
            </span>
          )}
        </div>

        <header className={styles.detailHeader}>
          <h1 className={`${styles.detailTitle} ${styles.serif}`}>
            {service.name}
          </h1>
          <div className={styles.detailPriceRow}>
            <span className={styles.detailPrice}>
              {formatServicePrice(service)}
            </span>
            <span className={styles.detailDuration}>
              時長 {service.duration_minutes} 分鐘
            </span>
          </div>
        </header>

        {service.description && (
          <section className={styles.detailCard}>
            <h2 className={`${styles.detailSectionTitle} ${styles.serif}`}>
              服務說明
            </h2>
            <p className={styles.detailText}>{service.description}</p>
          </section>
        )}

        {service.aftercare_text && (
          <section className={styles.detailCard}>
            <h2 className={`${styles.detailSectionTitle} ${styles.serif}`}>
              售後說明
            </h2>
            <p className={styles.detailText}>{service.aftercare_text}</p>
          </section>
        )}
      </div>

      <BookingActions
        serviceId={service.id}
        serviceName={service.name}
        lineOaId={result.catalog.shop.line_oa_id ?? ""}
        bookable={service.is_bookable}
        consultFirst={service.consult_first}
      />
    </main>
  );
}
