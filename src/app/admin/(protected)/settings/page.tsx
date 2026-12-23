import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { loadLineConnectionPublic } from "@/lib/line-connection-server";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import SettingsForm from "./settings-form";
import styles from "./settings.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type SettingsPageProps = {
  searchParams: Promise<{ type?: string; notice?: string; t?: string }>;
};

export default async function AdminSettingsPage({
  searchParams,
}: SettingsPageProps) {
  await connection();
  await requireAdmin();

  const params = await searchParams;
  const notice =
    typeof params.notice === "string" && params.notice ? params.notice : null;
  const noticeType = params.type === "success" ? "success" : "error";

  const supabase = getSupabaseAdmin();
  const settings = await getCurrentShopSettings();
  const loadedLineConnection =
    supabase && settings
      ? await loadLineConnectionPublic(supabase, settings.id)
      : {
          oaId: "",
          tokenMask: "",
          configured: false,
          migrationMissing: false,
        };
  const lineConnection = {
    ...loadedLineConnection,
    oaId: loadedLineConnection.oaId || settings?.lineOaId || "",
  };

  return (
    <div className={styles.content}>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>店家設定</h1>
          {settings?.name && (
            <p className={styles.pageSubtitle}>{settings.name}</p>
          )}
        </div>
        {/* 原生連結開新分頁查看客人端最新設定 */}
        <a href="/" target="_blank" rel="noreferrer" className={styles.visitLink}>
          查看客人端 ↗
        </a>
      </div>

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

      {!supabase || !settings ? (
        <section className={styles.noticeError} role="alert">
          目前無法讀取店家設定，請確認資料庫連線與店家資料。
        </section>
      ) : (
        <SettingsForm
          key={notice ? `${noticeType}:${params.t ?? ""}` : "settings-form"}
          initial={settings}
          lineConnection={lineConnection}
          savedNotice={noticeType === "success" ? notice : null}
        />
      )}
    </div>
  );
}
