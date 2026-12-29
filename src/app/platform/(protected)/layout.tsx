import { connection } from "next/server";
import { requirePlatform } from "@/lib/platform-auth";
import { platformLogoutAction } from "../actions";
import styles from "../platform.module.css";

export const instant = false;

export default async function PlatformProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await connection();
  await requirePlatform();
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div className={styles.brand}>
            <span className={styles.brandBadge} aria-hidden="true">
              平
            </span>
            <div className={styles.brandText}>
              <p className={`${styles.brandName} ${styles.serif}`}>
                帑娜美學平台
              </p>
              <p className={styles.brandSub}>最高管理員 · 平台開通層</p>
            </div>
          </div>
          <form action={platformLogoutAction}>
            <button type="submit" className={styles.logoutButton}>
              登出平台
            </button>
          </form>
        </div>
      </header>
      {children}
    </main>
  );
}
