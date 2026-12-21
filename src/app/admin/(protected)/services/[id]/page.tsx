import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  deleteServiceAction,
  updateServiceAction,
} from "../actions";
import ServiceForm, {
  type CategoryOption,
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

type CategoryRow = {
  id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  is_active: boolean;
};

export default async function ServiceEditPage({
  params,
  searchParams,
}: ServiceEditPageProps) {
  await connection();
  await requireAdmin();

  const { id } = await params;
  const query = await searchParams;
  const returnCategory =
    typeof query.category === "string" ? query.category.trim() : "";
  const backHref = returnCategory
    ? `/admin/services?category=${encodeURIComponent(returnCategory)}`
    : "/admin/services";

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let service: EditableService | null = null;
  let categoryOptions: CategoryOption[] = [];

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
          .select("id, parent_id, name, sort_order, is_active")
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

        const categories = (categoriesResult.data ?? []) as CategoryRow[];
        const byId = new Map(
          categories.map((category) => [category.id, category]),
        );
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

  return (
    <div className={styles.content}>
      <a href={backHref} className={styles.backLink}>
        ‹ 返回清單
      </a>

      {loadError || !service ? (
        <section className={styles.noticeError} role="alert">
          {loadError ?? "找不到這個服務項目，可能已被移除。"}
        </section>
      ) : (
        <>
          <div>
            <h1 className={styles.pageTitle}>編輯服務項目</h1>
            <p className={styles.pageSubtitle}>{service.name}</p>
          </div>

          <ServiceForm
            mode="edit"
            service={service}
            categoryOptions={categoryOptions}
            returnCategory={returnCategory}
            saveAction={updateServiceAction}
            deleteAction={deleteServiceAction}
          />
        </>
      )}
    </div>
  );
}
