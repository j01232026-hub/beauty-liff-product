// 客人端店家情境：LIFF 圖文選單連結帶 ?shop=<shopId>，proxy 寫入 cookie 並
// 以 request header 傳給 Server Components／Route Handlers／Server Actions。
export const CUSTOMER_SHOP_COOKIE = "nuna_shop";
export const CUSTOMER_SHOP_HEADER = "x-nuna-shop-id";
export const CUSTOMER_SHOP_SOURCE_HEADER = "x-nuna-shop-source";
export const CUSTOMER_SHOP_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

export type CustomerShopSource = "query" | "cookie" | "header" | "default";

export function normalizeShopIdParam(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      trimmed,
    )
  ) {
    return null;
  }
  return trimmed.toLowerCase();
}
