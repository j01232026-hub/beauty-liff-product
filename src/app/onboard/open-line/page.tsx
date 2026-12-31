import type { Metadata } from "next";
import { connection } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getShopLineLoginConfigById } from "@/lib/shop-line-config";
import { buildShopLiffAppUrl } from "@/lib/liff-path";
import { normalizeShopIdParam } from "@/lib/shop-context-cookie";
import styles from "../onboard.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

function MessageCard({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div className={styles.header}>
          <p className={`${styles.brandEn} ${styles.serif}`}>NUNA ONBOARDING</p>
          <h1 className={`${styles.title} ${styles.serif}`}>{title}</h1>
          <p className={styles.subtitle}>{message}</p>
        </div>
      </div>
    </main>
  );
}

export default async function OnboardOpenLinePage({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  await connection();
  const params = await searchParams;
  const shopId = normalizeShopIdParam(
    typeof params.shop === "string" ? params.shop : "",
  );
  if (!shopId) {
    return (
      <MessageCard
        title="找不到店家資訊"
        message="請由 Email 中的開通連結重新開啟本頁。"
      />
    );
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return (
      <MessageCard
        title="暫時無法開啟後台"
        message="系統尚未設定資料庫，請聯絡平台管理員。"
      />
    );
  }
  const { data, error } = await supabase
    .from("shops")
    .select("id, name")
    .eq("id", shopId)
    .maybeSingle();
  if (error || !data) {
    return (
      <MessageCard
        title="找不到開通店家"
        message="請聯絡平台重新發送開通連結。"
      />
    );
  }
  const shop = data as { id: string; name: string | null };

  const lineConfig = await getShopLineLoginConfigById(shop.id);
  const liffAdminUrl =
    lineConfig.enabled && lineConfig.liffId
      ? buildShopLiffAppUrl(
          lineConfig.liffId,
          `/liff/owner?shop=${encodeURIComponent(shop.id)}`,
        )
      : "";
  if (!liffAdminUrl) {
    return (
      <MessageCard
        title="LINE 後台尚未設定"
        message="此店家的 LINE LIFF 尚未設定完成，請聯絡平台管理員。"
      />
    );
  }

  console.info(
    "[onboard/open-line] page_load",
    JSON.stringify({
      event: "open_line_page_load",
      shopId: shop.id,
      liffId: lineConfig.liffId,
      result: "ok",
    }),
  );

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div className={styles.header}>
          <p className={`${styles.brandEn} ${styles.serif}`}>NUNA ONBOARDING</p>
          <h1 className={`${styles.title} ${styles.serif}`}>
            開通完成，請在 LINE 開啟後台
          </h1>
          <p className={styles.shopName}>{shop.name}</p>
        </div>
        <div className={styles.body}>
          <p className={styles.friendLead}>
            店鋪資料與後台功能需在 LINE 內操作，請按下方按鈕開啟 LINE 後台。
          </p>
          <div className={styles.actions}>
            <a
              href={liffAdminUrl}
              className={`${styles.primaryButton} ${styles.friendButton}`}
            >
              在 LINE 開啟後台
            </a>
          </div>
          <p className={styles.friendAutoHint}>
            按下按鈕後會開啟 LINE，並以店主 LINE 身分進入本店後台。
          </p>
        </div>
      </div>
    </main>
  );
}
