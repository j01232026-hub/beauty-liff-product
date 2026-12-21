import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { createServiceAction } from "../actions";
import ServiceForm, {
  type CategoryOption,
  type EditableService,
} from "../service-form";
import styles from "../service-form.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type NewServicePageProps = {
  searchParams: Promise<{ category?: string }>;
};

type CategoryRow = {
  id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  is_active: boolean;
};

export default async function NewServicePage({
  searchParams,
}: NewServicePageProps) {
  await connection();
  await requireAdmin();

  const query = await searchParams;
  const categoryParam =
    typeof query.category === "string" ? query.category.trim() : "";
  const backHref = categoryParam
    ? `/admin/services?category=${encodeURIComponent(categoryParam)}`
    : "/admin/services";

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let shopName = "";
  let categoryOptions: CategoryOption[] = [];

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

      const { data, error } = await supabase
        .from("service_categories")
        .select("id, parent_id, name, sort_order, is_active")
        .eq("shop_id", shop.id)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });

      if (error) {
        loadError = "讀取分類資料時發生錯誤，請稍後再試。";
      } else {
        const categories = (data ?? []) as CategoryRow[];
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

        const options: CategoryOption[] = [];
        const walk = (parentId: string | null, trail: string[]) => {
          for (const category of childrenMap.get(parentId) ?? []) {
            const nextTrail = [...trail, category.name];
            options.push({
              id: category.id,
              label: nextTrail.join(" › "),
            });
            walk(category.id, nextTrail);
          }
        };
        walk(null, []);
        categoryOptions = options;
      }
    }
  }

  const preselectCategory = categoryOptions.some(
    (option) => option.id === categoryParam,
  )
    ? categoryParam
    : "";

  const defaultService: EditableService = {
    id: "",
    name: "",
    description: "",
    category_id: preselectCategory,
    price_type: "fixed",
    price: null,
    price_male: null,
    price_max: null,
    trial_price: null,
    duration_minutes: 60,
    deposit_amount: null,
    is_displayed: true,
    is_bookable: true,
    consult_first: false,
    is_active: true,
    aftercare_days: null,
    aftercare_text: "",
    sort_order: null,
    image_url: null,
  };

  return (
    <div className={styles.content}>
      <a href={backHref} className={styles.backLink}>
        ‹ 返回清單
      </a>

      {loadError ? (
        <section className={styles.noticeError} role="alert">
          {loadError}
        </section>
      ) : (
        <>
          <div>
            <h1 className={styles.pageTitle}>新增服務項目</h1>
            {shopName && <p className={styles.pageSubtitle}>{shopName}</p>}
          </div>

          <ServiceForm
            mode="create"
            service={defaultService}
            categoryOptions={categoryOptions}
            returnCategory={categoryParam}
            saveAction={createServiceAction}
          />
        </>
      )}
    </div>
  );
}
