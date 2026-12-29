// 平台管理區（/platform、/platform/*）：由 proxy 注入 request header，
// 讓根 layout 固定使用美業通 mini 品牌色（奶茶可可），不讀目前店家配色。
export const PLATFORM_ROUTE_HEADER = "x-nuna-platform-route";

export function isPlatformPath(pathname: string): boolean {
  return pathname === "/platform" || pathname.startsWith("/platform/");
}
