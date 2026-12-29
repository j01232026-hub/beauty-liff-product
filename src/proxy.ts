import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_SESSION_COOKIE, verifySessionToken } from "@/lib/admin-session";
import {
  ADMIN_CONTEXT_COOKIE,
  verifyAdminContextToken,
} from "@/lib/admin-context";
import {
  PLATFORM_LOGIN_PATH,
  PLATFORM_SESSION_COOKIE,
  getPlatformSessionSecret,
  verifyPlatformSessionToken,
} from "@/lib/platform-session";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const method = request.method.toUpperCase();
  const isRead = method === "GET" || method === "HEAD" || method === "OPTIONS";

  // 平台最高管理員區（與單店 /admin 分開）
  if (pathname === PLATFORM_LOGIN_PATH) {
    const platformSecret = getPlatformSessionSecret();
    const platformAuthed =
      !!platformSecret &&
      verifyPlatformSessionToken(
        request.cookies.get(PLATFORM_SESSION_COOKIE)?.value,
        platformSecret,
      );
    return platformAuthed
      ? NextResponse.redirect(new URL("/platform", request.url))
      : NextResponse.next();
  }
  if (pathname === "/platform" || pathname.startsWith("/platform/")) {
    const platformSecret = getPlatformSessionSecret();
    const platformAuthed =
      !!platformSecret &&
      verifyPlatformSessionToken(
        request.cookies.get(PLATFORM_SESSION_COOKIE)?.value,
        platformSecret,
      );
    return platformAuthed
      ? NextResponse.next()
      : NextResponse.redirect(new URL(PLATFORM_LOGIN_PATH, request.url));
  }

  // 單店後台 /admin
  const adminSecret = process.env.ADMIN_SESSION_SECRET;
  const adminAuthed =
    !!adminSecret &&
    verifySessionToken(
      request.cookies.get(ADMIN_SESSION_COOKIE)?.value,
      adminSecret,
    );
  const adminContext = adminSecret
    ? verifyAdminContextToken(
        request.cookies.get(ADMIN_CONTEXT_COOKIE)?.value,
        adminSecret,
      )
    : null;
  const platformSecret = getPlatformSessionSecret();
  const platformAuthed =
    !!platformSecret &&
    verifyPlatformSessionToken(
      request.cookies.get(PLATFORM_SESSION_COOKIE)?.value,
      platformSecret,
    );
  const platformView =
    !!adminContext &&
    adminContext.mode === "platform" &&
    platformAuthed;

  if (pathname === "/admin/login") {
    return adminAuthed
      ? NextResponse.redirect(new URL("/admin", request.url))
      : NextResponse.next();
  }

  if (!adminAuthed && !platformView) {
    return NextResponse.redirect(new URL("/admin/login", request.url));
  }

  // 平台最高管理員進別店後台預設唯讀；未啟用編輯前擋下所有寫入請求
  if (platformView && !adminContext?.edit && !isRead) {
    return NextResponse.json(
      { ok: false, error: "目前為平台唯讀檢視，請先啟用編輯。" },
      { status: 403 },
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/admin",
    "/admin/:path*",
    "/platform",
    "/platform/:path*",
  ],
};
