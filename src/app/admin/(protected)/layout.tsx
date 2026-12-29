import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  EMPTY_ADMIN_NAV_BADGE_COUNTS,
  loadAdminNavBadgeCounts,
} from "@/lib/admin-overview";
import { resolveShopLogoUrl } from "@/lib/shop-logo";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import BusyButton from "@/components/busy-button";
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
  const access = await requireAdmin();
  const isPlatformView = access.mode === "platform";
  const readOnly = isPlatformView && !access.editable;

  const shop = await getAdminShopSettings();
  const badgeCounts = shop
    ? await loadAdminNavBadgeCounts(shop.id)
    : EMPTY_ADMIN_NAV_BADGE_COUNTS;
  const brandName = shop?.name?.trim() || "店家";
  const firstChar = Array.from(brandName)[0] ?? "店";
  const logoUrl = shop
    ? resolveShopLogoUrl({
        source: shop.logoSource,
        customUrl: shop.logoUrl,
        builtinCode: shop.logoBuiltin,
      })
    : "";

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div className={styles.brand}>
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={logoUrl}
                alt=""
                width={40}
                height={40}
                decoding="async"
                className={styles.brandLogo}
              />
            ) : (
              <span className={styles.brandBadge} aria-hidden="true">
                {firstChar}
              </span>
            )}
            <div className={styles.brandText}>
              <p className={`${styles.brandName} ${styles.serif}`}>
                {brandName}
              </p>
              <p className={styles.brandSub}>管理後台</p>
            </div>
          </div>
          {isPlatformView ? (
            <form action="/api/platform/admin-view/exit" method="post">
              <button type="submit" className={styles.logoutButton}>
                返回平台
              </button>
            </form>
          ) : (
            <form action={logoutAction}>
              <BusyButton type="submit" className={styles.logoutButton}>
                登出
              </BusyButton>
            </form>
          )}
        </div>
      </header>

      {isPlatformView && (
        <div
          className={`${styles.platformBanner} ${
            access.editable ? styles.platformBannerEditable : ""
          }`}
          role="status"
        >
          <div className={styles.platformBannerText}>
            <strong>平台最高管理員檢視</strong>
            <span>
              {readOnly
                ? "目前為唯讀模式，需啟用編輯才能修改此店家資料。"
                : "已為此店家啟用編輯，離開或返回平台後自動失效。"}
            </span>
          </div>
          <div className={styles.platformBannerActions}>
            {readOnly ? (
              <form action="/api/platform/admin-view/edit" method="post">
                <button type="submit" className={styles.platformEnableButton}>
                  啟用編輯
                </button>
              </form>
            ) : (
              <form action="/api/platform/admin-view/readonly" method="post">
                <button type="submit" className={styles.platformSecondaryButton}>
                  切回唯讀
                </button>
              </form>
            )}
            <form action="/api/platform/admin-view/exit" method="post">
              <button type="submit" className={styles.platformSecondaryButton}>
                返回平台
              </button>
            </form>
          </div>
        </div>
      )}

      <div className={styles.shell}>
        <AdminNav
          depositPendingCount={badgeCounts.depositPending}
          waitlistWaitingCount={badgeCounts.waitlistWaiting}
          returnReminderCount={badgeCounts.returnReminder}
          pendingNotificationCount={badgeCounts.pendingNotifications}
        />
        <div className={styles.content}>
          {readOnly ? (
            <fieldset disabled className={styles.readOnlyFieldset}>
              {children}
            </fieldset>
          ) : (
            children
          )}
        </div>
      </div>
    </main>
  );
}
