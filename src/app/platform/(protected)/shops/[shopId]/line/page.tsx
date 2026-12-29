import { connection } from "next/server";
import { requirePlatform } from "@/lib/platform-auth";
import { loadLineConnectionPublic } from "@/lib/line-connection-server";
import { buildShopWebhookUrl } from "@/lib/line-webhook";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import PlatformLineForm from "./line-form";
import styles from "@/app/platform/platform.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type PageProps = {
  params: Promise<{ shopId: string }>;
  searchParams: Promise<{ type?: string; notice?: string }>;
};

export default async function PlatformShopLinePage({
  params,
  searchParams,
}: PageProps) {
  await connection();
  await requirePlatform();

  const { shopId } = await params;
  const sp = await searchParams;
  const notice =
    typeof sp.notice === "string" && sp.notice ? sp.notice : null;
  const noticeType = sp.type === "error" ? "error" : "success";

  const supabase = getSupabaseAdmin();
  let shop: { id: string; name: string } | null = null;
  let lineConnection = {
    oaId: "",
    tokenMask: "",
    configured: false,
    migrationMissing: false,
  };

  if (supabase && shopId) {
    const { data, error } = await supabase
      .from("shops")
      .select("id, name")
      .eq("id", shopId)
      .maybeSingle();
    if (!error && data) {
      shop = { id: String(data.id), name: String(data.name) };
      lineConnection = await loadLineConnectionPublic(supabase, shopId);
    }
  }

  if (!shop) {
    return (
      <div className={styles.lineWrap}>
        <a href="/platform" className={styles.lineBackLink}>
          ← 返回平台
        </a>
        <section className={styles.formCard}>
          <p className={styles.formError} role="alert">
            找不到要設定的店家，請返回平台列表重新選擇。
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.lineWrap}>
      <a href="/platform" className={styles.lineBackLink}>
        ← 返回平台
      </a>
      <div className={styles.lineHeader}>
        <div>
          <h1 className={`${styles.shopName} ${styles.serif}`}>LINE 連線</h1>
          <p className={styles.shopMeta}>{shop.name}</p>
        </div>
      </div>
      {notice && (
        <p
          className={noticeType === "error" ? styles.formError : styles.notice}
          role={noticeType === "error" ? "alert" : "status"}
        >
          {notice}
        </p>
      )}
      <PlatformLineForm
        shopId={shop.id}
        shopName={shop.name}
        webhookUrl={buildShopWebhookUrl(shop.id)}
        initial={lineConnection}
      />
    </div>
  );
}
