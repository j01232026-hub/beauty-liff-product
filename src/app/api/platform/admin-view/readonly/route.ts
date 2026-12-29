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
    return NextResponse.redirect(new URL("/platform", request.url), 303);
  }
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
