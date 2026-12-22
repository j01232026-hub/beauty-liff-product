import { connection } from "next/server";
import { LineLoginButton } from "@/components/line-auth-provider";
import { getCurrentCustomer } from "@/lib/customer-session";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import MyBookingsClient from "./my-bookings-client";
import styles from "./my-bookings.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function MyBookingsPage() {
  await connection();
  const [shop, customer] = await Promise.all([
    getCurrentShopSettings(),
    getCurrentCustomer(),
  ]);

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>
        <header className={styles.header}>
          <div className={styles.headerTop}>
            <div>
              {shop?.name && <p className={styles.eyebrow}>{shop.name}</p>}
              <h1 className={`${styles.title} ${styles.serif}`}>我的預約</h1>
            </div>
            {customer ? (
              <span className={styles.headerLoggedBadge}>已登入</span>
            ) : (
              <LineLoginButton className={styles.headerLoginButton}>
                LINE 登入
              </LineLoginButton>
            )}
          </div>
          <p className={styles.subtitle}>
            {customer
              ? `已使用 LINE 登入，自動顯示 ${customer.name || "本人"} 的預約與候補。`
              : "輸入手機查詢預約，可查看未來預約與過去紀錄，並可取消或改期；也可使用 LINE 登入自動帶出本人資料。"}
          </p>
        </header>
        <MyBookingsClient
          customer={
            customer
              ? {
                  name: customer.name || customer.lineDisplayName || "會員",
                  phone: customer.phone,
                  avatarUrl: customer.linePictureUrl,
                }
              : null
          }
        />
      </div>
    </main>
  );
}
