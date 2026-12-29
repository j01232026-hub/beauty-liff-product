import { NextResponse } from "next/server";
import {
  getCustomerSessionSecret,
  setCustomerSessionCookie,
  verifyLinePendingToken,
} from "@/lib/customer-session";
import { LINE_LOGIN_DISABLED_MESSAGE } from "@/lib/line-config";
import { getCurrentShopLineLoginConfig } from "@/lib/shop-line-config";
import {
  countShopCustomers,
  isValidCustomerPhone,
  loadActiveShop,
  normalizeCustomerPhone,
  resolveLineCustomer,
} from "@/lib/line-auth-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export const instant = false;

export async function POST(request: Request) {
  try {
    return await handlePost(request);
  } catch (error) {
    console.error("[line-auth] complete handler failed", error);
    return NextResponse.json(
      {
        ok: false,
        code: "system_error",
        error: "完成 LINE 綁定時發生錯誤，請稍後再試。",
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

  const body = (await request.json().catch(() => ({}))) as {
    pendingToken?: unknown;
    phone?: unknown;
  };
  const pending = verifyLinePendingToken(
    String(body.pendingToken ?? ""),
    secret,
  );
  if (!pending) {
    return NextResponse.json(
      { ok: false, code: "expired", error: "登入授權已過期，請重新使用 LINE 登入。" },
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
  if (!shop || shop.id !== pending.sid) {
    return NextResponse.json(
      { ok: false, code: "system_error", error: "找不到店家資料。" },
      { status: 500 },
    );
  }

  const resolved = await resolveLineCustomer(supabase, {
    shopId: shop.id,
    lineUserId: pending.uid,
    displayName: pending.name,
    pictureUrl: pending.picture,
    phone,
  });
  if (!resolved.ok) {
    console.warn("[line-auth] complete resolve_failed", {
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
    console.error("[line-auth] complete session cookie not set");
    return NextResponse.json(
      { ok: false, code: "line_not_configured", error: "LINE 登入尚未設定，請稍後再試。" },
      { status: 503 },
    );
  }
  const shopCustomerCount = await countShopCustomers(supabase, shop.id);
  console.info("[line-auth] complete session_created", {
    shopId: shop.id,
    shopName: shop.name,
    customerId: resolved.customer.id,
    customerShopId: resolved.customer.shopId,
    lineUserId: pending.uid,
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
