import { createHmac, timingSafeEqual } from "node:crypto";
import { cache } from "react";
import { cookies } from "next/headers";
import { getSupabaseAdmin } from "./supabase-admin";
import { resolveCurrentShop } from "./shop-settings-server";
import { normalizeNotifyPrefs, type NotifyPrefs } from "./notify-prefs";

export const CUSTOMER_SESSION_COOKIE = "nuna_customer_session";
// 30 天
export const CUSTOMER_SESSION_MAX_AGE = 60 * 60 * 24 * 30;
// LINE 首次登入待補手機的暫存授權 10 分鐘
export const LINE_PENDING_MAX_AGE = 60 * 10;

export type CustomerSessionPayload = {
  typ: "customer";
  cid: string;
  sid: string;
  exp: number;
};

export type LinePendingPayload = {
  typ: "line_pending";
  sid: string;
  uid: string;
  name: string;
  picture: string;
  exp: number;
};

export type CurrentCustomer = {
  id: string;
  shopId: string;
  name: string;
  phone: string | null;
  email: string | null;
  lineUserId: string | null;
  lineDisplayName: string | null;
  linePictureUrl: string | null;
  notifyPrefs: NotifyPrefs;
};

export function getCustomerSessionSecret(): string | null {
  return (
    process.env.CUSTOMER_SESSION_SECRET?.trim() ||
    process.env.LINE_LOGIN_CHANNEL_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    null
  );
}

export function signToken(payload: object, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function verifyToken<T>(token: string | undefined, secret: string): T | null {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  const expected = createHmac("sha256", secret).update(body).digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(signature, "base64url");
  } catch {
    return null;
  }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return null;
  }
  try {
    const data = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    if (typeof data.exp !== "number" || data.exp <= Date.now()) return null;
    return data as T;
  } catch {
    return null;
  }
}

export function createCustomerSessionToken(
  customerId: string,
  shopId: string,
  secret: string,
): string {
  const payload: CustomerSessionPayload = {
    typ: "customer",
    cid: customerId,
    sid: shopId,
    exp: Date.now() + CUSTOMER_SESSION_MAX_AGE * 1000,
  };
  return signToken(payload, secret);
}

export function createLinePendingToken(
  input: {
    shopId: string;
    lineUserId: string;
    displayName: string;
    pictureUrl: string;
  },
  secret: string,
): string {
  const payload: LinePendingPayload = {
    typ: "line_pending",
    sid: input.shopId,
    uid: input.lineUserId,
    name: input.displayName,
    picture: input.pictureUrl,
    exp: Date.now() + LINE_PENDING_MAX_AGE * 1000,
  };
  return signToken(payload, secret);
}

export function verifyLinePendingToken(
  token: string | undefined,
  secret: string,
): LinePendingPayload | null {
  const payload = verifyToken<LinePendingPayload>(token, secret);
  if (!payload || payload.typ !== "line_pending") return null;
  if (!payload.sid || !payload.uid) return null;
  return payload;
}

export function customerSessionCookieOptions(maxAge = CUSTOMER_SESSION_MAX_AGE) {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

export async function setCustomerSessionCookie(
  customerId: string,
  shopId: string,
): Promise<boolean> {
  const secret = getCustomerSessionSecret();
  if (!secret) return false;
  const token = createCustomerSessionToken(customerId, shopId, secret);
  const store = await cookies();
  store.set(CUSTOMER_SESSION_COOKIE, token, customerSessionCookieOptions());
  return true;
}

export async function clearCustomerSessionCookie(): Promise<void> {
  const store = await cookies();
  store.set(CUSTOMER_SESSION_COOKIE, "", customerSessionCookieOptions(0));
}

// 以簽章 cookie 取得目前登入客人；所有客人端資料都必須以這裡回傳的 id 為準
export const getCurrentCustomer = cache(async (): Promise<CurrentCustomer | null> => {
  const secret = getCustomerSessionSecret();
  if (!secret) return null;
  const store = await cookies();
  const payload = verifyToken<CustomerSessionPayload>(
    store.get(CUSTOMER_SESSION_COOKIE)?.value,
    secret,
  );
  if (!payload || payload.typ !== "customer" || !payload.cid || !payload.sid) {
    return null;
  }
  // 會員 session 只屬於登入當下的店家；切換到另一店家（例如歐妮 ↔ 生活美學）
  // 時不可沿用對方會員身分與資料。
  const currentShop = await resolveCurrentShop();
  if (!currentShop.shop || currentShop.shop.id !== payload.sid) {
    return null;
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) return null;

  const extended = await supabase
    .from("customers")
    .select(
      "id, shop_id, name, phone, email, line_user_id, line_display_name, line_picture_url, notify_prefs",
    )
    .eq("id", payload.cid)
    .eq("shop_id", payload.sid)
    .maybeSingle();

  let row = extended.data as Record<string, unknown> | null;
  if (extended.error) {
    // 尚未執行 0024 前也可能只有舊欄位，退回基本資料避免整個頁面壞掉
    const fallback = await supabase
      .from("customers")
      .select("id, shop_id, name, phone, email, line_user_id, line_display_name")
      .eq("id", payload.cid)
      .eq("shop_id", payload.sid)
      .maybeSingle();
    if (fallback.error || !fallback.data) return null;
    row = fallback.data as Record<string, unknown>;
  }
  if (!row) return null;

  return {
    id: String(row.id),
    shopId: String(row.shop_id),
    name: String(row.name ?? ""),
    phone: typeof row.phone === "string" ? row.phone : null,
    email: typeof row.email === "string" ? row.email : null,
    lineUserId: typeof row.line_user_id === "string" ? row.line_user_id : null,
    lineDisplayName:
      typeof row.line_display_name === "string" ? row.line_display_name : null,
    linePictureUrl:
      typeof row.line_picture_url === "string" ? row.line_picture_url : null,
    notifyPrefs: normalizeNotifyPrefs(row.notify_prefs),
  };
});
