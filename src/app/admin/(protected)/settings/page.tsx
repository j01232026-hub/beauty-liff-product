import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { loadLineConnectionPublic } from "@/lib/line-connection-server";
import { loadShopRichMenuState } from "@/lib/shop-rich-menu";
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
  const settings = await getAdminShopSettings();
  let richMenuInitial: {
    source: "builtin" | "custom";
    customImageUrl: string | null;
    lineConfigured: boolean;
  } | null = null;
  if (supabase && settings) {
    const [richMenuState, lineConnection] = await Promise.all([
      loadShopRichMenuState(supabase, settings.id, {
        primary: settings.themeColor,
        secondary: settings.accentColor,
        background: settings.backgroundColor,
        categoryColors: settings.categoryColors,
      }),
      loadLineConnectionPublic(supabase, settings.id),
    ]);
    richMenuInitial = {
      source: richMenuState.source,
      customImageUrl: richMenuState.customImageUrl,
      lineConfigured: lineConnection.configured,
    };
  }

  return (
    <div className={styles.content}>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>店鋪設定</h1>
          {settings?.name && (
            <p className={styles.pageSubtitle}>{settings.name}</p>
          )}
        </div>
        {/* 原生連結開新分頁查看客人端最新設定 */}
        <a href="/" target="_blank" rel="noreferrer" className={styles.visitLink}>
          查看客人端 ↗
        </a>
      </div>

      <nav className={styles.settingsTabs} aria-label="店家設定分類">
        <a href="/admin/setup" className={styles.settingsTab}>
          店鋪開通
        </a>
        <a
          href="/admin/settings"
          aria-current="page"
          className={styles.settingsTabActive}
        >
          店鋪設定
        </a>
      </nav>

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
          目前無法讀取店鋪設定，請確認資料庫連線與店家資料。
        </section>
      ) : (
        <SettingsForm
          key={notice ? `${noticeType}:${params.t ?? ""}` : "settings-form"}
          initial={settings}
          savedNotice={noticeType === "success" ? notice : null}
          richMenuInitial={richMenuInitial}
        />
      )}
    </div>
  );
}
