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
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 3 4.5 6v5.5c0 4.4 3.1 8.2 7.5 9.5 4.4-1.3 7.5-5.1 7.5-9.5V6L12 3Z" />
                <path d="m8.8 12 2.2 2.2 4.2-4.4" />
              </svg>
            </span>
            <div className={styles.brandText}>
              <h1 className={`${styles.brandName} ${styles.serif}`}>
                美業通mini平台管理
              </h1>
              <p className={styles.brandSub}>最高管理員・平台開通層</p>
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
