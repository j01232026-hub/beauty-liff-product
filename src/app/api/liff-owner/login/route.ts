import { NextResponse } from "next/server";
import {
  ADMIN_CONTEXT_COOKIE,
  ADMIN_CONTEXT_MAX_AGE,
  ADMIN_CONTEXT_PATH,
  createAdminContextToken,
} from "@/lib/admin-context";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_MAX_AGE,
  createSessionToken,
} from "@/lib/admin-session";
import {
  CUSTOMER_SESSION_COOKIE,
  CUSTOMER_SESSION_MAX_AGE,
  createCustomerSessionToken,
  getCustomerSessionSecret,
} from "@/lib/customer-session";
import {
  verifyLineAccessTokenOwner,
  verifyLineIdToken,
  resolveLineCustomer,
} from "@/lib/line-auth-server";
import { maskLineUserId } from "@/lib/platform-onboarding";
import { getShopLineLoginConfigById } from "@/lib/shop-line-config";
import {
  CUSTOMER_SHOP_COOKIE,
  CUSTOMER_SHOP_COOKIE_MAX_AGE,
  normalizeShopIdParam,
} from "@/lib/shop-context-cookie";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function logRejected(payload: Record<string, unknown>) {
  console.warn(
    "[liff-owner] login rejected",
    JSON.stringify({ event: "login_rejected", ...payload }),
  );
}

export async function POST(request: Request) {
  type Body = {
    shopId?: unknown;
    idToken?: unknown;
    accessToken?: unknown;
  };
  let body: Body | null = null;
  try {
    body = (await request.json()) as Body;
  } catch {
    body = null;
  }
  const shopId = normalizeShopIdParam(String(body?.shopId ?? ""));
  const idToken = typeof body?.idToken === "string" ? body.idToken.trim() : "";
  const accessToken =
    typeof body?.accessToken === "string" ? body.accessToken.trim() : "";
  if (!shopId) {
    return json({ ok: false, error: "缺少店家資訊，請由開通連結重新開啟後台。" }, 400);
  }
  if (!idToken) {
    return json({ ok: false, error: "缺少 LINE 驗證資訊，請重新登入。" }, 401);
  }

  const lineConfig = await getShopLineLoginConfigById(shopId);
  if (!lineConfig.enabled || !lineConfig.liffId) {
    logRejected({ shopId, reason: "liff_not_configured" });
    return json(
      { ok: false, error: "此店家的 LINE LIFF 尚未設定，請聯絡平台管理員。" },
      400,
    );
  }

  const verified = await verifyLineIdToken(idToken, { shopId });
  if (!verified.ok) {
    logRejected({ shopId, reason: verified.reason });
    return json(
      { ok: false, error: verified.error, reason: verified.reason },
      401,
    );
  }
  if (
    accessToken &&
    !(await verifyLineAccessTokenOwner(accessToken, verified.lineUserId, {
      shopId,
    }))
  ) {
    logRejected({ shopId, reason: "access_token_mismatch" });
    return json(
      { ok: false, error: "LINE 登入驗證失敗，請重新登入。", reason: "token_invalid" },
      401,
    );
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return json({ ok: false, error: "系統尚未設定資料庫，請聯絡平台管理員。" }, 500);
  }
  const { data: shopData, error: shopError } = await supabase
    .from("shops")
    .select("id, name, owner_line_user_id, owner_line_name, setup_completed")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shopData) {
    logRejected({ shopId, reason: "shop_not_found" });
    return json({ ok: false, error: "找不到店家資料，請聯絡平台管理員。" }, 404);
  }
  const shop = shopData as {
    id: string;
    name: string | null;
    owner_line_user_id: string | null;
    owner_line_name: string | null;
    setup_completed: boolean | null;
  };

  const ownerLineUserId = String(shop.owner_line_user_id ?? "").trim();
  let isOwner = Boolean(
    ownerLineUserId && ownerLineUserId === verified.lineUserId,
  );
  if (!isOwner) {
    const { data: ownerAdmin, error: ownerAdminError } = await supabase
      .from("shop_admins")
      .select("id")
      .eq("shop_id", shopId)
      .eq("line_user_id", verified.lineUserId)
      .eq("role", "owner")
      .limit(1)
      .maybeSingle();
    isOwner = !ownerAdminError && Boolean(ownerAdmin);
  }
  if (!isOwner) {
    logRejected({
      shopId,
      lineUserId: maskLineUserId(verified.lineUserId),
      reason: "not_owner",
    });
    return json(
      {
        ok: false,
        error: "此 LINE 帳號不是本店店主，請使用開通時的 LINE 帳號。",
        reason: "not_owner",
      },
      403,
    );
  }

  const adminSecret = process.env.ADMIN_SESSION_SECRET?.trim();
  const customerSecret = getCustomerSessionSecret();
  if (!adminSecret || !customerSecret) {
    logRejected({ shopId, reason: "missing_session_secret" });
    return json(
      { ok: false, error: "系統尚未設定登入金鑰，請聯絡平台管理員。" },
      500,
    );
  }

  const customerResult = await resolveLineCustomer(supabase, {
    shopId,
    lineUserId: verified.lineUserId,
    displayName:
      verified.displayName && verified.displayName !== "LINE 會員"
        ? verified.displayName
        : String(shop.owner_line_name ?? "").trim() || "店主",
    pictureUrl: verified.pictureUrl,
  });
  if (!customerResult.ok) {
    logRejected({
      shopId,
      lineUserId: maskLineUserId(verified.lineUserId),
      reason: "customer_resolve_failed",
      code: customerResult.code,
    });
    return json({ ok: false, error: customerResult.error }, 409);
  }
  const customer = customerResult.customer;

  const nextPath = shop.setup_completed === false ? "/admin/setup" : "/admin";
  const contextToken = createAdminContextToken(adminSecret, {
    shopId,
    mode: "owner",
    edit: true,
  });
  const adminToken = createSessionToken(adminSecret, {
    shopId,
    role: "owner",
    customerId: customer.id,
    via: "line",
  });
  const customerToken = createCustomerSessionToken(
    customer.id,
    shopId,
    customerSecret,
  );
  const secure =
    new URL(request.url).protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https";
  const response = NextResponse.json(
    { ok: true, shopId, nextPath, redirectTo: nextPath },
    { headers: NO_STORE_HEADERS },
  );
  response.cookies.set(ADMIN_SESSION_COOKIE, adminToken, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: ADMIN_SESSION_MAX_AGE,
  });
  response.cookies.set(ADMIN_CONTEXT_COOKIE, contextToken, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: ADMIN_CONTEXT_PATH,
    maxAge: ADMIN_CONTEXT_MAX_AGE,
  });
  response.cookies.set(CUSTOMER_SHOP_COOKIE, shopId, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: CUSTOMER_SHOP_COOKIE_MAX_AGE,
  });
  response.cookies.set(CUSTOMER_SESSION_COOKIE, customerToken, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: CUSTOMER_SESSION_MAX_AGE,
  });

  console.info(
    "[liff-owner] owner session created",
    JSON.stringify({
      event: "owner_session_created",
      shopId,
      liffId: lineConfig.liffId,
      lineUserId: maskLineUserId(verified.lineUserId),
      customerId: customer.id,
      displayName: customer.name,
      role: "owner",
      via: "line",
      nextPath,
      result: "ok",
    }),
  );
  return response;
}
