import { CLIENT_CACHE_KEYS, prefetchJson } from "./client-data-cache";

// 依頁面預載常用資料；由底部導覽在空閒時呼叫，降低切換等待。
export function prefetchPageData(path: string): void {
  switch (path) {
    case "/":
      prefetchJson(CLIENT_CACHE_KEYS.homeData, "/api/home-data");
      prefetchJson(CLIENT_CACHE_KEYS.homeMe, "/api/home-me");
      break;
    case "/services":
      prefetchJson(CLIENT_CACHE_KEYS.customerFrame, "/api/customer-frame");
      prefetchJson(
        CLIENT_CACHE_KEYS.servicesCatalog,
        "/api/services-catalog",
      );
      break;
    case "/products":
      prefetchJson(CLIENT_CACHE_KEYS.customerFrame, "/api/customer-frame");
      prefetchJson(CLIENT_CACHE_KEYS.products, "/api/products");
      break;
    case "/my-bookings":
      prefetchJson(CLIENT_CACHE_KEYS.customerFrame, "/api/customer-frame");
      prefetchJson(CLIENT_CACHE_KEYS.me, "/api/me");
      prefetchJson(CLIENT_CACHE_KEYS.myBookings, "/api/my-bookings");
      break;
    case "/me":
      prefetchJson(CLIENT_CACHE_KEYS.customerFrame, "/api/customer-frame");
      prefetchJson(CLIENT_CACHE_KEYS.meCenter, "/api/me-center");
      break;
    default:
      break;
  }
}

const INVENTORY_NAV_ORDER = [
  "home",
  "products",
  "services",
  "bookings",
  "wallet",
];
const SERVICE_ONLY_NAV_ORDER = ["home", "services", "bookings", "wallet"];

const ACTIVE_TO_PATH: Record<string, string> = {
  home: "/",
  products: "/products",
  services: "/services",
  bookings: "/my-bookings",
  wallet: "/me",
};

export function prefetchAdjacentPages(
  active: string,
  productMode: string | undefined,
): void {
  if (typeof window === "undefined") return;
  // 店家設定（頁首／底部導覽）是所有頁面共用資料，先預載
  prefetchJson(CLIENT_CACHE_KEYS.customerFrame, "/api/customer-frame");

  const order =
    productMode === "off"
      ? SERVICE_ONLY_NAV_ORDER
      : INVENTORY_NAV_ORDER;
  const index = order.indexOf(active);
  if (index < 0) return;
  const targets = new Set<string>();
  if (index > 0) targets.add(order[index - 1]);
  if (index < order.length - 1) targets.add(order[index + 1]);
  // 首頁同時有「預約」置中按鈕，一併預載服務價目
  if (active === "home") targets.add("services");
  for (const key of targets) {
    const path = ACTIVE_TO_PATH[key];
    if (path && path !== ACTIVE_TO_PATH[active]) {
      prefetchPageData(path);
    }
  }
}
