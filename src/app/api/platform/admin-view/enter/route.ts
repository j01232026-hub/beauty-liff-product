import { NextResponse } from "next/server";
import {
  ADMIN_CONTEXT_MAX_AGE,
  ADMIN_CONTEXT_COOKIE,
  ADMIN_CONTEXT_PATH,
  LEGACY_ADMIN_CONTEXT_COOKIE,
  LEGACY_ADMIN_CONTEXT_PATH,
  createAdminContextToken,
} from "@/lib/admin-context";
import { isPlatformAuthenticated } from "@/lib/platform-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  if (!(await isPlatformAuthenticated())) {
    return NextResponse.redirect(new URL("/platform/login", request.url), 303);
  }
  const secret = process.env.ADMIN_SESSION_SECRET?.trim();
  if (!secret) {
    return NextResponse.redirect(new URL("/platform?error=config", request.url), 303);
  }
  const formData = await request.formData();
  const shopId = String(formData.get("shopId") ?? "").trim();
  const supabase = getSupabaseAdmin();
  if (!shopId || !supabase) {
    console.warn(
      "[platform/admin-view] rejected",
      JSON.stringify({
        action: "enter",
        shopId: shopId || null,
        reason: !shopId ? "missing_shop_id" : "missing_supabase",
      }),
    );
    return NextResponse.redirect(new URL("/platform?error=shop", request.url), 303);
  }
  const { data: shop } = await supabase
    .from("shops")
    .select("id, name")
    .eq("id", shopId)
    .maybeSingle();
  if (!shop) {
    console.warn(
      "[platform/admin-view] rejected",
      JSON.stringify({
        action: "enter",
        shopId,
        reason: "shop_not_found",
      }),
    );
    return NextResponse.redirect(new URL("/platform?error=shop", request.url), 303);
  }
  console.info(
    "[platform/admin-view]",
    JSON.stringify({
      action: "enter",
      shopId,
      shopName: shop.name,
      editable: false,
      result: "ok",
    }),
  );

  const response = NextResponse.redirect(new URL("/admin", request.url), 303);
  response.cookies.set(
    ADMIN_CONTEXT_COOKIE,
    createAdminContextToken(secret, {
      shopId,
      mode: "platform",
      edit: false,
    }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: ADMIN_CONTEXT_PATH,
      maxAge: ADMIN_CONTEXT_MAX_AGE,
    },
  );
  response.cookies.set(LEGACY_ADMIN_CONTEXT_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: LEGACY_ADMIN_CONTEXT_PATH,
    maxAge: 0,
  });
  return response;
}
