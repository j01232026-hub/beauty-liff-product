import { cache } from "react";
import { cacheLife, cacheTag } from "next/cache";
import { cookies } from "next/headers";
import { getRequestShopContext } from "./customer-shop-context";
import { ADMIN_CONTEXT_COOKIE, verifyAdminContextToken } from "./admin-context";
import {
  ADMIN_SESSION_COOKIE,
  readSessionTokenPayload,
} from "./admin-session";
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
  source: "query" | "cookie" | "header" | "default" | "fallback_default";
  resolvedByShopParam: boolean;
};

// 客人端店家解析：優先 ?shop=／proxy cookie header 指定的 active 店家；
// 找不到或店家已停用時才退回預設公開店家（最早建立的 active 店家）。
// 同一請求內快取並輸出 [shop-resolve] log，方便追蹤是否分辨到正確店家。
export const resolveCurrentShop = cache(
  async (): Promise<ResolvedCustomerShop> => {
    const context = await getRequestShopContext();
    let shop: ShopSettings | null = null;
    let source: ResolvedCustomerShop["source"] = "default";
    let invalidRequestedShopId: string | null = null;

    if (context.requestedShopId) {
      const requested = await getShopSettingsById(context.requestedShopId);
      if (requested && requested.isActive) {
        shop = requested;
        source = context.source;
      } else {
        invalidRequestedShopId = context.requestedShopId;
      }
    }

    if (!shop) {
      shop = await loadShopSettingsCached();
      source = context.requestedShopId ? "fallback_default" : "default";
    }

    if (shop) {
      console.info(
        "[shop-resolve]",
        JSON.stringify({
          event: "resolved",
          requestedShopId: context.requestedShopId,
          requestedSource: context.source,
          invalidRequestedShopId,
          resolvedShopId: shop.id,
          resolvedShopName: shop.name,
          source,
          valid: Boolean(context.requestedShopId) && invalidRequestedShopId === null,
        }),
      );
    }

    return {
      shop,
      requestedShopId: context.requestedShopId,
      source,
      resolvedByShopParam: Boolean(context.requestedShopId) && invalidRequestedShopId === null,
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

// 後台專用：依 /admin 範圍的 admin context cookie 決定目前檢視的店家；
// owner 管理員＝自己店家，平台最高管理員＝被檢視的別店（預設唯讀）。
export async function getAdminShopSettings(): Promise<ShopSettings | null> {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (secret) {
    const cookieStore = await cookies();
    const context = verifyAdminContextToken(
      cookieStore.get(ADMIN_CONTEXT_COOKIE)?.value,
      secret,
    );
    if (context?.shopId) {
      return getShopSettingsById(context.shopId);
    }
    const adminPayload = readSessionTokenPayload(
      cookieStore.get(ADMIN_SESSION_COOKIE)?.value,
      secret,
    );
    if (adminPayload?.shopId) {
      return getShopSettingsById(adminPayload.shopId);
    }
  }
  return getCurrentShopSettings();
}
