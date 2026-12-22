import { connection } from "next/server";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin-auth";
import {
  isMissingProductsError,
  loadProductStockLogs,
  mapProductRow,
  PRODUCT_MIGRATION_HINT,
  type ProductRecord,
  type ProductStockLog,
} from "@/lib/products";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import ProductForm from "../product-form";
import styles from "../products.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function AdminEditProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  await requireAdmin();
  const { id } = await params;
  const shop = await getCurrentShopSettings();
  const supabase = getSupabaseAdmin();

  let product: ProductRecord | null = null;
  let logs: ProductStockLog[] = [];
  let loadError: string | null = null;

  if (!supabase || !shop) {
    loadError = "目前無法讀取商品資料，請確認 Supabase 環境變數與店家資料。";
  } else {
    const { data, error } = await supabase
      .from("products")
      .select(
        "id, shop_id, name, price, cost, image_url, description, stock_quantity, low_stock_threshold, is_active, sort_order, sold_count, is_demo, created_at, updated_at",
      )
      .eq("id", id)
      .eq("shop_id", shop.id)
      .maybeSingle();
    if (error) {
      loadError = isMissingProductsError(error)
        ? PRODUCT_MIGRATION_HINT
        : "讀取商品資料失敗，請稍後再試。";
    } else if (!data) {
      loadError = "找不到此商品，可能已被刪除。";
    } else {
      product = mapProductRow(data as Record<string, unknown>);
      logs = await loadProductStockLogs(supabase, shop.id, product.id);
    }
  }

  if (loadError || !product) {
    return (
      <div className={styles.page}>
        <header className={styles.pageHeader}>
          <div>
            <h1 className={`${styles.pageTitle} ${styles.serif}`}>編輯商品</h1>
          </div>
        </header>
        <section className={styles.errorBox} role="alert">
          {loadError ?? "找不到此商品。"}
        </section>
        <Link href="/admin/products" className={styles.cancelButton}>
          返回商品管理
        </Link>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <ProductForm
        product={product}
        logs={logs}
        mode={shop?.productMode ?? "inventory"}
      />
    </div>
  );
}
