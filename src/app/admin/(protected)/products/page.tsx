import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  loadAllProducts,
  PRODUCT_MIGRATION_HINT,
  type ProductRecord,
} from "@/lib/products";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import ProductsManager from "./products-manager";
import styles from "./products.module.css";

export const instant = false;
export const prefetch = "force-disabled";

function firstParam(value: string | string[] | undefined): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return null;
}

export default async function AdminProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  await requireAdmin();

  let params: Record<string, string | string[] | undefined> = {};
  try {
    params = (await searchParams) ?? {};
  } catch {
    params = {};
  }
  const notice = firstParam(params.notice);

  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();
  let products: ProductRecord[] = [];
  let loadError: string | null = null;

  if (!supabase || !shop) {
    loadError = "目前無法讀取商品資料，請確認 Supabase 環境變數與店家資料。";
  } else {
    const result = await loadAllProducts(supabase, shop.id);
    if (!result.ok) {
      loadError = result.missing
        ? PRODUCT_MIGRATION_HINT
        : "讀取商品資料失敗，請稍後再試。";
    } else {
      products = result.products;
    }
  }

  if (loadError) {
    return (
      <div className={styles.page}>
        <header className={styles.pageHeader}>
          <div>
            <h1 className={`${styles.pageTitle} ${styles.serif}`}>商品管理</h1>
          </div>
        </header>
        <section className={styles.errorBox} role="alert">
          {loadError}
        </section>
      </div>
    );
  }

  return (
    <ProductsManager
      initialProducts={products}
      mode={shop?.productMode ?? "inventory"}
      initialNotice={notice ? notice.slice(0, 200) : null}
    />
  );
}
