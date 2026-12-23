import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { loadCheckoutProducts } from "@/lib/products";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { pickOwnerStaffId } from "@/lib/commission";
import CheckoutForm, { type CheckoutInitialItem } from "../checkout-form";
import styles from "../checkout.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function QuickCheckoutPage() {
  await connection();
  await requireAdmin();

  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();

  if (!supabase || !shop) {
    return (
      <div className={styles.noticePage}>
        <section className={styles.noticeCard} role="alert">
          目前無法載入結帳資料，請確認 Supabase 環境變數與店家資料。
        </section>
        {/* 原生連結 */}
        <a href="/admin/reports/daily" className={styles.noticeLink}>
          返回每日對帳
        </a>
      </div>
    );
  }

  const { data, error } = await supabase
    .from("staff_members")
    .select("id, display_name, permissions, is_active")
    .eq("shop_id", shop.id)
    .eq("is_active", true)
    .order("created_at", { ascending: true });

  if (error) {
    return (
      <div className={styles.noticePage}>
        <section className={styles.noticeCard} role="alert">
          讀取美容師資料時發生錯誤，請稍後再試。
        </section>
        {/* 原生連結 */}
        <a href="/admin/reports/daily" className={styles.noticeLink}>
          返回每日對帳
        </a>
      </div>
    );
  }

  const staffRows = (data ?? []) as {
    id: string;
    display_name: string | null;
    permissions: unknown;
    is_active: boolean | null;
  }[];
  const staffOptions = staffRows.map((row) => ({
    id: row.id,
    name: row.display_name || "未命名人員",
  }));
  const ownerStaffId = pickOwnerStaffId(
    staffRows.map((row) => ({
      id: row.id,
      is_active: row.is_active,
      permissions: row.permissions,
    })),
  );

  const initialItems: CheckoutInitialItem[] = [
    {
      kind: "manual",
      name: "",
      unitPrice: "",
      quantity: 1,
      serviceId: null,
      productId: null,
    },
  ];

  const products = await loadCheckoutProducts(
    supabase,
    shop.id,
    shop.productMode,
  );

  return (
    <CheckoutForm
      mode="walkin"
      staffOptions={staffOptions}
      initialStaffId={ownerStaffId ?? staffOptions[0]?.id ?? ""}
      initialItems={initialItems}
      products={products}
      productMode={shop.productMode}
    />
  );
}
