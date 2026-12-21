import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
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

  const shop = await getCurrentShopSettings();
  let waitlistOfferedCount = 0;
  if (shop) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      try {
        const { count } = await supabase
          .from("waitlist_entries")
          .select("id", { count: "exact", head: true })
          .eq("shop_id", shop.id)
          .eq("status", "offered");
        waitlistOfferedCount = count ?? 0;
      } catch {
        waitlistOfferedCount = 0;
      }
    }
  }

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

      <AdminNav waitlistOfferedCount={waitlistOfferedCount} />

      {children}
    </main>
  );
}
