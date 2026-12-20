import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { loadShopSettings } from "@/lib/shop-settings";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { logoutAction } from "../actions";
import AdminNav from "./admin-nav";
import styles from "./admin.module.css";

export const instant = false;

export default async function AdminProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await connection();
  await requireAdmin();

  const supabase = getSupabaseAdmin();
  const shop = supabase ? await loadShopSettings(supabase) : null;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          {shop?.nameEn && <p className={styles.brandEn}>{shop.nameEn}</p>}
          <p className={styles.title}>管理後台</p>
        </div>
        <form action={logoutAction}>
          <button type="submit" className={styles.logoutButton}>
            登出
          </button>
        </form>
      </header>

      <AdminNav />

      {children}
    </main>
  );
}
