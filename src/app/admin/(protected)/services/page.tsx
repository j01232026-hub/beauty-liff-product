import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  buildAdminCategoryTree,
  getAdminCategoryPath,
  type AdminCategoryRow,
  type AdminServiceRow,
} from "@/lib/service-admin";
import { getCategoryColorVar } from "@/lib/theme";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import ServiceManagerClient from "./service-manager-client";
import ServiceRow from "./service-row";
import styles from "./service-manager.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type ServicesPageProps = {
  searchParams: Promise<{
    category?: string;
    open?: string;
    type?: string;
    notice?: string;
    t?: string;
  }>;
};

export default async function AdminServicesPage({
  searchParams,
}: ServicesPageProps) {
  await connection();
  await requireAdmin();

  const params = await searchParams;
  const categoryParam =
    typeof params.category === "string" ? params.category.trim() : "";
  const openParam =
    typeof params.open === "string" ? params.open.trim() : "";
  const notice =
    typeof params.notice === "string" && params.notice ? params.notice : null;
  const noticeType = params.type === "success" ? "success" : "error";
  const version = typeof params.t === "string" ? params.t : "";

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let categories: AdminCategoryRow[] = [];
  let services: AdminServiceRow[] = [];

  if (!supabase) {
    loadError =
      "尚未設定 Supabase 環境變數（NEXT_PUBLIC_SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY）。";
  } else {
    const { data: shop, error: shopError } = await supabase
      .from("shops")
      .select("id")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (shopError || !shop) {
      loadError = "目前無法讀取店家資料，請確認資料庫已建立並執行種子資料。";
    } else {
      const [categoriesResult, servicesResult] = await Promise.all([
        supabase
          .from("service_categories")
          .select("id, parent_id, name, sort_order, is_active, image_url")
          .eq("shop_id", shop.id)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true }),
        supabase
          .from("services")
          .select(
            "id, category_id, name, price_type, price, price_male, price_max, trial_price, duration_minutes, is_active, is_displayed, is_bookable, consult_first, sort_order, image_url",
          )
          .eq("shop_id", shop.id)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true }),
      ]);

      if (categoriesResult.error || servicesResult.error) {
        loadError = "讀取服務管理資料時發生錯誤，請稍後再試。";
      } else {
        categories = (categoriesResult.data ?? []) as AdminCategoryRow[];
        services = (servicesResult.data ?? []) as AdminServiceRow[];
      }
    }
  }

  if (loadError) {
    return (
      <div className={styles.page}>
        <header className={styles.pageHeader}>
          <div className={styles.headerText}>
            <h1 className={styles.pageTitle}>服務管理</h1>
          </div>
        </header>
        <section className={styles.noticeError} role="alert">
          {loadError}
        </section>
      </div>
    );
  }

  const tree = buildAdminCategoryTree(categories);
  const foundCategory = categoryParam
    ? tree.byId.get(categoryParam) ?? null
    : null;
  const foundPath = foundCategory
    ? getAdminCategoryPath(tree.byId, foundCategory.id)
    : [];
  const isSubcategoryPage =
    Boolean(foundCategory) &&
    Boolean(foundCategory?.parent_id) &&
    foundPath.length === 2 &&
    !foundPath[0]?.parent_id;

  if (foundCategory && isSubcategoryPage) {
    const root = foundPath[0];
    const categoryServices = services.filter(
      (service) => service.category_id === foundCategory.id,
    );
    const colorById = new Map(
      services.map((service, index) => [
        service.id,
        getCategoryColorVar(index),
      ]),
    );

    return (
      <div className={styles.page}>
        <header className={styles.pageHeader}>
          <div className={styles.headerText}>
            <h1 className={styles.pageTitle}>
              {foundCategory.name}
              {!foundCategory.is_active && (
                <span className={styles.titleInactiveTag}>已停用</span>
              )}
            </h1>
            <p className={styles.pageSubtitle}>{root.name}</p>
          </div>
          <a
            href={`/admin/services/new?category=${encodeURIComponent(foundCategory.id)}`}
            className={styles.primaryCapsule}
          >
            ＋ 新增服務
          </a>
        </header>

        {notice && (
          <p
            className={
              noticeType === "success"
                ? styles.noticeSuccess
                : styles.noticeError
            }
            role={noticeType === "error" ? "alert" : "status"}
          >
            {notice}
          </p>
        )}

        {categoryServices.length === 0 ? (
          <div className={styles.emptyCard}>
            <p className={styles.emptyTitle}>這個次分類還沒有服務項目</p>
            <p className={styles.emptyText}>
              新增服務會自動歸到「{root.name} › {foundCategory.name}」，不需要再選分類。
            </p>
            <a
              href={`/admin/services/new?category=${encodeURIComponent(foundCategory.id)}`}
              className={styles.primaryCapsule}
            >
              ＋ 新增第一個服務
            </a>
          </div>
        ) : (
          <div className={styles.serviceList}>
            {categoryServices.map((service) => (
              <ServiceRow
                key={service.id}
                service={service}
                placeholderColor={
                  colorById.get(service.id) || "var(--cat-1)"
                }
                href={`/admin/services/${service.id}?category=${encodeURIComponent(foundCategory.id)}`}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  let initialOpenRootId: string | null = null;
  let effectiveNotice = notice;
  let effectiveNoticeType: "success" | "error" = noticeType;

  if (foundCategory && !foundCategory.parent_id) {
    initialOpenRootId = foundCategory.id;
  } else if (categoryParam) {
    effectiveNotice =
      notice ?? "找不到指定的分類，已顯示服務管理分類樹。";
    effectiveNoticeType = notice ? effectiveNoticeType : "error";
  } else if (openParam && tree.byId.has(openParam)) {
    const openCategory = tree.byId.get(openParam);
    if (openCategory && !openCategory.parent_id) {
      initialOpenRootId = openParam;
    }
  }

  return (
    <ServiceManagerClient
      categories={categories}
      services={services}
      initialOpenRootId={initialOpenRootId}
      notice={effectiveNotice}
      noticeType={effectiveNoticeType}
      version={version}
    />
  );
}
