// LINE Provider 設定一律由環境變數提供，程式不硬編碼任何憑證。
// 測試階段可使用個人 Provider，之後換公司 Provider 只需更換環境變數（含端點網址，
// 若公司 Provider 走不同 API base 也可以只改環境變數、不改程式）。

const DEFAULT_LINE_API_BASE = "https://api.line.me";
// LINE 官方 LIFF SDK v2 CDN（edge 路徑會自動更新到最新版）
const DEFAULT_LIFF_SDK_URL = "https://static.line-scdn.net/liff/edge/2/sdk.js";

function readEnv(name: string): string {
  return (process.env[name] ?? "").trim();
}

function normalizeBaseUrl(value: string): string {
  return value.replace(/\/+$/, "");
}

export type LineLoginConfig = {
  enabled: boolean;
  channelId: string;
  channelSecret: string;
  liffId: string;
  liffSdkUrl: string;
  apiBase: string;
  missing: string[];
};

// 唯一允許使用全站 LINE 環境變數（舊單店時期）相容 fallback 的店家；
// 可用 LINE_LEGACY_FALLBACK_SHOP_IDS 覆寫，預設僅生活美學。
const DEFAULT_LEGACY_LINE_ENV_SHOP_ID = "1a3c62ea-7162-481c-b3e7-b8439467351f";

export function isLegacyLineEnvFallbackShop(
  shopId: string | null | undefined,
): boolean {
  const id = String(shopId ?? "").trim();
  if (!id) return false;
  const configured = readEnv("LINE_LEGACY_FALLBACK_SHOP_IDS")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (configured.length > 0) return configured.includes(id);
  return id === DEFAULT_LEGACY_LINE_ENV_SHOP_ID;
}

export function getLineLiffId(): string {
  return readEnv("NEXT_PUBLIC_LIFF_ID");
}

export function getLineApiBaseUrl(): string {
  return normalizeBaseUrl(
    readEnv("LINE_LOGIN_API_BASE_URL") ||
      readEnv("LINE_API_BASE_URL") ||
      DEFAULT_LINE_API_BASE,
  );
}

export function getLineDataApiBaseUrl(): string {
  return normalizeBaseUrl(
    readEnv("LINE_DATA_API_BASE_URL") || "https://api-data.line.me",
  );
}

export function getLineLoginConfig(): LineLoginConfig {
  const channelId = readEnv("LINE_LOGIN_CHANNEL_ID");
  const channelSecret = readEnv("LINE_LOGIN_CHANNEL_SECRET");
  const liffId = readEnv("NEXT_PUBLIC_LIFF_ID");
  const apiBase = getLineApiBaseUrl();
  const liffSdkUrl =
    readEnv("NEXT_PUBLIC_LIFF_SDK_URL") || DEFAULT_LIFF_SDK_URL;

  const missing: string[] = [];
  if (!channelId) missing.push("LINE_LOGIN_CHANNEL_ID");
  if (!channelSecret) missing.push("LINE_LOGIN_CHANNEL_SECRET");
  if (!liffId) missing.push("NEXT_PUBLIC_LIFF_ID");

  return {
    enabled: missing.length === 0,
    channelId,
    channelSecret,
    liffId,
    liffSdkUrl,
    apiBase,
    missing,
  };
}

export type LineMessagingConfig = {
  enabled: boolean;
  accessToken: string;
  apiBase: string;
  missing: string[];
};

export function getLineMessagingConfig(): LineMessagingConfig {
  const accessToken = readEnv("LINE_MESSAGING_ACCESS_TOKEN");
  const apiBase = normalizeBaseUrl(
    readEnv("LINE_MESSAGING_API_BASE_URL") ||
      readEnv("LINE_API_BASE_URL") ||
      DEFAULT_LINE_API_BASE,
  );

  const missing: string[] = [];
  if (!accessToken) missing.push("LINE_MESSAGING_ACCESS_TOKEN");

  return {
    enabled: missing.length === 0,
    accessToken,
    apiBase,
    missing,
  };
}

export const LINE_LOGIN_DISABLED_MESSAGE =
  "LINE 登入尚未設定，暫時無法使用；原有預約與手機查詢功能不受影響。";
export const LINE_MESSAGING_DISABLED_MESSAGE =
  "LINE 發送服務尚未設定，暫時無法發送通知；請設定環境變數 LINE_MESSAGING_ACCESS_TOKEN。";
