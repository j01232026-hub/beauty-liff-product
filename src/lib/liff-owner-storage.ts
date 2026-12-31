// LIFF 店主後台入口的自動登入狀態，以 shopId 隔離；
// 同時寫 cookie 與 sessionStorage，避免手機 LINE webview 轉導後 storage 被重建。
const PENDING_COOKIE_PREFIX = "nuna_liff_owner_pending_";
const PENDING_STORAGE_PREFIX = "nuna:liff-owner:pending:";
const PENDING_TTL_MS = 10 * 60 * 1000;

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function secureFlag(): string {
  return window.location.protocol === "https:" ? "; Secure" : "";
}

function safeShopKey(shopId: string): string {
  return String(shopId ?? "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
}

function readCookie(name: string): string {
  if (!isBrowser()) return "";
  const prefix = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length);
    }
  }
  return "";
}

function readSession(key: string): string {
  if (!isBrowser()) return "";
  try {
    return window.sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function cleanup(shopId: string): void {
  const key = safeShopKey(shopId);
  if (!isBrowser() || !key) return;
  document.cookie = `${PENDING_COOKIE_PREFIX}${key}=; Max-Age=0; Path=/; SameSite=Lax${secureFlag()}`;
  try {
    window.sessionStorage.removeItem(`${PENDING_STORAGE_PREFIX}${key}`);
  } catch {
    // ignore
  }
}

export function markLiffOwnerPending(shopId: string): void {
  const key = safeShopKey(shopId);
  if (!isBrowser() || !key) return;
  const value = String(Date.now());
  document.cookie = `${PENDING_COOKIE_PREFIX}${key}=${value}; Max-Age=${PENDING_TTL_MS / 1000}; Path=/; SameSite=Lax${secureFlag()}`;
  try {
    window.sessionStorage.setItem(`${PENDING_STORAGE_PREFIX}${key}`, value);
  } catch {
    // ignore
  }
}

export function hasLiffOwnerPending(shopId: string): boolean {
  const key = safeShopKey(shopId);
  if (!isBrowser() || !key) return false;
  const now = Date.now();
  const values = [
    readSession(`${PENDING_STORAGE_PREFIX}${key}`),
    readCookie(`${PENDING_COOKIE_PREFIX}${key}`),
  ];
  let valid = false;
  for (const raw of values) {
    if (!raw) continue;
    const at = Number(raw);
    if (Number.isFinite(at) && now - at <= PENDING_TTL_MS) {
      valid = true;
    }
  }
  if (!valid) cleanup(shopId);
  return valid;
}

export function clearLiffOwnerPending(shopId: string): void {
  cleanup(shopId);
}
