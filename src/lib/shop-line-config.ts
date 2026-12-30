import { cache } from "react";
import { cacheLife, cacheTag } from "next/cache";
import {
  getLineLoginConfig,
  isLegacyLineEnvFallbackShop,
  type LineLoginConfig,
} from "./line-config";
import { decryptSecret } from "./secret-crypto";
import { isValidLiffId } from "./platform-onboarding";
import { getCurrentShopSettings } from "./shop-settings-server";
import { getSupabaseAdmin } from "./supabase-admin";

export type ShopLiffSource = "stored" | "env_legacy" | "none";

type RawLiffRow = {
  id?: string;
  name?: string | null;
  line_liff_id_enc?: string | null;
};

export function deriveLineChannelIdFromLiffId(liffId: string): string {
  const match = /^(\d+)-/.exec(liffId.trim());
  return match?.[1] ?? "";
}

function resolveStoredLiffId(encrypted: string | null | undefined): {
  liffId: string;
  decryptFailed: boolean;
} {
  const raw = String(encrypted ?? "").trim();
  if (!raw) return { liffId: "", decryptFailed: false };
  const decrypted = decryptSecret(raw)?.trim() ?? "";
  if (decrypted && isValidLiffId(decrypted)) {
    return { liffId: decrypted, decryptFailed: false };
  }
  return { liffId: "", decryptFailed: true };
}

export function buildShopLineLoginConfig(input: {
  storedLiffId?: string | null;
  storedDecryptFailed?: boolean;
  shopId?: string | null;
  shopName?: string | null;
}) {
  const envConfig = getLineLoginConfig();
  const storedLiffId = String(input.storedLiffId ?? "").trim();
  const validStoredLiffId =
    storedLiffId && isValidLiffId(storedLiffId) ? storedLiffId : "";
  // 只有明確標示的舊店（預設生活美學）才允許退回全站環境變數；
  // 其他店家沒有自己的 LIFF ID 就停用，不借用別店設定。
  const legacyEnvFallback =
    isLegacyLineEnvFallbackShop(input.shopId) &&
    Boolean(envConfig.liffId) &&
    isValidLiffId(envConfig.liffId);
  const legacyLiffId = legacyEnvFallback ? envConfig.liffId : "";
  const liffId = validStoredLiffId || legacyLiffId;
  const derivedChannelId = deriveLineChannelIdFromLiffId(liffId);
  const channelId =
    derivedChannelId || (legacyEnvFallback ? envConfig.channelId : "");
  const source: ShopLiffSource = validStoredLiffId
    ? "stored"
    : liffId
      ? "env_legacy"
      : "none";
  const missing = envConfig.missing.filter(
    (item) => item !== "LINE_LOGIN_CHANNEL_ID" && item !== "NEXT_PUBLIC_LIFF_ID",
  );
  if (!liffId) missing.push("NEXT_PUBLIC_LIFF_ID");
  if (!channelId) missing.push("LINE_LOGIN_CHANNEL_ID");
  const config: LineLoginConfig = {
    ...envConfig,
    enabled: missing.length === 0,
    channelId,
    liffId,
    missing,
  };
  return {
    config,
    source,
    derivedChannelId: Boolean(derivedChannelId),
    storedDecryptFailed: Boolean(input.storedDecryptFailed),
  };
}

function logResolvedShopLiff(input: {
  shopId: string | null;
  shopName: string | null;
  source: ShopLiffSource;
  derivedChannelId: boolean;
  storedDecryptFailed: boolean;
  config: LineLoginConfig;
}) {
  console.info(
    "[shop-line-liff]",
    JSON.stringify({
      shopId: input.shopId,
      shopName: input.shopName,
      liffId: input.config.liffId,
      channelId: input.config.channelId,
      source: input.source,
      channelIdFromLiffId: input.derivedChannelId,
      storedDecryptFailed: input.storedDecryptFailed,
      enabled: input.config.enabled,
    }),
  );
}

async function loadStoredLiffEncrypted(
  shopId: string,
): Promise<{ encrypted: string | null; shopName: string | null }> {
  "use cache";
  cacheTag("shop-line-liff", `shop-line-liff:${shopId}`);
  cacheLife("minutes");
  const supabase = getSupabaseAdmin();
  if (!supabase) return { encrypted: null, shopName: null };
  const { data, error } = await supabase
    .from("shops")
    .select("name, line_liff_id_enc")
    .eq("id", shopId)
    .maybeSingle();
  if (error) {
    if (error.code !== "42703" && error.code !== "PGRST204") {
      console.warn("[shop-line-liff] load failed", {
        shopId,
        code: error.code,
        message: error.message,
      });
    }
    return { encrypted: null, shopName: null };
  }
  const row = data as RawLiffRow | null;
  return {
    encrypted: row?.line_liff_id_enc ?? null,
    shopName: row?.name ?? null,
  };
}

// 客人端目前店家的 LINE Login 設定：優先讀店家開通時加密存的 LIFF ID，
// 舊店家沒有存才退回環境變數；channelId 由 LIFF ID 前綴（Channel ID）推得，
// 讓各店用自己的 LINE Login 頻道驗證 idToken。
export const getCurrentShopLineLoginConfig = cache(
  async (): Promise<LineLoginConfig> => {
    const shop = await getCurrentShopSettings();
    if (!shop) {
      const built = buildShopLineLoginConfig({});
      logResolvedShopLiff({
        shopId: null,
        shopName: null,
        source: built.source,
        derivedChannelId: built.derivedChannelId,
        storedDecryptFailed: built.storedDecryptFailed,
        config: built.config,
      });
      return built.config;
    }
    const stored = await loadStoredLiffEncrypted(shop.id);
    const parsed = resolveStoredLiffId(stored.encrypted);
    const built = buildShopLineLoginConfig({
      storedLiffId: parsed.liffId,
      storedDecryptFailed: parsed.decryptFailed,
      shopId: shop.id,
      shopName: shop.name,
    });
    logResolvedShopLiff({
      shopId: shop.id,
      shopName: shop.name,
      source: built.source,
      derivedChannelId: built.derivedChannelId,
      storedDecryptFailed: built.storedDecryptFailed,
      config: built.config,
    });
    return built.config;
  },
);

export const getShopLineLoginConfigById = cache(
  async (shopId: string): Promise<LineLoginConfig> => {
    const id = String(shopId ?? "").trim();
    if (!id) {
      const built = buildShopLineLoginConfig({});
      logResolvedShopLiff({
        shopId: null,
        shopName: null,
        source: built.source,
        derivedChannelId: built.derivedChannelId,
        storedDecryptFailed: built.storedDecryptFailed,
        config: built.config,
      });
      return built.config;
    }
    const stored = await loadStoredLiffEncrypted(id);
    const parsed = resolveStoredLiffId(stored.encrypted);
    const built = buildShopLineLoginConfig({
      storedLiffId: parsed.liffId,
      storedDecryptFailed: parsed.decryptFailed,
      shopId: id,
      shopName: stored.shopName,
    });
    logResolvedShopLiff({
      shopId: id,
      shopName: stored.shopName,
      source: built.source,
      derivedChannelId: built.derivedChannelId,
      storedDecryptFailed: built.storedDecryptFailed,
      config: built.config,
    });
    return built.config;
  },
);
