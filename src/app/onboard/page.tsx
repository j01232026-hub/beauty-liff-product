import type { Metadata } from "next";
import { connection } from "next/server";
import { cookies } from "next/headers";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getShopLineLoginConfigById } from "@/lib/shop-line-config";
import {
  ONBOARD_SESSION_COOKIE,
  getOnboardSessionSecret,
  verifyOnboardSessionToken,
} from "@/lib/onboard-session";
import {
  buildOaAddFriendUrl,
  checkOnboardFriendStatus,
  type OnboardFriendStatus,
} from "@/lib/platform-onboarding";
import OnboardFlow from "./onboard-flow";
import styles from "./onboard.module.css";

export const instant = false;

// 開通連結含一次性金鑰：禁止搜尋引擎索引，也不透過 Referer 外洩給第三方
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type OnboardShop = {
  id: string;
  name: string;
  line_oa_id: string | null;
  line_oa_url: string | null;
  owner_email: string | null;
  owner_line_user_id: string | null;
  setup_completed: boolean | null;
  onboarding_status: string | null;
  line_channel_secret_enc?: string | null;
};

export default async function OnboardPage({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string; key?: string }>;
}) {
  await connection();
  const params = await searchParams;
  const shopId = typeof params.shop === "string" ? params.shop.trim() : "";
  const rawKey = typeof params.key === "string" ? params.key.trim() : "";
  // 連結只帶 shop 與一次性金鑰（不含 token）；格式不合就忽略，使用者仍可手動輸入
  const initialKey = /^[A-Za-z0-9-]{4,40}$/.test(rawKey)
    ? rawKey.toUpperCase()
    : "";

  const supabase = getSupabaseAdmin();
  if (!shopId || !supabase) {
    return (
      <main className={styles.page}>
        <div className={styles.card}>
          <div className={styles.header}>
            <p className={`${styles.brandEn} ${styles.serif}`}>NUNA ONBOARDING</p>
            <h1 className={`${styles.title} ${styles.serif}`}>後台開通</h1>
            <p className={styles.subtitle}>
              請使用平台寄到 Email 的專屬登入連結開啟本頁，連結會帶有店家資訊。
            </p>
          </div>
        </div>
      </main>
    );
  }

  const extended = await supabase
    .from("shops")
    .select(
      "id, name, line_oa_id, line_oa_url, owner_email, owner_line_user_id, setup_completed, onboarding_status, line_channel_secret_enc",
    )
    .eq("id", shopId)
    .maybeSingle();

  // 尚未套用平台開通 migration 時仍可讀舊欄位，維持開通頁基本顯示
  let shopData: OnboardShop | null = extended.data
    ? (extended.data as OnboardShop)
    : null;
  let shopError = extended.error;
  if (shopError) {
    const legacy = await supabase
      .from("shops")
      .select("id, name, line_oa_id, line_oa_url, contact_email")
      .eq("id", shopId)
      .maybeSingle();
    if (!legacy.error && legacy.data) {
      const row = legacy.data as {
        id: string;
        name: string;
        line_oa_id: string | null;
        line_oa_url: string | null;
        contact_email: string | null;
      };
      shopData = {
        ...row,
        owner_email: row.contact_email,
        owner_line_user_id: null,
        setup_completed: true,
        onboarding_status: null,
        line_channel_secret_enc: null,
      };
      shopError = null;
    }
  }

  if (shopError || !shopData) {
    return (
      <main className={styles.page}>
        <div className={styles.card}>
          <div className={styles.header}>
            <p className={`${styles.brandEn} ${styles.serif}`}>NUNA ONBOARDING</p>
            <h1 className={`${styles.title} ${styles.serif}`}>找不到開通店家</h1>
            <p className={styles.subtitle}>
              連結可能已失效，請確認 Email 中的登入連結或聯絡平台管理員。
            </p>
          </div>
        </div>
      </main>
    );
  }
  const shop = shopData as OnboardShop;

  const onboardSecret = getOnboardSessionSecret();
  const cookieStore = await cookies();
  const rawOnboardUser = onboardSecret
    ? verifyOnboardSessionToken(
        cookieStore.get(ONBOARD_SESSION_COOKIE)?.value,
        onboardSecret,
      )
    : null;
  // 開通 session 必須綁定目前 shop；他店的登入狀態不可沿用到本店。
  const onboardUser =
    rawOnboardUser && rawOnboardUser.shopId === shop.id ? rawOnboardUser : null;
  if (rawOnboardUser && rawOnboardUser.shopId !== shop.id) {
    console.warn(
      "[onboard] session shop mismatch",
      JSON.stringify({
        sessionShopId: rawOnboardUser.shopId,
        currentShopId: shop.id,
        lineUserId: rawOnboardUser.lineUserId,
        result: "ignored",
      }),
    );
  }

  let friendStatus: OnboardFriendStatus | null = null;
  if (onboardUser) {
    friendStatus = await checkOnboardFriendStatus(supabase, shop, onboardUser);
  }
  // 不把加密後的 access token 序列化到 client；僅傳顯示所需欄位
  const onboardUserPublic = onboardUser
    ? {
        lineUserId: onboardUser.lineUserId,
        displayName: onboardUser.displayName,
        pictureUrl: onboardUser.pictureUrl,
      }
    : null;

  const lineConfig = await getShopLineLoginConfigById(shop.id);
  const oaAddFriendUrl = shop.line_oa_url?.trim()
    ? shop.line_oa_url.trim()
    : buildOaAddFriendUrl(shop.line_oa_id ?? "");
  const setupCompleted = shop.setup_completed !== false;
  const isOwner = Boolean(
    onboardUser &&
      shop.owner_line_user_id &&
      shop.owner_line_user_id === onboardUser.lineUserId,
  );

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div className={styles.header}>
          <p className={`${styles.brandEn} ${styles.serif}`}>NUNA ONBOARDING</p>
          <h1 className={`${styles.title} ${styles.serif}`}>店家後台開通</h1>
          <p className={styles.shopName}>{shop.name}</p>
        </div>
        <OnboardFlow
          shopId={shop.id}
          shopName={shop.name}
          oaAddFriendUrl={oaAddFriendUrl}
          ownerEmail={shop.owner_email ?? ""}
          liffId={lineConfig.liffId}
          liffSdkUrl={lineConfig.liffSdkUrl}
          lineLoginEnabled={lineConfig.enabled}
          onboardUser={onboardUserPublic}
          friendStatus={friendStatus}
          setupCompleted={setupCompleted}
          isOwner={isOwner}
          initialKey={initialKey}
        />
      </div>
    </main>
  );
}
