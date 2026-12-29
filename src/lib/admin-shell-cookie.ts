// 後台首屏外殼（載入畫面 Logo／店名／底色）用的可讀 cookie；
// 限定 path=/admin，只隨 /admin 請求送出，不影響客人端。
export const ADMIN_SHELL_COOKIE = "nuna_admin_shell";
export const ADMIN_SHELL_PATH = "/admin";
export const ADMIN_SHELL_MAX_AGE = 60 * 60 * 24 * 30;

export type AdminShellPayload = {
  shopId: string;
  name: string;
  title: string;
  logoUrl: string;
  firstChar: string;
  bg: string;
  brand: string;
  accent: string;
  themeVars: Record<string, string>;
};

export function serializeAdminShellCookie(payload: AdminShellPayload): string {
  return JSON.stringify(payload);
}

// NextResponse.cookies.set 會自行 URL 編碼，proxy 端請傳 serialize 後的原始字串；
// 客戶端寫 document.cookie 則需先 encodeURIComponent。
export function encodeAdminShellCookie(payload: AdminShellPayload): string {
  return encodeURIComponent(serializeAdminShellCookie(payload));
}
