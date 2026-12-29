import { cache } from "react";
import { cacheLife, cacheTag } from "next/cache";
import { cookies } from "next/headers";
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

// 同一請求內（layout、generateMetadata、page）由 React cache 去重
export const getCurrentShopSettings = cache(
  async (): Promise<ShopSettings | null> => loadShopSettingsCached(),
);

// Server Action / Route Handler 內使用同一份 tag 快取
export async function getShopSettingsCached(): Promise<ShopSettings | null> {
  return loadShopSettingsCached();
}

export const getShopSettingsById = cache(
  async (shopId: string): Promise<ShopSettings | null> =>
    loadShopSettingsByIdCached(shopId),
);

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
