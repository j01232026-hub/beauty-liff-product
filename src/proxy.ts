import { NextResponse, type NextRequest } from "next/server";
import {
  ADMIN_SESSION_COOKIE,
  readSessionTokenPayload,
} from "@/lib/admin-session";
import {
  ADMIN_CONTEXT_COOKIE,
  verifyAdminContextToken,
} from "@/lib/admin-context";
import {
  ADMIN_SHELL_COOKIE,
  ADMIN_SHELL_MAX_AGE,
  ADMIN_SHELL_PATH,
  serializeAdminShellCookie,
} from "@/lib/admin-shell-cookie";
import { buildAdminShellPayload } from "@/lib/admin-shell";
import {
  PLATFORM_LOGIN_PATH,
  PLATFORM_SESSION_COOKIE,
  getPlatformSessionSecret,
  verifyPlatformSessionToken,
} from "@/lib/platform-session";
import {
  CUSTOMER_SHOP_COOKIE,
  CUSTOMER_SHOP_COOKIE_MAX_AGE,
  CUSTOMER_SHOP_HEADER,
  CUSTOMER_SHOP_SOURCE_HEADER,
  normalizeShopIdParam,
} from "@/lib/shop-context-cookie";
import {
  PLATFORM_ROUTE_HEADER,
  isPlatformPath,
} from "@/lib/platform-route";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const method = request.method.toUpperCase();
  const isRead = method === "GET" || method === "HEAD" || method === "OPTIONS";

  // 客人端店家情境：圖文選單連結帶 ?shop=<shopId>，第一次進站寫入 cookie，
  // 之後所有頁面／API／Server Action 由 cookie 延續同一店家，彼此不串資料。
  const shopQuery = normalizeShopIdParam(request.nextUrl.searchParams.get("shop"));
  const shopCookie = normalizeShopIdParam(
    request.cookies.get(CUSTOMER_SHOP_COOKIE)?.value,
  );
  const customerShopId = shopQuery ?? shopCookie ?? null;
  const shopSource = shopQuery ? "query" : shopCookie ? "cookie" : "default";
  const customerRequestHeaders = new Headers(request.headers);
  // 防止外部自行偽造情境 header，一律由 proxy 覆寫
  customerRequestHeaders.delete(CUSTOMER_SHOP_HEADER);
  customerRequestHeaders.delete(CUSTOMER_SHOP_SOURCE_HEADER);
  customerRequestHeaders.delete(PLATFORM_ROUTE_HEADER);
  if (customerShopId) {
    customerRequestHeaders.set(CUSTOMER_SHOP_HEADER, customerShopId);
    customerRequestHeaders.set(CUSTOMER_SHOP_SOURCE_HEADER, shopSource);
  }
  const isHttps =
    request.nextUrl.protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https";
  const nextWithShop = () => {
    const response = NextResponse.next({
      request: { headers: customerRequestHeaders },
    });
    if (shopQuery) {
      response.cookies.set(CUSTOMER_SHOP_COOKIE, shopQuery, {
        httpOnly: true,
        sameSite: "lax",
        secure: isHttps,
        path: "/",
        maxAge: CUSTOMER_SHOP_COOKIE_MAX_AGE,
      });
    }
    return response;
  };

  // 平台最高管理員區（與單店 /admin 分開）
  if (isPlatformPath(pathname)) {
    const platformHeaders = new Headers(request.headers);
    platformHeaders.delete(PLATFORM_ROUTE_HEADER);
    platformHeaders.delete(CUSTOMER_SHOP_HEADER);
    platformHeaders.delete(CUSTOMER_SHOP_SOURCE_HEADER);
    platformHeaders.set(PLATFORM_ROUTE_HEADER, "1");
    const nextPlatform = () =>
      NextResponse.next({ request: { headers: platformHeaders } });
    const platformSecret = getPlatformSessionSecret();
    const platformAuthed =
      !!platformSecret &&
      verifyPlatformSessionToken(
        request.cookies.get(PLATFORM_SESSION_COOKIE)?.value,
        platformSecret,
      );
    if (pathname === PLATFORM_LOGIN_PATH) {
      return platformAuthed
        ? NextResponse.redirect(new URL("/platform", request.url))
        : nextPlatform();
    }
    return platformAuthed
      ? nextPlatform()
      : NextResponse.redirect(new URL(PLATFORM_LOGIN_PATH, request.url));
  }

  // 非 /admin 的客人端頁面、API、Server Action：直接帶著店家情境往下走
  if (pathname !== "/admin" && !pathname.startsWith("/admin/")) {
    return nextWithShop();
  }

  // 單店後台 /admin：不沿用平台固定主題 header（避免外部偽造）
  const adminRequestHeaders = new Headers(request.headers);
  adminRequestHeaders.delete(PLATFORM_ROUTE_HEADER);
  const nextAdmin = () =>
    NextResponse.next({ request: { headers: adminRequestHeaders } });

  const adminSecret = process.env.ADMIN_SESSION_SECRET;
  const adminSession = adminSecret
    ? readSessionTokenPayload(
        request.cookies.get(ADMIN_SESSION_COOKIE)?.value,
        adminSecret,
      )
    : null;
  const adminAuthed = !!adminSession;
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
      : nextAdmin();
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

  // 後台首次 HTML 載入時，以實際管理店家更新 shell cookie，讓根 layout 的
  // 載入畫面（Logo／店名／底色）在首屏就套用正確店家，不先閃公開店家配色。
  if ((method === "GET" || method === "HEAD") && request.headers.get("rsc") !== "1") {
    const response = nextAdmin();
    const targetShopId =
      adminContext?.shopId ?? adminSession?.shopId ?? null;
    await attachAdminShellCookie(response, targetShopId);
    return response;
  }

  return nextAdmin();
}

type ShopShellRow = {
  id?: unknown;
  name?: unknown;
  name_en?: unknown;
  logo_source?: unknown;
  logo_url?: unknown;
  logo_builtin?: unknown;
  theme_color?: unknown;
  accent_color?: unknown;
  background_color?: unknown;
  category_colors?: unknown;
};

async function attachAdminShellCookie(
  response: NextResponse,
  shopId: string | null,
): Promise<void> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceKey) return;
  const restBase = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1`;
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    Accept: "application/json",
  };
  try {
    let targetShopId = shopId;
    if (!targetShopId) {
      const publicRes = await fetch(
        `${restBase}/shops?select=id&is_active=eq.true&order=created_at.asc&limit=1`,
        { headers, cache: "no-store" },
      );
      if (!publicRes.ok) return;
      const publicRows = (await publicRes.json()) as { id?: unknown }[];
      const publicId = publicRows?.[0]?.id;
      targetShopId = typeof publicId === "string" ? publicId : null;
    }
    if (!targetShopId) return;
    const shopRes = await fetch(
      `${restBase}/shops?id=eq.${encodeURIComponent(targetShopId)}&select=id,name,name_en,logo_source,logo_url,logo_builtin,theme_color,accent_color,background_color,category_colors&limit=1`,
      { headers, cache: "no-store" },
    );
    if (!shopRes.ok) return;
    const shopRows = (await shopRes.json()) as ShopShellRow[];
    const row = shopRows?.[0];
    if (!row) return;
    const payload = buildAdminShellPayload({
      shopId: targetShopId,
      name: row.name,
      nameEn: row.name_en,
      logoSource: row.logo_source,
      logoUrl: row.logo_url,
      logoBuiltin: row.logo_builtin,
      themeColor: row.theme_color,
      accentColor: row.accent_color,
      backgroundColor: row.background_color,
      categoryColors: row.category_colors,
    });
    response.cookies.set(ADMIN_SHELL_COOKIE, serializeAdminShellCookie(payload), {
      httpOnly: false,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: ADMIN_SHELL_PATH,
      maxAge: ADMIN_SHELL_MAX_AGE,
    });
  } catch {
    // shell cookie 失敗不影響後台功能，admin layout 仍會覆寫主題
  }
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|logos/|rich-menu/|banners/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|txt|xml|woff2?)$).*)",
  ],
};
