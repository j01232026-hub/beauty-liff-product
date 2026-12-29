import { connection } from "next/server";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin-auth";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import SetupForm from "./setup-form";
import styles from "./setup.module.css";

export const instant = false;

export default async function AdminSetupPage() {
  await connection();
  const access = await requireAdmin();
  if (access.mode !== "owner") {
    redirect("/admin");
  }

  const shop = await getAdminShopSettings();
  if (!shop) {
    return (
      <main className={styles.page}>
        <section className={styles.card}>
          <p className={`${styles.brandEn} ${styles.serif}`}>NUNA SETUP</p>
          <h1 className={`${styles.title} ${styles.serif}`}>找不到店家資料</h1>
          <p className={styles.lead}>
            請由 Email 開通連結重新登入，或聯絡平台管理員協助。
          </p>
        </section>
      </main>
    );
  }
  if (shop.setupCompleted) {
    redirect("/admin");
  }

  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <div className={styles.header}>
          <p className={`${styles.brandEn} ${styles.serif}`}>NUNA SETUP</p>
          <h1 className={`${styles.title} ${styles.serif}`}>歡迎開通後台</h1>
          <p className={styles.lead}>
            金鑰驗證成功！請先填寫店家基本資料，完成後就會進入完整後台首頁。
          </p>
          <p className={styles.note}>
            LINE 官方帳號與憑證已由平台加密設定，這裡不需再填寫。
          </p>
        </div>
        <SetupForm
          initial={{
            name: shop.name,
            nameEn: shop.nameEn,
            phone: shop.phone,
            address: shop.address,
            openTime: shop.openTime || "10:00",
            closeTime: shop.closeTime || "20:00",
            closedWeekdays: shop.closedWeekdays,
            contactEmail: shop.contactEmail,
            themeColor: shop.themeColor,
            accentColor: shop.accentColor,
            backgroundColor: shop.backgroundColor,
          }}
        />
      </section>
    </main>
  );
}
