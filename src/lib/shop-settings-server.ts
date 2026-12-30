import { cache } from "react";
import { cacheLife, cacheTag } from "next/cache";
import { headers } from "next/headers";
import { getRequestShopContext } from "./customer-shop-context";
import { getAdminAccess } from "./admin-auth";
import { REQUEST_PATH_HEADER } from "./platform-route";
import { normalizeShopIdParam } from "./shop-context-cookie";
import {
  loadShopSettings,
  loadShopSettingsById,
  type ShopSettings,
} from "./shop-settings";
import { getSupabaseAdmin } from "./supabase-admin";

// 店家設定（店名、主題色、Logo）以 Next cache + tag 快取，供靜態外殼/CDN 重用；
// 後台儲存時以 updateTag("shop-settings") 主動失效並重建。
async function loadShopSettingsCached(): Promise<ShopSettings | null> {
  "use cache";
  cacheTag("shop-settings");
  cacheLife("minutes");
  const supabase = getSupabaseAdmin();
  if (!supabase) return null;
  return loadShopSettings(supabase);
}

async function loadShopSettingsByIdCached(
  shopId: string,
): Promise<ShopSettings | null> {
  "use cache";
  cacheTag("shop-settings", `shop-settings:${shopId}`);
  cacheLife("minutes");
  const supabase = getSupabaseAdmin();
  if (!supabase) return null;
  return loadShopSettingsById(supabase, shopId);
}

export const getShopSettingsById = cache(
  async (shopId: string): Promise<ShopSettings | null> =>
    loadShopSettingsByIdCached(shopId),
);

export type ResolvedCustomerShop = {
  shop: ShopSettings | null;
  requestedShopId: string | null;
  source: "query" | "cookie" | "header" | "default" | "invalid";
  resolvedByShopParam: boolean;
};

// 客人端店家解析：優先 ?shop=／proxy cookie header 指定的 active 店家；
// 指定了不存在／已停用的店家時一律視為 invalid，不回退任何最早店家；
// 完全沒有指定店家線索時才使用公開預設店家（/=目前公開入口）。
// 同一請求內快取並輸出 [shop-resolve] log，方便追蹤是否分辨到正確店家。
export const resolveCurrentShop = cache(
  async (): Promise<ResolvedCustomerShop> => {
    const context = await getRequestShopContext();
    let shop: ShopSettings | null = null;
    let source: ResolvedCustomerShop["source"] = "default";
    let invalidRequestedShopId: string | null = null;

    if (context.requestedShopId) {
      const normalizedRequestedShopId = normalizeShopIdParam(
        context.requestedShopId,
      );
      const requested = normalizedRequestedShopId
        ? await getShopSettingsById(normalizedRequestedShopId)
        : null;
      if (requested && requested.isActive) {
        shop = requested;
        source = context.source;
      } else {
        invalidRequestedShopId = context.requestedShopId;
        source = "invalid";
      }
    } else {
      shop = await loadShopSettingsCached();
      source = "default";
    }

    console.info(
      "[shop-resolve]",
      JSON.stringify({
        event: "resolved",
        requestedShopId: context.requestedShopId,
        requestedSource: context.source,
        invalidRequestedShopId,
        resolvedShopId: shop?.id ?? null,
        resolvedShopName: shop?.name ?? null,
        source,
        valid: Boolean(context.requestedShopId) && invalidRequestedShopId === null,
      }),
    );

    return {
      shop,
      requestedShopId: context.requestedShopId,
      source,
      resolvedByShopParam:
        Boolean(context.requestedShopId) && invalidRequestedShopId === null,
    };
  },
);

// 同一請求內（layout、generateMetadata、page）由 React cache 去重
export const getCurrentShopSettings = cache(
  async (): Promise<ShopSettings | null> => {
    const resolved = await resolveCurrentShop();
    return resolved.shop;
  },
);

// 客人端 API／Server Action 取得目前請求店家（與頁面同一套解析）
export async function getShopSettingsCached(): Promise<ShopSettings | null> {
  return getCurrentShopSettings();
}

// 後台專用：一律由已驗證的 admin access（平台檢視或 owner context／session shopId）
// 決定目前店家；找不到 shopId 時回傳 null，絕不回退公開預設或最早建立店家。
export const getAdminShopSettings = cache(
  async (): Promise<ShopSettings | null> => {
    const access = await getAdminAccess();
    const shopId = access?.shopId ?? null;
    let pathname: string | null = null;
    try {
      pathname = (await headers()).get(REQUEST_PATH_HEADER);
    } catch {
      pathname = null;
    }
    if (!shopId) {
      console.warn(
        "[admin-shop-resolve]",
        JSON.stringify({
          event: "missing_shop",
          pathname,
          accessMode: access?.mode ?? null,
          shopId: null,
        }),
      );
      return null;
    }
    const shop = await getShopSettingsById(shopId);
    console.info(
      "[admin-shop-resolve]",
      JSON.stringify({
        event: "resolved",
        pathname,
        accessMode: access?.mode ?? null,
        editable: access?.editable ?? false,
        shopId,
        shopName: shop?.name ?? null,
        found: Boolean(shop),
      }),
    );
    return shop;
  },
);
