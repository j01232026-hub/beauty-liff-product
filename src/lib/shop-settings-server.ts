import { cache } from "react";
import { cacheLife, cacheTag } from "next/cache";
import { loadShopSettings, type ShopSettings } from "./shop-settings";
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

// 保留給後台 Server Action 呼叫：實際失效由 updateTag("shop-settings") 與
// revalidatePath("/", "layout") 完成，這裡僅預留同步清理入口。
export function invalidateShopSettingsCache() {
  // no-op：店家設定已不維護程序內 TTL 快取，統一由 Next cache tag 失效
}

// 同一請求內（layout、generateMetadata、page）由 React cache 去重
export const getCurrentShopSettings = cache(
  async (): Promise<ShopSettings | null> => loadShopSettingsCached(),
);

// Server Action / Route Handler 內使用同一份 tag 快取
export async function getShopSettingsCached(): Promise<ShopSettings | null> {
  return loadShopSettingsCached();
}
