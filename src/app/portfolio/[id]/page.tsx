import { connection } from "next/server";
import {
  buildPublicTree,
  getCategoryPath,
  getPublicCatalogCached,
} from "@/lib/customer-catalog";
import { mapPortfolioRow, type PublicPortfolioItem } from "@/lib/portfolio";
import { formatServicePrice } from "@/lib/price-format";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import PortfolioActions from "./portfolio-actions";
import styles from "../portfolio.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type PortfolioDetailPageProps = {
  params: Promise<{ id: string }>;
};

function NoticePage({
  message,
  backHref,
  backLabel,
}: {
  message: string;
  backHref: string;
  backLabel: string;
}) {
  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* 原生連結：確保返回時取得最新資料 */}
        <a href={backHref} className={styles.backLink}>
          {backLabel}
        </a>
        <section className={styles.noticeCard} role="alert">
          {message}
        </section>
      </div>
    </main>
  );
}

export default async function PortfolioDetailPage({
  params,
}: PortfolioDetailPageProps) {
  await connection();

  const { id } = await params;
  const supabase = getSupabaseAdmin();
  const result = await getPublicCatalogCached();

  if (!supabase || !result.ok) {
    return (
      <NoticePage
        message="目前無法載入作品資料，請稍後再試。"
        backHref="/"
        backLabel="‹ 返回首頁"
      />
    );
  }

  const { shop, categories, services } = result.catalog;
  const { data: itemData, error: itemError } = await supabase
    .from("portfolio_items")
    .select(
      "id, title, description, image_url, width, height, tags, service_id, category_id, staff_id",
    )
    .eq("id", id)
    .eq("shop_id", shop.id)
    .eq("consent", true)
    .eq("is_published", true)
    .maybeSingle();

  if (itemError || !itemData) {
    return (
      <NoticePage
        message="此作品目前未公開或不存在。"
        backHref="/"
        backLabel="‹ 返回首頁"
      />
    );
  }

  const item: PublicPortfolioItem = mapPortfolioRow(
    itemData as Parameters<typeof mapPortfolioRow>[0],
  );

  const tree = buildPublicTree(categories);
  const service = item.serviceId
    ? services.find(
        (candidate) =>
          candidate.id === item.serviceId &&
          tree.byId.has(candidate.category_id),
      ) ?? null
    : null;

  const categoryPath = service
    ? getCategoryPath(tree.byId, service.category_id)
        .map((category) => category.name)
        .join(" › ")
    : "";

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* 原生連結：確保返回時取得最新資料 */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>

        <article className={styles.card}>
          <div
            className={styles.imageWrap}
            style={{ aspectRatio: `${item.width} / ${item.height}` }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={item.imageUrl}
              alt={item.title || "作品照片"}
              width={item.width}
              height={item.height}
              decoding="async"
              className={styles.image}
            />
          </div>
          <div className={styles.body}>
            <h1 className={`${styles.title} ${styles.serif}`}>
              {item.title || "作品欣賞"}
            </h1>
            {item.description && (
              <p className={styles.description}>{item.description}</p>
            )}
            {item.tags.length > 0 && (
              <ul className={styles.tags} aria-label="作品標籤">
                {item.tags.map((tag) => (
                  <li key={tag} className={styles.tag}>
                    {tag}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </article>

        {service ? (
          <section className={styles.serviceCard}>
            <h2 className={`${styles.sectionTitle} ${styles.serif}`}>
              對應服務
            </h2>
            {/* 原生連結：確保進入服務詳情時取得最新資料 */}
            <a
              href={`/services/item/${service.id}`}
              className={styles.serviceLink}
            >
              <span className={styles.serviceInfo}>
                <span className={styles.serviceName}>{service.name}</span>
                <span className={styles.serviceMeta}>
                  {categoryPath
                    ? `${categoryPath}・時長 ${service.duration_minutes} 分鐘`
                    : `時長 ${service.duration_minutes} 分鐘`}
                </span>
              </span>
              <span className={styles.servicePrice}>
                {formatServicePrice(service)}
              </span>
            </a>
          </section>
        ) : (
          <section className={styles.emptyServiceCard}>
            這件作品尚未對應服務項目，歡迎先諮詢設計師了解細節。
          </section>
        )}
      </div>

      <PortfolioActions
        portfolioTitle={item.title ?? ""}
        serviceId={service?.id ?? null}
        serviceName={service?.name ?? ""}
        lineOaUrl={shop.line_oa_url ?? ""}
      />
    </main>
  );
}
