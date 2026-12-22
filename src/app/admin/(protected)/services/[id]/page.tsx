import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  buildAdminCategoryGroups,
  buildAdminCategoryTree,
  getAdminCategoryPathText,
  type AdminCategoryRow,
} from "@/lib/service-admin";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  deleteServiceAction,
  updateServiceAction,
} from "../actions";
import ServiceForm, {
  type CategoryOptionGroup,
  type EditableService,
} from "../service-form";
import styles from "../service-form.module.css";

export const instant = false;
// 編輯頁一律重新讀取最新資料，不參與預取快取
export const prefetch = "force-disabled";

type ServiceEditPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ category?: string }>;
};

export default async function ServiceEditPage({
  params,
  searchParams,
}: ServiceEditPageProps) {
  await connection();
  await requireAdmin();

  const { id } = await params;
  const query = await searchParams;
  const queryCategory =
    typeof query.category === "string" ? query.category.trim() : "";

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let service: EditableService | null = null;
  let categoryGroups: CategoryOptionGroup[] = [];
  let categoryPath = "";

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
      const [serviceResult, categoriesResult] = await Promise.all([
        supabase
          .from("services")
          .select(
            "id, name, description, category_id, price_type, price, price_male, price_max, trial_price, duration_minutes, deposit_amount, is_displayed, is_bookable, consult_first, is_active, aftercare_days, aftercare_text, sort_order, image_url",
          )
          .eq("id", id)
          .eq("shop_id", shop.id)
          .maybeSingle(),
        supabase
          .from("service_categories")
          .select("id, parent_id, name, sort_order, is_active, image_url")
          .eq("shop_id", shop.id)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true }),
      ]);

      if (serviceResult.error || categoriesResult.error) {
        loadError = "讀取服務項目時發生錯誤，請稍後再試。";
      } else if (!serviceResult.data) {
        loadError = "找不到這個服務項目，可能已被移除。";
      } else {
        const rawService = serviceResult.data as {
          id: string;
          name: string;
          description: string | null;
          category_id: string;
          price_type: string;
          price: number | null;
          price_male: number | null;
          price_max: number | null;
          trial_price: number | null;
          duration_minutes: number;
          deposit_amount: number | null;
          is_displayed: boolean;
          is_bookable: boolean;
          consult_first: boolean;
          is_active: boolean;
          aftercare_days: number | null;
          aftercare_text: string | null;
          sort_order: number;
          image_url: string | null;
        };

        service = {
          id: rawService.id,
          name: rawService.name,
          description: rawService.description ?? "",
          category_id: rawService.category_id,
          price_type: rawService.price_type,
          price: rawService.price,
          price_male: rawService.price_male,
          price_max: rawService.price_max,
          trial_price: rawService.trial_price,
          duration_minutes: rawService.duration_minutes,
          deposit_amount: rawService.deposit_amount,
          is_displayed: rawService.is_displayed,
          is_bookable: rawService.is_bookable,
          consult_first: rawService.consult_first,
          is_active: rawService.is_active,
          aftercare_days: rawService.aftercare_days,
          aftercare_text: rawService.aftercare_text ?? "",
          sort_order: rawService.sort_order,
          image_url: rawService.image_url ?? null,
        };

        const categories = (categoriesResult.data ?? []) as AdminCategoryRow[];
        const tree = buildAdminCategoryTree(categories);
        categoryGroups = buildAdminCategoryGroups(categories).map((group) => ({
          id: group.id,
          name: group.name,
          is_active: group.is_active,
          options: group.options.map((option) => ({
            id: option.id,
            label: option.label,
            is_active: option.is_active,
          })),
        }));
        categoryPath = getAdminCategoryPathText(tree.byId, service.category_id);
      }
    }
  }

  return (
    <div className={styles.content}>
      {loadError || !service ? (
        <section className={styles.noticeError} role="alert">
          {loadError ?? "找不到這個服務項目，可能已被移除。"}
        </section>
      ) : (
        <>
          <div>
            <h1 className={styles.pageTitle}>編輯服務</h1>
            <p className={styles.pageSubtitle}>{service.name}</p>
          </div>

          <ServiceForm
            mode="edit"
            service={service}
            categoryGroups={categoryGroups}
            categoryPath={categoryPath}
            returnCategory={queryCategory || service.category_id}
            saveAction={updateServiceAction}
            deleteAction={deleteServiceAction}
          />
        </>
      )}
    </div>
  );
}
