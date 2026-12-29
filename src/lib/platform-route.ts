// 路由情境 header：由 proxy 依請求路徑與已驗證 cookie 注入，
// 外部傳入的同名 header 一律先清除，避免偽造店家／平台／後台情境。
export const PLATFORM_ROUTE_HEADER = "x-nuna-platform-route";
export const ADMIN_ROUTE_HEADER = "x-nuna-admin-route";
export const ADMIN_SHOP_HEADER = "x-nuna-admin-shop-id";
export const REQUEST_PATH_HEADER = "x-nuna-request-path";

export function isPlatformPath(pathname: string): boolean {
  return pathname === "/platform" || pathname.startsWith("/platform/");
}

export function isAdminPagePath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

export function isAdminApiPath(pathname: string): boolean {
  return pathname === "/api/admin" || pathname.startsWith("/api/admin/");
}
