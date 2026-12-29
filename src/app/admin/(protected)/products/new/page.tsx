import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import ProductForm from "../product-form";
import styles from "../products.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function AdminNewProductPage() {
  await connection();
  await requireAdmin();
  const shop = await getAdminShopSettings();
  return (
    <div className={styles.page}>
      <ProductForm product={null} mode={shop?.productMode ?? "inventory"} />
    </div>
  );
}
