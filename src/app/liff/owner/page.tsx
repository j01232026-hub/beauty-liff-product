import { connection } from "next/server";
import { getShopLineLoginConfigById } from "@/lib/shop-line-config";
import { normalizeShopIdParam } from "@/lib/shop-context-cookie";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import onboardStyles from "@/app/onboard/onboard.module.css";
import OwnerLiffEntry from "./owner-liff-entry";

export const instant = false;
export const prefetch = "force-disabled";

function ErrorCard({ message }: { message: string }) {
  return (
    <main className={onboardStyles.page}>
      <div className={onboardStyles.card}>
        <div className={onboardStyles.header}>
          <p className={onboardStyles.brandEn}>NUNA OWNER</p>
          <h1 className={onboardStyles.title}>無法開啟後台</h1>
        </div>
        <p className={onboardStyles.invalidNotice}>{message}</p>
      </div>
    </main>
  );
}

export default async function LiffOwnerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const params = await searchParams;
  const rawShop =
    typeof params.shop === "string"
      ? params.shop
      : Array.isArray(params.shop)
        ? params.shop[0]
        : "";
  const shopId = normalizeShopIdParam(rawShop ?? "");
  if (!shopId) {
    console.warn(
      "[liff-owner] page_load",
      JSON.stringify({
        event: "page_load",
        shopId: null,
        result: "missing_shop",
      }),
    );
    return <ErrorCard message="缺少店家資訊，請由開通連結重新開啟後台。" />;
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    console.error(
      "[liff-owner] page_load",
      JSON.stringify({
        event: "page_load",
        shopId,
        result: "missing_supabase",
      }),
    );
    return <ErrorCard message="系統尚未設定資料庫，請聯絡平台管理員。" />;
  }
  const { data: shopData, error: shopError } = await supabase
    .from("shops")
    .select("id, name, setup_completed")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shopData) {
    console.warn(
      "[liff-owner] page_load",
      JSON.stringify({
        event: "page_load",
        shopId,
        result: "shop_not_found",
      }),
    );
    return <ErrorCard message="找不到店家資料，請聯絡平台管理員。" />;
  }
  const shop = shopData as {
    id: string;
    name: string | null;
    setup_completed: boolean | null;
  };
  const nextPath = shop.setup_completed === false ? "/admin/setup" : "/admin";
  const lineConfig = await getShopLineLoginConfigById(shopId);
  console.info(
    "[liff-owner] page_load",
    JSON.stringify({
      event: "page_load",
      shopId,
      shopName: shop.name,
      liffId: lineConfig.liffId,
      liffEnabled: lineConfig.enabled,
      nextPath,
      result: lineConfig.enabled ? "ready" : "liff_not_configured",
    }),
  );
  if (!lineConfig.enabled || !lineConfig.liffId) {
    return <ErrorCard message="此店家的 LINE LIFF 尚未設定，請聯絡平台管理員。" />;
  }

  return (
    <main className={onboardStyles.page}>
      <div className={onboardStyles.card}>
        <div className={onboardStyles.header}>
          <p className={onboardStyles.brandEn}>NUNA OWNER</p>
          <h1 className={onboardStyles.title}>店家後台</h1>
          <p className={onboardStyles.shopName}>{shop.name}</p>
        </div>
        <div className={onboardStyles.body}>
          <OwnerLiffEntry
            shopId={shopId}
            shopName={shop.name ?? ""}
            liffId={lineConfig.liffId}
            liffSdkUrl={lineConfig.liffSdkUrl}
            nextPath={nextPath}
          />
        </div>
      </div>
    </main>
  );
}
