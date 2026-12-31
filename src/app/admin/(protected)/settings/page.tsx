import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { buildOaMessageUrl } from "@/lib/platform-onboarding";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { loadLineConnectionPublic } from "@/lib/line-connection-server";
import { loadShopRichMenuState } from "@/lib/shop-rich-menu";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import SettingsForm from "./settings-form";
import styles from "./settings.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type SettingsPageProps = {
  searchParams: Promise<{
    type?: string;
    notice?: string;
    t?: string;
    onboarding?: string;
    completed?: string;
  }>;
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
  const onboardingFlow = params.onboarding === "1";
  const completed = params.completed === "1";

  const supabase = getSupabaseAdmin();
  const settings = await getAdminShopSettings();
  const lineChatUrl = settings?.lineOaId
    ? buildOaMessageUrl(settings.lineOaId, "")
    : "";
  if (completed && onboardingFlow && settings) {
    console.info(
      "[admin/settings] onboarding completion",
      JSON.stringify({
        event: "onboarding_completion_page",
        shopId: settings.id,
        lineOaId: settings.lineOaId || null,
        hasLineChatUrl: Boolean(lineChatUrl),
        result: "ok",
      }),
    );
  }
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
      ) : completed && onboardingFlow ? (
        <section
          className={styles.completionCard}
          data-settings-complete="1"
          data-shop-id={settings.id}
        >
          <p className={`${styles.completionBrand} ${styles.serif}`}>
            NUNA SETTINGS
          </p>
          <h2 className={`${styles.completionTitle} ${styles.serif}`}>
            店鋪設定完成
          </h2>
          <p className={styles.completionShopName}>{settings.name}</p>
          <p className={styles.completionText}>
            基本資料與店鋪設定皆已儲存，客人端與 LINE 圖文選單已可使用。可按下方按鈕回到官方帳號聊天室，或留在後台繼續操作。
          </p>
          <div className={styles.completionActions}>
            {lineChatUrl ? (
              <a
                href={lineChatUrl}
                target="_blank"
                rel="noreferrer"
                className={styles.returnLineButton}
                data-return-line={settings.id}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                </svg>
                回到官帳
              </a>
            ) : (
              <span className={styles.completionMissing}>
                尚未設定本店官方帳號連結
              </span>
            )}
            <a href="/admin" className={styles.stayAdminLink}>
              留在後台
            </a>
          </div>
        </section>
      ) : (
        <SettingsForm
          key={notice ? `${noticeType}:${params.t ?? ""}` : "settings-form"}
          initial={settings}
          savedNotice={noticeType === "success" ? notice : null}
          onboardingFlow={onboardingFlow}
          richMenuInitial={richMenuInitial}
        />
      )}
    </div>
  );
}
