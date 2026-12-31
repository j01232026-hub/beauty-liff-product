import type { Metadata } from "next";
import { connection } from "next/server";
import { cookies, headers } from "next/headers";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getShopLineLoginConfigById } from "@/lib/shop-line-config";
import { buildShopLiffAppUrl } from "@/lib/liff-path";
import {
  ONBOARD_SESSION_COOKIE,
  getOnboardSessionSecret,
  verifyOnboardSessionToken,
} from "@/lib/onboard-session";
import {
  buildOaAddFriendUrl,
  buildOaMessageUrl,
  checkOnboardFriendStatus,
  type OnboardFriendStatus,
} from "@/lib/platform-onboarding";
import {
  failureMessage,
  validateOnboardLink,
  type OnboardLinkFailureCode,
} from "@/lib/onboard-link";
import OnboardFlow from "./onboard-flow";
import styles from "./onboard.module.css";

export const instant = false;

// 開通連結含簽章 token：禁止搜尋引擎索引，也不透過 Referer 外洩給第三方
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

function InvalidLinkCard({ code }: { code: OnboardLinkFailureCode }) {
  const title =
    code === "expired"
      ? "開通連結已過期"
      : code === "used"
        ? "開通連結已使用"
        : code === "revoked"
          ? "開通連結已失效"
          : code === "not_found"
            ? "找不到開通店家"
            : code === "system_error"
              ? "暫時無法驗證開通連結"
              : "開通連結無效";
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div className={styles.header}>
          <p className={`${styles.brandEn} ${styles.serif}`}>NUNA ONBOARDING</p>
          <h1 className={`${styles.title} ${styles.serif}`}>{title}</h1>
          <p className={styles.subtitle}>{failureMessage(code)}</p>
          <p className={styles.invalidNotice}>
            此連結已無法開通任何後台，請聯絡平台重新發送開通連結。
          </p>
        </div>
      </div>
    </main>
  );
}

export default async function OnboardPage({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string; token?: string; key?: string }>;
}) {
  await connection();
  const params = await searchParams;
  const shopParam = typeof params.shop === "string" ? params.shop.trim() : "";
  const rawToken = typeof params.token === "string" ? params.token.trim() : "";
  const legacyKeyParam =
    typeof params.key === "string" && params.key.trim() ? "legacy_key" : null;

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return <InvalidLinkCard code="system_error" />;
  }

  const validatedLink = await validateOnboardLink(supabase, rawToken, {
    shopParam,
  });
  console.info(
    "[onboard/link]",
    JSON.stringify({
      event: "validate",
      shopId: validatedLink.shopId ?? null,
      linkKind: validatedLink.ok ? validatedLink.kind : validatedLink.kind ?? null,
      shopParam: shopParam || null,
      legacyKeyParam,
      result: validatedLink.ok ? "ok" : validatedLink.code,
    }),
  );
  if (!validatedLink.ok) {
    return <InvalidLinkCard code={validatedLink.code} />;
  }
  const shopId = validatedLink.shopId;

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
    console.warn(
      "[onboard/link]",
      JSON.stringify({
        event: "validate",
        shopId,
        linkKind: validatedLink.kind,
        result: "shop_not_found",
      }),
    );
    return <InvalidLinkCard code="not_found" />;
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
  const liffAdminUrl =
    lineConfig.enabled && lineConfig.liffId
      ? buildShopLiffAppUrl(
          lineConfig.liffId,
          `/liff/owner?shop=${encodeURIComponent(shop.id)}`,
        )
      : "";
  const oaAddFriendUrl = shop.line_oa_url?.trim()
    ? shop.line_oa_url.trim()
    : buildOaAddFriendUrl(shop.line_oa_id ?? "");
  const verificationCode =
    friendStatus?.ok === true &&
    friendStatus.method === "verification_code" &&
    !friendStatus.following
      ? friendStatus.verification?.code ?? ""
      : "";
  const oaMessageUrl = verificationCode
    ? buildOaMessageUrl(shop.line_oa_id ?? "", verificationCode)
    : "";
  const setupCompleted = shop.setup_completed !== false;
  const isOwner = Boolean(
    onboardUser &&
      shop.owner_line_user_id &&
      shop.owner_line_user_id === onboardUser.lineUserId,
  );
  const requestHeaders = await headers();
  const initialInLineClient = /\bLine\//i.test(
    requestHeaders.get("user-agent") ?? "",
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
          oaMessageUrl={oaMessageUrl}
          ownerEmail={shop.owner_email ?? ""}
          liffId={lineConfig.liffId}
          liffSdkUrl={lineConfig.liffSdkUrl}
          lineLoginEnabled={lineConfig.enabled}
          onboardUser={onboardUserPublic}
          friendStatus={friendStatus}
          setupCompleted={setupCompleted}
          isOwner={isOwner}
          linkToken={rawToken}
          initialInLineClient={initialInLineClient}
          liffAdminUrl={liffAdminUrl}
        />
      </div>
    </main>
  );
}
