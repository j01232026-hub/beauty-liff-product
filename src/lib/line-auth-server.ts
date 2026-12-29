import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getCurrentShopLineLoginConfig,
  getShopLineLoginConfigById,
} from "./shop-line-config";
import { getCurrentShopSettings } from "./shop-settings-server";
import type { CurrentCustomer } from "./customer-session";

export type LineVerifyFailureReason =
  | "not_configured"
  | "missing_token"
  | "token_expired"
  | "token_invalid"
  | "audience_mismatch"
  | "network";

export type LineVerifyResult =
  | {
      ok: true;
      lineUserId: string;
      displayName: string;
      pictureUrl: string;
    }
  | { ok: false; error: string; reason: LineVerifyFailureReason };

type IdTokenPeek = {
  exp?: number;
  iat?: number;
  aud?: unknown;
};

// 僅用於診斷記錄（不驗簽、不採信內容）；真正驗證仍以 LINE verify API 為準
function peekIdTokenPayload(token: string): IdTokenPeek | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const json = Buffer.from(
      base64 + "=".repeat((4 - (base64.length % 4)) % 4),
      "base64",
    ).toString("utf8");
    const payload = JSON.parse(json) as {
      exp?: unknown;
      iat?: unknown;
      aud?: unknown;
    };
    return {
      exp: typeof payload.exp === "number" ? payload.exp : undefined,
      iat: typeof payload.iat === "number" ? payload.iat : undefined,
      aud: payload.aud,
    };
  } catch {
    return null;
  }
}

/** 確認 LINE Login access token 與 idToken 的 userId 一致，才存入 onboard session */
export async function verifyLineAccessTokenOwner(
  accessToken: string,
  expectedLineUserId: string,
  options?: { shopId?: string },
): Promise<boolean> {
  const config = options?.shopId
    ? await getShopLineLoginConfigById(options.shopId)
    : await getCurrentShopLineLoginConfig();
  const token = String(accessToken ?? "").trim();
  if (!config.enabled || !token || !expectedLineUserId) return false;
  try {
    const response = await fetch(`${config.apiBase}/v2/profile`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!response.ok) {
      console.warn("[line-auth] access token profile rejected", {
        status: response.status,
      });
      return false;
    }
    const data = (await response.json().catch(() => null)) as {
      userId?: unknown;
    } | null;
    const userId = typeof data?.userId === "string" ? data.userId.trim() : "";
    if (!userId || userId !== expectedLineUserId) {
      console.warn("[line-auth] access token owner mismatch");
      return false;
    }
    return true;
  } catch {
    console.warn("[line-auth] access token profile request failed");
    return false;
  }
}

export function normalizeCustomerPhone(value: string): string {
  return String(value ?? "").replace(/[\s-]/g, "");
}

export function isValidCustomerPhone(value: string): boolean {
  return /^09\d{8}$/.test(value);
}

export async function loadActiveShop(
  supabase: SupabaseClient,
): Promise<{ id: string; name: string } | null> {
  void supabase;
  // 一律使用目前請求已解析的店家情境（?shop=／cookie／header）；
  // 指定到無效店家時 getCurrentShopSettings() 回 null，不再 fallback 最早店家。
  const current = await getCurrentShopSettings();
  if (current?.isActive) {
    return { id: current.id, name: current.name };
  }
  return null;
}

// 只信任 LINE 官方 verify API 的結果，絕不使用前端傳來的 userId
export async function verifyLineIdToken(
  idToken: string,
  options?: { shopId?: string },
): Promise<LineVerifyResult> {
  const config = options?.shopId
    ? await getShopLineLoginConfigById(options.shopId)
    : await getCurrentShopLineLoginConfig();
  if (!config.enabled) {
    return {
      ok: false,
      error: "LINE 登入尚未設定，請稍後再試。",
      reason: "not_configured",
    };
  }
  const token = String(idToken ?? "").trim();
  if (!token) {
    return {
      ok: false,
      error: "缺少 LINE 驗證資訊，請重新登入。",
      reason: "missing_token",
    };
  }

  const peek = peekIdTokenPayload(token);
  const nowSec = Math.floor(Date.now() / 1000);
  const tokenExpired =
    typeof peek?.exp === "number" ? peek.exp <= nowSec : false;

  try {
    const response = await fetch(`${config.apiBase}/oauth2/v2.1/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        id_token: token,
        client_id: config.channelId,
      }).toString(),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });

    const data = (await response.json().catch(() => null)) as {
      sub?: unknown;
      aud?: unknown;
      exp?: unknown;
      name?: unknown;
      picture?: unknown;
      error?: unknown;
      error_description?: unknown;
    } | null;

    if (!response.ok || !data) {
      console.warn(
        "[line-auth] LINE verify rejected",
        JSON.stringify({
          status: response.status,
          error: typeof data?.error === "string" ? data.error : undefined,
          errorDescription:
            typeof data?.error_description === "string"
              ? data.error_description
              : undefined,
          tokenExp: peek?.exp ?? null,
          tokenIat: peek?.iat ?? null,
          expired: tokenExpired,
          expiredAgoSec:
            typeof peek?.exp === "number"
              ? Math.max(0, nowSec - peek.exp)
              : null,
        }),
      );
      return {
        ok: false,
        error: "LINE 驗證失敗，請重新登入。",
        reason: tokenExpired ? "token_expired" : "token_invalid",
      };
    }
    const lineUserId = typeof data.sub === "string" ? data.sub.trim() : "";
    if (!lineUserId) {
      console.warn(
        "[line-auth] LINE verify missing sub",
        JSON.stringify({
          status: response.status,
          tokenExp: peek?.exp ?? null,
          expired: tokenExpired,
        }),
      );
      return {
        ok: false,
        error: "LINE 驗證失敗，請重新登入。",
        reason: "token_invalid",
      };
    }
    if (typeof data.aud === "string" && data.aud !== config.channelId) {
      console.warn("[line-auth] LINE verify aud mismatch", {
        audType: "string",
      });
      return {
        ok: false,
        error: "LINE 驗證頻道不符，請聯絡店家。",
        reason: "audience_mismatch",
      };
    }
    if (
      typeof data.aud === "object" &&
      Array.isArray(data.aud) &&
      !data.aud.includes(config.channelId)
    ) {
      console.warn("[line-auth] LINE verify aud mismatch", {
        audType: "array",
      });
      return {
        ok: false,
        error: "LINE 驗證頻道不符，請聯絡店家。",
        reason: "audience_mismatch",
      };
    }
    if (typeof data.exp === "number" && data.exp * 1000 <= Date.now()) {
      console.warn(
        "[line-auth] LINE verify token expired",
        JSON.stringify({
          tokenExp: data.exp,
          expiredAgoSec: Math.max(0, Math.floor(Date.now() / 1000) - data.exp),
        }),
      );
      return {
        ok: false,
        error: "LINE 登入已過期，請重新登入。",
        reason: "token_expired",
      };
    }

    console.info("[line-auth] LINE verify ok");
    return {
      ok: true,
      lineUserId,
      displayName:
        typeof data.name === "string" && data.name.trim()
          ? data.name.trim()
          : "LINE 會員",
      pictureUrl: typeof data.picture === "string" ? data.picture : "",
    };
  } catch (error) {
    const name = error instanceof Error ? error.name : "UnknownError";
    const message = error instanceof Error ? error.message : String(error);
    console.error("[line-auth] LINE verify request failed", {
      apiBase: config.apiBase,
      errorName: name,
      message,
    });
    if (name === "TimeoutError" || name === "AbortError") {
      return {
        ok: false,
        error: "LINE 驗證服務逾時，請稍後再試。",
        reason: "network",
      };
    }
    return {
      ok: false,
      error: "LINE 驗證服務暫時無法使用，請稍後再試。",
      reason: "network",
    };
  }
}

type CustomerRow = {
  id: string;
  shop_id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  line_user_id: string | null;
  line_display_name?: string | null;
  line_picture_url?: string | null;
};

const CUSTOMER_SELECT =
  "id, shop_id, name, phone, email, line_user_id, line_display_name, line_picture_url";

function mapCustomer(row: CustomerRow): CurrentCustomer {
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
    // LINE 登入流程只處理身分綁定；通知偏好由 /api/me/profile 與 me-center 另外讀寫
    notifyPrefs: { booking: true, visit: true, promo: true },
  };
}

export type ResolveLineCustomerResult =
  | { ok: true; customer: CurrentCustomer; needsPhone: boolean }
  | { ok: false; code: "conflict" | "error"; error: string };

const CONFLICT_BOUND_OTHER_LINE =
  "這支手機對應的會員已綁定其他 LINE 帳號，請聯絡店家協助處理。";
const CONFLICT_LINE_USED =
  "這個 LINE 帳號已綁定其他會員，同一 LINE 不可綁定兩位客人，請聯絡店家協助處理。";

async function findBoundByLine(
  supabase: SupabaseClient,
  shopId: string,
  lineUserId: string,
): Promise<CustomerRow | null> {
  const { data, error } = await supabase
    .from("customers")
    .select(CUSTOMER_SELECT)
    .eq("shop_id", shopId)
    .eq("line_user_id", lineUserId)
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return data as CustomerRow;
}

export async function findBoundLineCustomer(
  supabase: SupabaseClient,
  shopId: string,
  lineUserId: string,
): Promise<CurrentCustomer | null> {
  const bound = await findBoundByLine(supabase, shopId, lineUserId);
  return bound ? mapCustomer(bound) : null;
}

export async function countShopCustomers(
  supabase: SupabaseClient,
  shopId: string,
): Promise<number | null> {
  const { count, error } = await supabase
    .from("customers")
    .select("id", { count: "exact", head: true })
    .eq("shop_id", shopId);
  if (error) return null;
  return count ?? 0;
}

async function findCustomersByPhone(
  supabase: SupabaseClient,
  shopId: string,
  phone: string,
): Promise<CustomerRow[]> {
  const phonePattern = `${phone.split("").join("%")}%`;
  const { data, error } = await supabase
    .from("customers")
    .select(CUSTOMER_SELECT)
    .eq("shop_id", shopId)
    .ilike("phone", phonePattern)
    .limit(20);
  if (error) return [];
  return ((data ?? []) as CustomerRow[]).filter(
    (row) => normalizeCustomerPhone(String(row.phone ?? "")) === phone,
  );
}

async function bindExistingCustomer(
  supabase: SupabaseClient,
  customerId: string,
  input: {
    shopId: string;
    lineUserId: string;
    displayName: string;
    pictureUrl: string;
  },
): Promise<{ ok: true; customer: CustomerRow } | { ok: false; conflict: boolean }> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("customers")
    .update({
      line_user_id: input.lineUserId,
      line_display_name: input.displayName,
      line_picture_url: input.pictureUrl || null,
      updated_at: nowIso,
    })
    .eq("id", customerId)
    .eq("shop_id", input.shopId)
    .is("line_user_id", null)
    .select(CUSTOMER_SELECT)
    .maybeSingle();
  if (error) {
    return { ok: false, conflict: error.code === "23505" };
  }
  if (!data) return { ok: false, conflict: true };
  return { ok: true, customer: data as CustomerRow };
}

async function createCustomerWithLine(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    lineUserId: string;
    displayName: string;
    pictureUrl: string;
    phone: string | null;
  },
): Promise<{ ok: true; customer: CustomerRow } | { ok: false; code?: string; message?: string }> {
  const { data, error } = await supabase
    .from("customers")
    .insert({
      shop_id: input.shopId,
      name: input.displayName || "LINE 會員",
      phone: input.phone,
      line_user_id: input.lineUserId,
      line_display_name: input.displayName,
      line_picture_url: input.pictureUrl || null,
    })
    .select(CUSTOMER_SELECT)
    .maybeSingle();
  if (error || !data) {
    return { ok: false, code: error?.code, message: error?.message };
  }
  return { ok: true, customer: data as CustomerRow };
}

// 綁定規則：
// 1. 以 LINE userId 找 customers.line_user_id，已綁定直接使用該客人
// 2. 未綁定時，若手機對得上既有且未綁定的客人 → 綁到該客人
// 3. 手機對到已綁其他 LINE 的客人 → 衝突
// 4. 對不上 → 建立新客人（無手機時回傳 needsPhone，提醒補手機）
export async function resolveLineCustomer(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    lineUserId: string;
    displayName: string;
    pictureUrl: string;
    phone?: string | null;
  },
): Promise<ResolveLineCustomerResult> {
  const bound = await findBoundByLine(supabase, input.shopId, input.lineUserId);
  if (bound) {
    return { ok: true, customer: mapCustomer(bound), needsPhone: !bound.phone };
  }

  const phoneRaw = normalizeCustomerPhone(String(input.phone ?? ""));
  const phone = phoneRaw ? phoneRaw : null;

  if (phone) {
    const candidates = await findCustomersByPhone(supabase, input.shopId, phone);
    if (candidates.length > 0) {
      const sameLine = candidates.find(
        (row) => row.line_user_id === input.lineUserId,
      );
      if (sameLine) {
        return {
          ok: true,
          customer: mapCustomer(sameLine),
          needsPhone: false,
        };
      }
      const boundOther = candidates.find((row) => Boolean(row.line_user_id));
      if (boundOther) {
        return { ok: false, code: "conflict", error: CONFLICT_BOUND_OTHER_LINE };
      }
      const target = candidates[0];
      const bindResult = await bindExistingCustomer(supabase, target.id, {
        shopId: input.shopId,
        lineUserId: input.lineUserId,
        displayName: input.displayName,
        pictureUrl: input.pictureUrl,
      });
      if (bindResult.ok) {
        return {
          ok: true,
          customer: mapCustomer(bindResult.customer),
          needsPhone: false,
        };
      }
      const racedBound = await findBoundByLine(
        supabase,
        input.shopId,
        input.lineUserId,
      );
      if (racedBound) {
        return {
          ok: true,
          customer: mapCustomer(racedBound),
          needsPhone: !racedBound.phone,
        };
      }
      return { ok: false, code: "conflict", error: CONFLICT_LINE_USED };
    }
  }

  const created = await createCustomerWithLine(supabase, {
    shopId: input.shopId,
    lineUserId: input.lineUserId,
    displayName: input.displayName,
    pictureUrl: input.pictureUrl,
    phone,
  });
  if (created.ok) {
    return {
      ok: true,
      customer: mapCustomer(created.customer),
      needsPhone: !created.customer.phone,
    };
  }

  if (created.code === "23505") {
    const raced = await findBoundByLine(
      supabase,
      input.shopId,
      input.lineUserId,
    );
    if (raced) {
      return {
        ok: true,
        customer: mapCustomer(raced),
        needsPhone: !raced.phone,
      };
    }
    if (phone) {
      const phoneRows = await findCustomersByPhone(supabase, input.shopId, phone);
      if (phoneRows.some((row) => Boolean(row.line_user_id))) {
        return { ok: false, code: "conflict", error: CONFLICT_BOUND_OTHER_LINE };
      }
    }
    return { ok: false, code: "conflict", error: CONFLICT_LINE_USED };
  }

  return {
    ok: false,
    code: "error",
    error: "建立會員資料失敗，請稍後再試。",
  };
}
