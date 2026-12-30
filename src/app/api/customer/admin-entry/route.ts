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
import { resolveCustomerAdminEntry } from "@/lib/customer-admin";
import { getCurrentCustomer } from "@/lib/customer-session";
import {
  CUSTOMER_SHOP_COOKIE,
  CUSTOMER_SHOP_COOKIE_MAX_AGE,
} from "@/lib/shop-context-cookie";
import { resolveCurrentShop } from "@/lib/shop-settings-server";

function redirectHome() {
  return new NextResponse(null, {
    status: 303,
    headers: { Location: "/", "Cache-Control": "no-store" },
  });
}

export async function GET(request: Request) {
  const resolved = await resolveCurrentShop();
  const shop = resolved.shop;
  const customer = await getCurrentCustomer();
  if (!shop || !customer || customer.shopId !== shop.id) {
    console.warn(
      "[customer/admin-entry] rejected",
      JSON.stringify({
        shopId: shop?.id ?? null,
        customerId: customer?.id ?? null,
        reason: "missing_shop_or_customer",
      }),
    );
    return redirectHome();
  }

  const entry = await resolveCustomerAdminEntry({
    shopId: shop.id,
    customer,
  });
  if (!entry.visible || !entry.role) {
    console.warn(
      "[customer/admin-entry] rejected",
      JSON.stringify({
        shopId: shop.id,
        customerId: customer.id,
        staffId: entry.staffId,
        role: entry.role,
        reason: entry.reason,
      }),
    );
    return redirectHome();
  }

  const secret = process.env.ADMIN_SESSION_SECRET?.trim();
  if (!secret) {
    console.error(
      "[customer/admin-entry] rejected",
      JSON.stringify({
        shopId: shop.id,
        customerId: customer.id,
        reason: "missing_admin_secret",
      }),
    );
    return redirectHome();
  }

  const token = createSessionToken(secret, {
    shopId: shop.id,
    role: entry.role,
    staffId: entry.staffId ?? undefined,
    customerId: customer.id,
    via: "line",
  });
  const contextToken = createAdminContextToken(secret, {
    shopId: shop.id,
    mode: "owner",
    edit: true,
  });
  const secure =
    new URL(request.url).protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https";
  const response = new NextResponse(null, {
    status: 303,
    headers: { Location: "/admin", "Cache-Control": "no-store" },
  });
  response.cookies.set(ADMIN_SESSION_COOKIE, token, {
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
  response.cookies.set(CUSTOMER_SHOP_COOKIE, shop.id, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: CUSTOMER_SHOP_COOKIE_MAX_AGE,
  });
  console.info(
    "[customer/admin-entry] entered",
    JSON.stringify({
      shopId: shop.id,
      customerId: customer.id,
      staffId: entry.staffId,
      role: entry.role,
      features: entry.role === "staff" ? entry.features : null,
      result: "ok",
    }),
  );
  return response;
}
