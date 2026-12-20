import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import ServicesList, { type ServiceListItem } from "./services-list";
import styles from "./services.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type CategoryRow = {
  id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  is_active: boolean;
};

type ServiceRow = {
  id: string;
  category_id: string;
  name: string;
  price_type: string;
  price: number | null;
  price_male: number | null;
  price_max: number | null;
  trial_price: number | null;
  duration_minutes: number;
  is_active: boolean;
  is_displayed: boolean;
  consult_first: boolean;
  sort_order: number;
};

type ServicesPageProps = {
  searchParams: Promise<{
    category?: string;
    type?: string;
    notice?: string;
    t?: string;
  }>;
};

const priceFormatter = new Intl.NumberFormat("zh-TW");

function formatAmount(value: number | null): string {
  if (value === null || value === undefined) return "—";
  return `NT$ ${priceFormatter.format(value)}`;
}

function formatPrice(service: ServiceRow): string {
  switch (service.price_type) {
    case "dual":
      return `${formatAmount(service.price)}（女）／${formatAmount(service.price_male)}（男）`;
    case "starting":
      return `${formatAmount(service.price)} 起`;
    case "range":
      return `${formatAmount(service.price)}–${formatAmount(service.price_max).replace("NT$ ", "")}`;
    case "trial":
      return `${formatAmount(service.price)}（體驗價 ${formatAmount(service.trial_price)}）`;
    case "quote":
      return "諮詢報價";
    case "fixed":
    default:
      return formatAmount(service.price);
  }
}

export default async function AdminServicesPage({
  searchParams,
}: ServicesPageProps) {
  await connection();
  await requireAdmin();

  const params = await searchParams;
  const categoryParam =
    typeof params.category === "string" ? params.category.trim() : "";
  const notice =
    typeof params.notice === "string" && params.notice ? params.notice : null;
  const noticeType = params.type === "success" ? "success" : "error";

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let shopName = "";
  let categories: CategoryRow[] = [];
  let services: ServiceRow[] = [];

  if (!supabase) {
    loadError =
      "尚未設定 Supabase 環境變數（NEXT_PUBLIC_SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY）。";
  } else {
    const { data: shop, error: shopError } = await supabase
      .from("shops")
      .select("id, name")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (shopError || !shop) {
      loadError = "目前無法讀取店家資料，請確認資料庫已建立並執行種子資料。";
    } else {
      shopName = String(shop.name);

      const [categoriesResult, servicesResult] = await Promise.all([
        supabase
          .from("service_categories")
          .select("id, parent_id, name, sort_order, is_active")
          .eq("shop_id", shop.id)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true }),
        supabase
          .from("services")
          .select(
            "id, category_id, name, price_type, price, price_male, price_max, trial_price, duration_minutes, is_active, is_displayed, consult_first, sort_order",
          )
          .eq("shop_id", shop.id)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true }),
      ]);

      if (categoriesResult.error || servicesResult.error) {
        loadError = "讀取服務項目時發生錯誤，請稍後再試。";
      } else {
        categories = (categoriesResult.data ?? []) as CategoryRow[];
        services = (servicesResult.data ?? []) as ServiceRow[];
      }
    }
  }

  const byId = new Map(categories.map((category) => [category.id, category]));
  const childrenMap = new Map<string | null, CategoryRow[]>();

  for (const category of categories) {
    const parentKey =
      category.parent_id && byId.has(category.parent_id)
        ? category.parent_id
        : null;
    const siblings = childrenMap.get(parentKey) ?? [];
    siblings.push(category);
    childrenMap.set(parentKey, siblings);
  }

  const orderIndex = new Map<string, number>();
  let orderCounter = 0;
  const walkOrder = (parentId: string | null) => {
    for (const category of childrenMap.get(parentId) ?? []) {
      orderIndex.set(category.id, orderCounter);
      orderCounter += 1;
      walkOrder(category.id);
    }
  };
  walkOrder(null);

  const getPath = (id: string): CategoryRow[] => {
    const path: CategoryRow[] = [];
    const seen = new Set<string>();
    let current = byId.get(id);

    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      path.unshift(current);
      current = current.parent_id ? byId.get(current.parent_id) : undefined;
    }

    return path;
  };

  let filterCategory: CategoryRow | null = null;
  let filterIds: Set<string> | null = null;
  let invalidCategory = false;

  if (categoryParam) {
    const found = byId.get(categoryParam);
    if (found) {
      filterCategory = found;
      const ids = new Set<string>();
      const collect = (id: string) => {
        if (ids.has(id)) return;
        ids.add(id);
        for (const child of childrenMap.get(id) ?? []) {
          collect(child.id);
        }
      };
      collect(found.id);
      filterIds = ids;
    } else {
      invalidCategory = true;
    }
  }

  const visibleServices = services
    .filter((service) => !filterIds || filterIds.has(service.category_id))
    .sort(
      (a, b) =>
        (orderIndex.get(a.category_id) ?? 0) -
          (orderIndex.get(b.category_id) ?? 0) ||
        a.sort_order - b.sort_order,
    );

  const listItems: ServiceListItem[] = visibleServices.map((service) => ({
    id: service.id,
    name: service.name,
    path: getPath(service.category_id)
      .map((category) => category.name)
      .join(" › "),
    priceLabel: formatPrice(service),
    duration: service.duration_minutes,
    is_active: service.is_active,
    is_displayed: service.is_displayed,
    consult_first: service.consult_first,
  }));

  const roots = (childrenMap.get(null) ?? []).map((category) => ({
    id: category.id,
    name: category.name,
  }));

  const filterPath = filterCategory
    ? getPath(filterCategory.id)
        .map((category) => category.name)
        .join(" › ")
    : "";

  const activeRootId = filterCategory
    ? (getPath(filterCategory.id)[0]?.id ?? null)
    : null;

  return (
    <div className={styles.content}>
      <div>
        <h1 className={styles.pageTitle}>服務項目</h1>
        {shopName && <p className={styles.shopName}>{shopName}</p>}
      </div>

      {loadError ? (
        <section className={styles.loadError} role="alert">
          {loadError}
        </section>
      ) : (
        <>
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

          {invalidCategory && (
            <p className={styles.noticeError} role="alert">
              找不到指定的分類，以下顯示全部服務。
            </p>
          )}

          <ServicesList
            services={listItems}
            roots={roots}
            filterPath={filterPath}
            activeRootId={activeRootId}
            categoryParam={filterCategory ? filterCategory.id : ""}
          />
        </>
      )}
    </div>
  );
}
