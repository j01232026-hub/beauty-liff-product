// 開通流程的瀏覽器端暫存（cookie ＋ sessionStorage）：
// LINE 授權完成後會先回到站點根目錄，再靠 liff.state 導回 /onboard；
// 手機 LINE webview 可能重建 storage，因此登入狀態與連結 token 需以 cookie 備援，
// 且一律以 shopId 綁定，避免別間店的開通狀態互相影響。

const LINK_COOKIE_PREFIX = "nuna_onboard_link_";
const LINK_TTL_SECONDS = 60 * 60;
const PENDING_COOKIE = "nuna_onboard_login_pending";
const PENDING_STORAGE_KEY = "nuna:onboard:line-login-pending";
const PENDING_TTL_MS = 10 * 60 * 1000;
const ATTEMPT_COOKIE_PREFIX = "nuna_onboard_auto_";
const ATTEMPT_STORAGE_PREFIX = "nuna:onboard:auto-login:";
const ATTEMPT_TTL_MS = 2 * 60 * 1000;

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function secureFlag(): string {
  return window.location.protocol === "https:" ? "; Secure" : "";
}

function readCookie(name: string): string {
  if (!isBrowser()) return "";
  const prefix = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      try {
        return decodeURIComponent(trimmed.slice(prefix.length));
      } catch {
        return trimmed.slice(prefix.length);
      }
    }
  }
  return "";
}

function writeCookie(name: string, value: string, maxAgeSeconds: number): void {
  if (!isBrowser()) return;
  document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAgeSeconds}; Path=/; SameSite=Lax${secureFlag()}`;
}

function removeCookie(name: string): void {
  if (!isBrowser()) return;
  document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax${secureFlag()}`;
}

function readStorage(key: string): string {
  if (!isBrowser()) return "";
  try {
    return window.sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeStorage(key: string, value: string): void {
  if (!isBrowser()) return;
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

function removeStorage(key: string): void {
  if (!isBrowser()) return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function parseTimestampRecord(
  raw: string,
  expectedShopId?: string,
): { shopId: string; at: number } | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as { shopId?: unknown; at?: unknown };
    const shopId = typeof parsed.shopId === "string" ? parsed.shopId : "";
    const at = typeof parsed.at === "number" ? parsed.at : NaN;
    if (!shopId || !Number.isFinite(at)) return null;
    if (expectedShopId && shopId !== expectedShopId) return null;
    return { shopId, at };
  } catch {
    return null;
  }
}

export function rememberOnboardLink(shopId: string, linkToken: string): void {
  const id = String(shopId ?? "").trim();
  const token = String(linkToken ?? "").trim();
  if (!id || !token) return;
  writeCookie(`${LINK_COOKIE_PREFIX}${id}`, token, LINK_TTL_SECONDS);
}

export function recallOnboardLink(shopId: string): string {
  const id = String(shopId ?? "").trim();
  if (!id) return "";
  return readCookie(`${LINK_COOKIE_PREFIX}${id}`);
}

export function forgetOnboardLink(shopId: string): void {
  const id = String(shopId ?? "").trim();
  if (!id) return;
  removeCookie(`${LINK_COOKIE_PREFIX}${id}`);
}

export function markOnboardLoginPending(shopId: string): void {
  const id = String(shopId ?? "").trim();
  if (!id) return;
  const value = JSON.stringify({ shopId: id, at: Date.now() });
  writeCookie(PENDING_COOKIE, value, PENDING_TTL_MS / 1000);
  writeStorage(PENDING_STORAGE_KEY, value);
}

export function clearOnboardLoginPending(): void {
  removeCookie(PENDING_COOKIE);
  removeStorage(PENDING_STORAGE_KEY);
}

export function hasOnboardLoginPending(shopId: string): boolean {
  const id = String(shopId ?? "").trim();
  if (!id) return false;
  const now = Date.now();
  const storageRecord = parseTimestampRecord(
    readStorage(PENDING_STORAGE_KEY),
    id,
  );
  const cookieRecord = parseTimestampRecord(readCookie(PENDING_COOKIE), id);
  const storageValid =
    storageRecord !== null && now - storageRecord.at <= PENDING_TTL_MS;
  const cookieValid =
    cookieRecord !== null && now - cookieRecord.at <= PENDING_TTL_MS;
  if (storageRecord && !storageValid) removeStorage(PENDING_STORAGE_KEY);
  if (cookieRecord && !cookieValid) removeCookie(PENDING_COOKIE);
  return storageValid || cookieValid;
}

export function markOnboardLoginAttempt(shopId: string): void {
  const id = String(shopId ?? "").trim();
  if (!id) return;
  const value = JSON.stringify({ shopId: id, at: Date.now() });
  writeCookie(`${ATTEMPT_COOKIE_PREFIX}${id}`, value, ATTEMPT_TTL_MS / 1000);
  writeStorage(`${ATTEMPT_STORAGE_PREFIX}${id}`, value);
}

export function hasOnboardLoginAttempt(shopId: string): boolean {
  const id = String(shopId ?? "").trim();
  if (!id) return false;
  const now = Date.now();
  const storageKey = `${ATTEMPT_STORAGE_PREFIX}${id}`;
  const cookieName = `${ATTEMPT_COOKIE_PREFIX}${id}`;
  const storageRecord = parseTimestampRecord(readStorage(storageKey), id);
  const cookieRecord = parseTimestampRecord(readCookie(cookieName), id);
  const storageValid =
    storageRecord !== null && now - storageRecord.at <= ATTEMPT_TTL_MS;
  const cookieValid =
    cookieRecord !== null && now - cookieRecord.at <= ATTEMPT_TTL_MS;
  if (storageRecord && !storageValid) removeStorage(storageKey);
  if (cookieRecord && !cookieValid) removeCookie(cookieName);
  return storageValid || cookieValid;
}

export function clearOnboardLoginAttempt(shopId: string): void {
  const id = String(shopId ?? "").trim();
  if (!id) return;
  removeCookie(`${ATTEMPT_COOKIE_PREFIX}${id}`);
  removeStorage(`${ATTEMPT_STORAGE_PREFIX}${id}`);
}
