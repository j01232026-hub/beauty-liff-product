import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import BookingsEntry from "./bookings-entry";
import styles from "./my-bookings.module.css";

// 靜態預渲染外殼：個人登入身分與預約資料由前端進站後向即時 API 取得
export default async function MyBookingsPage() {
  const shop = await getCurrentShopSettings();

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>
        <BookingsEntry shopName={shop?.name ?? ""} />
      </div>
    </main>
  );
}
