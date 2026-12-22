import { cache } from "react";
import { cacheLife, cacheTag } from "next/cache";
import { connection } from "next/server";
import { loadShopSettings, type ShopSettings } from "./shop-settings";
import { getSupabaseAdmin } from "./supabase-admin";

const MEMORY_TTL_MS = 60_000;

type ShopSettingsMemoryEntry = {
  value: ShopSettings;
  expiresAt: number;
};

let memoryEntry: ShopSettingsMemoryEntry | null = null;
let inflightLoad: Promise<ShopSettings | null> | null = null;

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

// 後台更新店家設定或作品自訂標籤後呼叫，讓本機記憶體快取與 Next cache 一起失效
export function invalidateShopSettingsCache() {
  memoryEntry = null;
  inflightLoad = null;
}

async function getShopSettingsFromCache(): Promise<ShopSettings | null> {
  const now = Date.now();
  if (memoryEntry && memoryEntry.expiresAt > now) {
    return memoryEntry.value;
  }
  if (inflightLoad) return inflightLoad;

  inflightLoad = loadShopSettingsCached()
    .then((value) => {
      if (value) {
        memoryEntry = { value, expiresAt: Date.now() + MEMORY_TTL_MS };
      }
      return value;
    })
    .catch(() => null)
    .finally(() => {
      inflightLoad = null;
    });

  return inflightLoad;
}

export const getCurrentShopSettings = cache(
  async (): Promise<ShopSettings | null> => {
    await connection();
    return getShopSettingsFromCache();
  },
);

// Server Action / Route Handler 內使用快取店家設定（不呼叫 connection，跨請求共用同一份 cache）
export async function getShopSettingsCached(): Promise<ShopSettings | null> {
  return getShopSettingsFromCache();
}
