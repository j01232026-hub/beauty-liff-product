import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import StaffList, { type StaffListItem } from "./staff-list";
import styles from "./staff.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type StaffPageProps = {
  searchParams: Promise<{ notice?: string; type?: string; t?: string }>;
};

export default async function AdminStaffPage({ searchParams }: StaffPageProps) {
  await connection();
  await requireAdmin();

  const params = await searchParams;
  const notice =
    typeof params.notice === "string" && params.notice ? params.notice : null;
  const noticeType = params.type === "success" ? "success" : "error";

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let shopName = "";
  let staff: StaffListItem[] = [];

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
      const [staffResult, linksResult] = await Promise.all([
        supabase
          .from("staff_members")
          .select("id, display_name, is_service_provider, is_active")
          .eq("shop_id", shop.id)
          .order("created_at", { ascending: true }),
        supabase
          .from("staff_services")
          .select("staff_id")
          .eq("shop_id", shop.id),
      ]);

      if (staffResult.error || linksResult.error) {
        loadError =
          "讀取人員資料時發生錯誤，請確認已執行人員班表相關 migration。";
      } else {
        const counts = new Map<string, number>();
        for (const row of (linksResult.data ?? []) as { staff_id: string }[]) {
          counts.set(row.staff_id, (counts.get(row.staff_id) ?? 0) + 1);
        }
        staff = (
          (staffResult.data ?? []) as {
            id: string;
            display_name: string;
            is_service_provider: boolean;
            is_active: boolean;
          }[]
        ).map((row) => ({
          id: row.id,
          name: row.display_name,
          isServiceProvider: row.is_service_provider,
          isActive: row.is_active,
          serviceCount: counts.get(row.id) ?? 0,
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
        <section className={styles.errorBox} role="alert">
          {loadError}
        </section>
      ) : (
        <StaffList staff={staff} shopName={shopName} />
      )}
    </div>
  );
}
