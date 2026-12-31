import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { buildOaMessageUrl } from "@/lib/platform-onboarding";
import { getShopLineLoginConfigById } from "@/lib/shop-line-config";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import SetupForm from "./setup-form";
import styles from "./setup.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type SetupPageProps = {
  searchParams: Promise<{ type?: string; notice?: string }>;
};

export default async function AdminSetupPage({ searchParams }: SetupPageProps) {
  await connection();
  await requireAdmin();

  const params = await searchParams;
  const notice =
    typeof params.notice === "string" && params.notice ? params.notice : null;
  const noticeType = params.type === "success" ? "success" : "error";

  let shop = null;
  try {
    shop = await getAdminShopSettings();
  } catch {
    shop = null;
  }
  if (!shop) {
    return (
      <div className={styles.wrap}>
        <p className={styles.noticeError} role="alert">
          目前無法讀取店家資料，請確認資料庫連線與店家資料。
        </p>
      </div>
    );
  }
  const onboarding = !shop.setupCompleted;
  const lineConfig = await getShopLineLoginConfigById(shop.id);
  const lineChatUrl = shop.lineOaId
    ? buildOaMessageUrl(shop.lineOaId, "")
    : "";
  const closedWeekdays = Array.isArray(shop.closedWeekdays)
    ? shop.closedWeekdays
    : [];
  const openTime = /^\d{2}:\d{2}$/.test(shop.openTime) ? shop.openTime : "10:00";
  const closeTime = /^\d{2}:\d{2}$/.test(shop.closeTime)
    ? shop.closeTime
    : "20:00";

  return (
    <div className={styles.wrap} data-setup-page="m67">
      <div className={styles.pageHeader}>
        <div>
          <h1 className={`${styles.pageTitle} ${styles.serif}`}>店鋪開通</h1>
          <p className={styles.pageSubtitle}>{shop.name}</p>
        </div>
        <a href="/" target="_blank" rel="noreferrer" className={styles.visitLink}>
          查看客人端 ↗
        </a>
      </div>

      <nav className={styles.tabs} aria-label="店家設定分類">

        <a href="/admin/setup" aria-current="page" className={styles.tabActive}>
          店鋪開通
        </a>
        <a href="/admin/settings" className={styles.tab}>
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

      <section className={styles.card}>
        <div className={styles.header}>
          <p className={`${styles.brandEn} ${styles.serif}`}>SHOP ONBOARDING</p>
          <h2 className={`${styles.title} ${styles.serif}`}>
            {onboarding ? "歡迎開通後台" : "開通基本資料"}
          </h2>
          <p className={styles.lead}>
            {onboarding
              ? "金鑰驗證成功！請先填寫店名、電話、地址與營業時間等基本資料，完成後即可開始使用店家後台與 LINE 圖文選單。"
              : "修改店名、電話、地址、營業時間等開通基本資料；外觀、訂金、通知與付款設定請到「店鋪設定」。"}
          </p>
          <p className={styles.note}>
            LINE 連線與官方帳號憑證統一由平台管理，這裡不需填寫。
          </p>
        </div>
        <SetupForm
          onboarding={onboarding}
          shopId={shop.id}
          liffSdkUrl={lineConfig.liffSdkUrl}
          lineChatUrl={lineChatUrl}
          initial={{
            name: shop.name,
            nameEn: shop.nameEn,
            phone: shop.phone,
            address: shop.address,
            openTime,
            closeTime,
            closedWeekdays,
            contactEmail: shop.contactEmail,
          }}
        />
      </section>
    </div>
  );
}
