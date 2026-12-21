import { connection } from "next/server";
import { loadShopSettings } from "@/lib/shop-settings";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import MyBookingsClient from "./my-bookings-client";
import styles from "./my-bookings.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function MyBookingsPage() {
  await connection();
  const supabase = getSupabaseAdmin();
  const shop = supabase ? await loadShopSettings(supabase) : null;

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>
        <header className={styles.header}>
          {shop?.name && <p className={styles.eyebrow}>{shop.name}</p>}
          <h1 className={`${styles.title} ${styles.serif}`}>我的預約</h1>
          <p className={styles.subtitle}>
            輸入手機查詢預約，可查看未來預約與過去紀錄，並可取消或改期。
          </p>
        </header>
        <MyBookingsClient />
      </div>
    </main>
  );
}
