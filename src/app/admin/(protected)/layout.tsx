import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  EMPTY_ADMIN_NAV_BADGE_COUNTS,
  loadAdminNavBadgeCounts,
} from "@/lib/admin-overview";
import { resolveShopLogoUrl } from "@/lib/shop-logo";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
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
  await requireAdmin();

  const shop = await getCurrentShopSettings();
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
          <form action={logoutAction}>
            <BusyButton type="submit" className={styles.logoutButton}>
              登出
            </BusyButton>
          </form>
        </div>
      </header>

      <div className={styles.shell}>
        <AdminNav
          depositPendingCount={badgeCounts.depositPending}
          waitlistWaitingCount={badgeCounts.waitlistWaiting}
          returnReminderCount={badgeCounts.returnReminder}
          pendingNotificationCount={badgeCounts.pendingNotifications}
        />
        <div className={styles.content}>{children}</div>
      </div>
    </main>
  );
}
