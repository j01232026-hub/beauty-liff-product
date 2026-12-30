import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  ADMIN_CONTEXT_COOKIE,
  ADMIN_CONTEXT_MAX_AGE,
  ADMIN_CONTEXT_PATH,
  LEGACY_ADMIN_CONTEXT_COOKIE,
  createAdminContextToken,
  verifyAdminContextToken,
} from "@/lib/admin-context";
import { isPlatformAuthenticated } from "@/lib/platform-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  if (!(await isPlatformAuthenticated())) {
    return NextResponse.redirect(new URL("/platform/login", request.url), 303);
  }
  const secret = process.env.ADMIN_SESSION_SECRET?.trim();
  const store = await cookies();
  const context = secret
    ? verifyAdminContextToken(
        store.get(ADMIN_CONTEXT_COOKIE)?.value ??
          store.get(LEGACY_ADMIN_CONTEXT_COOKIE)?.value,
        secret,
      )
    : null;
  if (!secret || !context || context.mode !== "platform") {
    console.warn(
      "[platform/admin-view] rejected",
      JSON.stringify({
        action: "edit_toggle",
        edit: false,
        shopId: context?.shopId ?? null,
        reason: "invalid_platform_context",
      }),
    );
    return NextResponse.redirect(new URL("/platform", request.url), 303);
  }
  const supabase = getSupabaseAdmin();
  const { data: targetShop } = supabase
    ? await supabase
        .from("shops")
        .select("id")
        .eq("id", context.shopId)
        .maybeSingle()
    : { data: null };
  if (!supabase || !targetShop) {
    console.warn(
      "[platform/admin-view] rejected",
      JSON.stringify({
        action: "edit_toggle",
        edit: false,
        shopId: context.shopId,
        reason: !supabase ? "missing_supabase" : "shop_not_found",
      }),
    );
    return NextResponse.redirect(new URL("/platform?error=shop", request.url), 303);
  }
  console.info(
    "[platform/admin-view]",
    JSON.stringify({
      action: "edit_toggle",
      shopId: context.shopId,
      editable: false,
      result: "ok",
    }),
  );
  const response = NextResponse.redirect(new URL("/admin", request.url), 303);
  response.cookies.set(
    ADMIN_CONTEXT_COOKIE,
    createAdminContextToken(secret, {
      shopId: context.shopId,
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
  return response;
}
