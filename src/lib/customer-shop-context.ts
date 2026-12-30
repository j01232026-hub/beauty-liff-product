import { cache } from "react";
import { cookies, headers } from "next/headers";
import {
  CUSTOMER_SHOP_COOKIE,
  CUSTOMER_SHOP_HEADER,
  CUSTOMER_SHOP_SOURCE_HEADER,
  normalizeShopIdParam,
  type CustomerShopSource,
} from "./shop-context-cookie";

export type RequestShopContext = {
  requestedShopId: string | null;
  source: CustomerShopSource;
};

// 同一請求內快取：優先讀 proxy 注入的 header（來自 ?shop= 或既有 cookie），
// 其次才退回直接讀 cookie，最後無情境時交給呼叫端使用預設公開店家。
export const getRequestShopContext = cache(
  async (): Promise<RequestShopContext> => {
    let requestedShopId: string | null = null;
    let source: CustomerShopSource = "default";

    try {
      const headerStore = await headers();
      // proxy 注入的 header 可能保留無效的原始 ?shop= 值，讓解析層回 invalid 而非 fallback
      const headerShop = (headerStore.get(CUSTOMER_SHOP_HEADER) ?? "")
        .trim()
        .slice(0, 128);
      if (headerShop) {
        requestedShopId = headerShop;
        const rawSource = headerStore.get(CUSTOMER_SHOP_SOURCE_HEADER);
        source =
          rawSource === "query" || rawSource === "cookie"
            ? rawSource
            : "header";
      }
    } catch {
      // 非請求情境（例如 build 靜態分析）忽略
    }

    if (!requestedShopId) {
      try {
        const cookieStore = await cookies();
        const cookieShop = normalizeShopIdParam(
          cookieStore.get(CUSTOMER_SHOP_COOKIE)?.value,
        );
        if (cookieShop) {
          requestedShopId = cookieShop;
          source = "cookie";
        }
      } catch {
        // 非請求情境忽略
      }
    }

    return { requestedShopId, source };
  },
);
