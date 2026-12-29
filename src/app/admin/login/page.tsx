import { connection } from "next/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  ADMIN_CONTEXT_COOKIE,
  LEGACY_ADMIN_CONTEXT_COOKIE,
  verifyAdminContextToken,
} from "@/lib/admin-context";
import {
  CUSTOMER_SHOP_COOKIE,
  normalizeShopIdParam,
} from "@/lib/shop-context-cookie";
import {
  getShopSettingsById,
} from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import LoginForm from "./login-form";
import styles from "./login.module.css";

export const instant = false;

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string | string[] }>;
}) {
  await connection();
  if (await isAdminAuthenticated()) {
    redirect("/admin");
  }

  const supabase = getSupabaseAdmin();
  const { data } = supabase
    ? await supabase
        .from("shops")
        .select("id, name")
        .eq("is_active", true)
        .order("created_at", { ascending: true })
    : { data: null };
  const shops = ((data ?? []) as { id: string; name: string }[]).map((row) => ({
    id: row.id,
    name: row.name?.trim() || "未命名店家",
  }));

  const query = await searchParams;
  const queryShop = normalizeShopIdParam(
    typeof query.shop === "string" ? query.shop : null,
  );
  const cookieStore = await cookies();
  const secret = process.env.ADMIN_SESSION_SECRET;
  const context = secret
    ? verifyAdminContextToken(
        cookieStore.get(ADMIN_CONTEXT_COOKIE)?.value ??
          cookieStore.get(LEGACY_ADMIN_CONTEXT_COOKIE)?.value,
        secret,
      )
    : null;
  const customerShopId = normalizeShopIdParam(
    cookieStore.get(CUSTOMER_SHOP_COOKIE)?.value,
  );
  const preferredShopId =
    queryShop ??
    context?.shopId ??
    customerShopId ??
    (shops.length === 1 ? shops[0].id : "");
  const defaultShopId = shops.some((shop) => shop.id === preferredShopId)
    ? preferredShopId
    : "";
  const shop = defaultShopId
    ? await getShopSettingsById(defaultShopId)
    : null;

  return (
    <main className={styles.page}>
      <section className={styles.card}>
        {shop?.nameEn && <p className={styles.brandEn}>{shop.nameEn}</p>}
        <h1 className={styles.title}>管理端登入</h1>
        <p className={styles.subtitle}>請輸入管理密碼以進入後台</p>
        <LoginForm shops={shops} defaultShopId={defaultShopId} />
      </section>
    </main>
  );
}
