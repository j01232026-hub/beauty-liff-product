import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import CategoriesManager, { type CategoryItem } from "./categories-manager";
import styles from "./categories.module.css";

export const instant = false;

type CategoriesPageProps = {
  searchParams: Promise<{ type?: string; notice?: string; t?: string }>;
};

export default async function AdminCategoriesPage({
  searchParams,
}: CategoriesPageProps) {
  await connection();
  await requireAdmin();

  const params = await searchParams;
  const notice =
    typeof params.notice === "string" && params.notice ? params.notice : null;
  const noticeType = params.type === "success" ? "success" : "error";
  const version = typeof params.t === "string" ? params.t : "";

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let shopName = "";
  let categories: CategoryItem[] = [];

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
          .select("id, parent_id, name, sort_order, is_active, image_url")
          .eq("shop_id", shop.id)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true }),
        supabase
          .from("services")
          .select("category_id")
          .eq("shop_id", shop.id),
      ]);

      if (categoriesResult.error || servicesResult.error) {
        loadError = "讀取分類資料時發生錯誤，請稍後再試。";
      } else {
        type RawCategory = Omit<CategoryItem, "service_total">;
        const raw = (categoriesResult.data ?? []) as RawCategory[];

        const directCounts = new Map<string, number>();
        for (const row of (servicesResult.data ?? []) as {
          category_id: string | null;
        }[]) {
          if (!row.category_id) continue;
          directCounts.set(
            row.category_id,
            (directCounts.get(row.category_id) ?? 0) + 1,
          );
        }

        const validIds = new Set(raw.map((row) => row.id));
        const childMap = new Map<string, string[]>();
        for (const row of raw) {
          if (row.parent_id && validIds.has(row.parent_id)) {
            const children = childMap.get(row.parent_id) ?? [];
            children.push(row.id);
            childMap.set(row.parent_id, children);
          }
        }

        const totals = new Map<string, number>();
        const computeTotal = (id: string): number => {
          const cached = totals.get(id);
          if (cached !== undefined) return cached;

          let sum = directCounts.get(id) ?? 0;
          for (const childId of childMap.get(id) ?? []) {
            sum += computeTotal(childId);
          }
          totals.set(id, sum);
          return sum;
        };

        categories = raw.map((row) => ({
          ...row,
          service_total: computeTotal(row.id),
        }));
      }
    }
  }

  return (
    <div className={styles.content}>
      {notice && (
        <p
          className={
            noticeType === "success" ? styles.noticeSuccess : styles.noticeError
          }
          role={noticeType === "error" ? "alert" : "status"}
        >
          {notice}
        </p>
      )}

      {loadError ? (
        <section className={styles.loadError} role="alert">
          {loadError}
        </section>
      ) : (
        <CategoriesManager
          categories={categories}
          shopName={shopName}
          version={version}
        />
      )}
    </div>
  );
}
