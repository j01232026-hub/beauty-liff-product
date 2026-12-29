import { NextResponse } from "next/server";
import {
  createLinePendingToken,
  getCustomerSessionSecret,
  setCustomerSessionCookie,
} from "@/lib/customer-session";
import { LINE_LOGIN_DISABLED_MESSAGE } from "@/lib/line-config";
import { getCurrentShopLineLoginConfig } from "@/lib/shop-line-config";
import {
  countShopCustomers,
  findBoundLineCustomer,
  isValidCustomerPhone,
  loadActiveShop,
  normalizeCustomerPhone,
  resolveLineCustomer,
  verifyLineIdToken,
} from "@/lib/line-auth-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export const instant = false;

type Body = {
  idToken?: unknown;
  phone?: unknown;
};

export async function POST(request: Request) {
  try {
    return await handlePost(request);
  } catch (error) {
    console.error("[line-auth] login handler failed", error);
    return NextResponse.json(
      {
        ok: false,
        code: "system_error",
        error: "LINE 登入服務暫時無法使用，請稍後再試。",
      },
      { status: 500 },
    );
  }
}

async function handlePost(request: Request) {
  const config = await getCurrentShopLineLoginConfig();
  if (!config.enabled) {
    return NextResponse.json(
      { ok: false, code: "line_not_configured", error: LINE_LOGIN_DISABLED_MESSAGE },
      { status: 503 },
    );
  }
  const secret = getCustomerSessionSecret();
  if (!secret) {
    return NextResponse.json(
      { ok: false, code: "line_not_configured", error: "LINE 登入尚未設定，請稍後再試。" },
      { status: 503 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as Body;
  console.info("[line-auth] login request", {
    hasIdToken: typeof body.idToken === "string" && body.idToken.length > 0,
    phoneProvided: Boolean(String(body.phone ?? "").trim()),
  });
  const verified = await verifyLineIdToken(String(body.idToken ?? ""));
  if (!verified.ok) {
    return NextResponse.json(
      { ok: false, code: "verify_failed", error: verified.error },
      { status: 401 },
    );
  }

  const phoneRaw = String(body.phone ?? "").trim();
  let phone: string | null = null;
  if (phoneRaw) {
    const normalized = normalizeCustomerPhone(phoneRaw);
    if (!isValidCustomerPhone(normalized)) {
      return NextResponse.json(
        { ok: false, code: "invalid_phone", error: "手機格式不正確，請輸入例如 0912345678。" },
        { status: 400 },
      );
    }
    phone = normalized;
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json(
      { ok: false, code: "system_error", error: "系統尚未完成設定，請稍後再試。" },
      { status: 503 },
    );
  }
  const shop = await loadActiveShop(supabase);
  if (!shop) {
    console.error("[line-auth] active shop not found");
    return NextResponse.json(
      { ok: false, code: "system_error", error: "找不到店家資料。" },
      { status: 500 },
    );
  }

  // 已綁定就直接建立 session，不必再問手機
  const alreadyBound = await findBoundLineCustomer(
    supabase,
    shop.id,
    verified.lineUserId,
  );
  if (alreadyBound) {
    const cookieSet = await setCustomerSessionCookie(alreadyBound.id, shop.id);
    if (!cookieSet) {
      console.error("[line-auth] session cookie not set (alreadyBound)");
      return NextResponse.json(
        { ok: false, code: "line_not_configured", error: "LINE 登入尚未設定，請稍後再試。" },
        { status: 503 },
      );
    }
    const shopCustomerCount = await countShopCustomers(supabase, shop.id);
    console.info("[line-auth] stage=bound_existing", {
      shopId: shop.id,
      shopName: shop.name,
      customerId: alreadyBound.id,
      customerShopId: alreadyBound.shopId,
      lineUserId: verified.lineUserId,
      shopCustomerCount,
      needsPhone: !alreadyBound.phone,
    });
    return NextResponse.json({
      ok: true,
      connected: true,
      needsPhone: !alreadyBound.phone,
      customer: {
        name: alreadyBound.name,
        phone: alreadyBound.phone,
        pictureUrl: alreadyBound.linePictureUrl,
      },
    });
  }

  // 尚未綁定且未帶手機：不先建立空客人，回傳暫存授權請客人補手機再完成綁定
  if (!phone) {
    console.info("[line-auth] stage=pending_phone", {
      shopId: shop.id,
      shopName: shop.name,
      lineUserId: verified.lineUserId,
    });
    const pendingToken = createLinePendingToken(
      {
        shopId: shop.id,
        lineUserId: verified.lineUserId,
        displayName: verified.displayName,
        pictureUrl: verified.pictureUrl,
      },
      secret,
    );
    return NextResponse.json({
      ok: true,
      connected: false,
      needsPhone: true,
      pendingToken,
    });
  }

  const resolved = await resolveLineCustomer(supabase, {
    shopId: shop.id,
    lineUserId: verified.lineUserId,
    displayName: verified.displayName,
    pictureUrl: verified.pictureUrl,
    phone,
  });
  if (!resolved.ok) {
    console.warn("[line-auth] stage=resolve_failed", {
      code: resolved.code,
    });
    return NextResponse.json(
      { ok: false, code: resolved.code, error: resolved.error },
      { status: resolved.code === "conflict" ? 409 : 500 },
    );
  }
  const cookieSet = await setCustomerSessionCookie(
    resolved.customer.id,
    shop.id,
  );
  if (!cookieSet) {
    console.error("[line-auth] session cookie not set (resolved)");
    return NextResponse.json(
      { ok: false, code: "line_not_configured", error: "LINE 登入尚未設定，請稍後再試。" },
      { status: 503 },
    );
  }
  const shopCustomerCount = await countShopCustomers(supabase, shop.id);
  console.info("[line-auth] stage=session_created", {
    shopId: shop.id,
    shopName: shop.name,
    customerId: resolved.customer.id,
    customerShopId: resolved.customer.shopId,
    lineUserId: verified.lineUserId,
    shopCustomerCount,
    needsPhone: resolved.needsPhone,
  });
  return NextResponse.json({
    ok: true,
    connected: true,
    needsPhone: resolved.needsPhone,
    customer: {
      name: resolved.customer.name,
      phone: resolved.customer.phone,
      pictureUrl: resolved.customer.linePictureUrl,
    },
  });
}
