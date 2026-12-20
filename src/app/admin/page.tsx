import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { logoutAction } from "./actions";
import styles from "./admin.module.css";

export const instant = false;

type StaffMember = {
  display_name: string;
  is_service_provider: boolean;
};

export default async function AdminPage() {
  await connection();
  await requireAdmin();

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let shopName = "";
  let categoryCount = 0;
  let serviceCount = 0;
  let staffMembers: StaffMember[] = [];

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
      loadError =
        "目前無法讀取店家資料，請確認資料庫已建立並執行種子資料。";
    } else {
      shopName = shop.name;

      const [categoriesResult, servicesResult, staffResult] = await Promise.all(
        [
          supabase
            .from("service_categories")
            .select("id", { count: "exact", head: true })
            .eq("shop_id", shop.id),
          supabase
            .from("services")
            .select("id", { count: "exact", head: true })
            .eq("shop_id", shop.id),
          supabase
            .from("staff_members")
            .select("display_name, is_service_provider")
            .eq("shop_id", shop.id)
            .order("created_at", { ascending: true }),
        ],
      );

      if (categoriesResult.error || servicesResult.error || staffResult.error) {
        loadError = "讀取後台資料時發生錯誤，請稍後再試。";
      } else {
        categoryCount = categoriesResult.count ?? 0;
        serviceCount = servicesResult.count ?? 0;
        staffMembers = (staffResult.data ?? []) as StaffMember[];
      }
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.brandEn}>NUNA STUDIO</p>
          <h1 className={styles.title}>後台首頁</h1>
        </div>
        <form action={logoutAction}>
          <button type="submit" className={styles.logoutButton}>
            登出
          </button>
        </form>
      </header>

      {loadError ? (
        <section className={styles.notice} role="alert">
          {loadError}
        </section>
      ) : (
        <>
          <section className={styles.shopCard}>
            <p className={styles.shopLabel}>目前店家</p>
            <p className={styles.shopName}>{shopName}</p>
          </section>

          <section className={styles.stats} aria-label="資料統計">
            <div className={styles.statCard}>
              <p className={styles.statLabel}>分類數量</p>
              <p className={styles.statValue}>{categoryCount}</p>
            </div>
            <div className={styles.statCard}>
              <p className={styles.statLabel}>服務項目數量</p>
              <p className={styles.statValue}>{serviceCount}</p>
            </div>
          </section>

          <section className={styles.staffCard}>
            <h2 className={styles.sectionTitle}>人員清單</h2>
            {staffMembers.length === 0 ? (
              <p className={styles.empty}>目前尚無人員資料。</p>
            ) : (
              <ul className={styles.staffList}>
                {staffMembers.map((member, index) => (
                  <li key={`${member.display_name}-${index}`} className={styles.staffItem}>
                    <span className={styles.staffName}>{member.display_name}</span>
                    <span
                      className={
                        member.is_service_provider
                          ? styles.badgeActive
                          : styles.badgeInactive
                      }
                    >
                      {member.is_service_provider ? "接客中" : "未接客"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
