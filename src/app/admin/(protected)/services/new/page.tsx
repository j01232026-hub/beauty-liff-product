import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  buildAdminCategoryGroups,
  buildAdminCategoryTree,
  getAdminCategoryPathText,
  type AdminCategoryRow,
} from "@/lib/service-admin";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { createServiceAction } from "../actions";
import ServiceForm, {
  type CategoryOptionGroup,
  type EditableService,
} from "../service-form";
import styles from "../service-form.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type NewServicePageProps = {
  searchParams: Promise<{ category?: string }>;
};

export default async function NewServicePage({
  searchParams,
}: NewServicePageProps) {
  await connection();
  await requireAdmin();

  const query = await searchParams;
  const categoryParam =
    typeof query.category === "string" ? query.category.trim() : "";

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let shopName = "";
  let categories: AdminCategoryRow[] = [];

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
        .select("id, parent_id, name, sort_order, is_active, image_url")
        .eq("shop_id", shop.id)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });

      if (error) {
        loadError = "讀取分類資料時發生錯誤，請稍後再試。";
      } else {
        categories = (data ?? []) as AdminCategoryRow[];
      }
    }
  }

  const tree = buildAdminCategoryTree(categories);
  const foundCategory = categoryParam
    ? tree.byId.get(categoryParam) ?? null
    : null;
  const foundChildren = foundCategory
    ? (tree.childrenMap.get(foundCategory.id) ?? [])
    : [];
  const isAssignable = (() => {
    if (!foundCategory) return false;
    if (!foundCategory.parent_id) return foundChildren.length === 0;
    const parent = tree.byId.get(foundCategory.parent_id);
    return Boolean(parent && !parent.parent_id);
  })();
  const lockedCategory = Boolean(foundCategory && isAssignable);
  const preselectCategory = lockedCategory && foundCategory ? foundCategory.id : "";

  const categoryGroups: CategoryOptionGroup[] = buildAdminCategoryGroups(
    categories,
  ).map((group) => ({
    id: group.id,
    name: group.name,
    is_active: group.is_active,
    options: group.options.map((option) => ({
      id: option.id,
      label: option.label,
      is_active: option.is_active,
    })),
  }));

  const categoryPath =
    lockedCategory && foundCategory
      ? getAdminCategoryPathText(tree.byId, foundCategory.id)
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
      {loadError ? (
        <section className={styles.noticeError} role="alert">
          {loadError}
        </section>
      ) : (
        <>
          <div>
            <h1 className={styles.pageTitle}>新增服務</h1>
            {shopName && <p className={styles.pageSubtitle}>{shopName}</p>}
          </div>

          <ServiceForm
            mode="create"
            service={defaultService}
            categoryGroups={categoryGroups}
            categoryPath={categoryPath}
            lockCategory={lockedCategory}
            returnCategory={preselectCategory}
            saveAction={createServiceAction}
          />
        </>
      )}
    </div>
  );
}
