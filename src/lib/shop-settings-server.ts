import { cache } from "react";
import { cacheLife, cacheTag } from "next/cache";
import { connection } from "next/server";
import { loadShopSettings, type ShopSettings } from "./shop-settings";
import { getSupabaseAdmin } from "./supabase-admin";

// 店家設定（店名、主題色）跨請求快取 1 分鐘，後台儲存時以 tag 立即失效；
// 同一請求內（layout、generateMetadata、page）再由 React cache 去重
async function loadShopSettingsCached(): Promise<ShopSettings | null> {
  "use cache";
  cacheTag("shop-settings");
  cacheLife("minutes");
  const supabase = getSupabaseAdmin();
  if (!supabase) return null;
  return loadShopSettings(supabase);
}

export const getCurrentShopSettings = cache(
  async (): Promise<ShopSettings | null> => {
    await connection();
    return loadShopSettingsCached();
  },
);

// Server Action 內使用快取店家設定（不呼叫 connection，跨請求共用同一份 cache）
export async function getShopSettingsCached(): Promise<ShopSettings | null> {
  return loadShopSettingsCached();
}
