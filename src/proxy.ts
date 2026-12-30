import { NextResponse, type NextRequest } from "next/server";
import {
  ADMIN_SESSION_COOKIE,
  readSessionTokenPayload,
} from "@/lib/admin-session";
import {
  ADMIN_CONTEXT_COOKIE,
  ADMIN_CONTEXT_MAX_AGE,
  ADMIN_CONTEXT_PATH,
  LEGACY_ADMIN_CONTEXT_COOKIE,
  LEGACY_ADMIN_CONTEXT_PATH,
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
  ADMIN_ROUTE_HEADER,
  ADMIN_SHOP_HEADER,
  PLATFORM_ROUTE_HEADER,
  REQUEST_PATH_HEADER,
  isAdminApiPath,
  isAdminPagePath,
  isPlatformPath,
} from "@/lib/platform-route";


export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const method = request.method.toUpperCase();
  const isRead = method === "GET" || method === "HEAD" || method === "OPTIONS";

  const sanitizeHeaders = () => {
    const headers = new Headers(request.headers);
    // 防止外部自行偽造情境 header，一律由 proxy 覆寫
    headers.delete(CUSTOMER_SHOP_HEADER);
    headers.delete(CUSTOMER_SHOP_SOURCE_HEADER);
    headers.delete(PLATFORM_ROUTE_HEADER);
    headers.delete(ADMIN_ROUTE_HEADER);
    headers.delete(ADMIN_SHOP_HEADER);
    headers.delete(REQUEST_PATH_HEADER);
    return headers;
  };

  // 客人端店家情境：圖文選單連結帶 ?shop=<shopId>，第一次進站寫入 cookie，
  // 之後所有頁面／API／Server Action 由 cookie 延續同一店家，彼此不串資料。
  const rawShopQuery = (
    request.nextUrl.searchParams.get("shop") ?? ""
  )
    .trim()
    .slice(0, 128);
  const shopQuery = normalizeShopIdParam(rawShopQuery);
  const invalidShopQuery = rawShopQuery && !shopQuery ? rawShopQuery : null;
  const rawShopCookie = (
    request.cookies.get(CUSTOMER_SHOP_COOKIE)?.value ?? ""
  )
    .trim()
    .slice(0, 128);
  const shopCookie = normalizeShopIdParam(rawShopCookie);
  const invalidShopCookie = rawShopCookie && !shopCookie ? rawShopCookie : null;
  // 無效的 ?shop=／cookie 必須保留為無效情境，不能退回其他店家或公開預設店家
  const customerShopId =
    shopQuery ?? invalidShopQuery ?? shopCookie ?? invalidShopCookie ?? null;
  const shopSource = rawShopQuery
    ? "query"
    : rawShopCookie
      ? "cookie"
      : "default";
  const customerRequestHeaders = sanitizeHeaders();
  customerRequestHeaders.set(REQUEST_PATH_HEADER, pathname);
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
    if (rawShopQuery) {
      // 有效 shop 寫入正規化值；無效值也寫入，讓後續 client fetch 持續維持無效情境
      response.cookies.set(CUSTOMER_SHOP_COOKIE, shopQuery ?? rawShopQuery, {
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
    const platformHeaders = sanitizeHeaders();
    platformHeaders.set(PLATFORM_ROUTE_HEADER, "1");
    platformHeaders.set(REQUEST_PATH_HEADER, pathname);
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

  const adminSecret = process.env.ADMIN_SESSION_SECRET;
  const adminSession = adminSecret
    ? readSessionTokenPayload(
        request.cookies.get(ADMIN_SESSION_COOKIE)?.value,
        adminSecret,
      )
    : null;
  const adminAuthed = !!adminSession;
  const adminContextRaw =
    request.cookies.get(ADMIN_CONTEXT_COOKIE)?.value ??
    request.cookies.get(LEGACY_ADMIN_CONTEXT_COOKIE)?.value;
  const adminContext = adminSecret
    ? verifyAdminContextToken(adminContextRaw, adminSecret)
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
  const resolvedAdminShopId = platformView
    ? adminContext.shopId
    : (adminSession?.shopId ??
      (adminSession && adminContext?.mode === "owner"
        ? adminContext.shopId
        : null));

  // /api/admin/*：與後台頁面同一套已驗證店家情境（admin context path=/ 後，
  // API 請求也會帶到同一個簽章 cookie；不再落到客人端預設店家）。
  if (isAdminApiPath(pathname)) {
    if (platformView && !adminContext?.edit && !isRead) {
      return NextResponse.json(
        { ok: false, error: "目前為平台唯讀檢視，請先啟用編輯。" },
        { status: 403 },
      );
    }
    const adminApiHeaders = sanitizeHeaders();
    adminApiHeaders.set(REQUEST_PATH_HEADER, pathname);
    if (resolvedAdminShopId) {
      adminApiHeaders.set(ADMIN_SHOP_HEADER, resolvedAdminShopId);
    }
    return NextResponse.next({ request: { headers: adminApiHeaders } });
  }

  // 非 /admin、/api/admin 的客人端頁面、API、Server Action：帶著店家情境往下走
  if (!isAdminPagePath(pathname)) {
    return nextWithShop();
  }

  // 單店後台 /admin：帶入已驗證的管理店家 header，讓根 layout 首屏即使用正確店家，
  // 不再先渲染公開預設店家造成表頭／載入頁閃錯店。
  const adminRequestHeaders = sanitizeHeaders();
  adminRequestHeaders.set(REQUEST_PATH_HEADER, pathname);
  adminRequestHeaders.set(ADMIN_ROUTE_HEADER, "1");
  if (resolvedAdminShopId) {
    adminRequestHeaders.set(ADMIN_SHOP_HEADER, resolvedAdminShopId);
  }
  const nextAdmin = () =>
    NextResponse.next({ request: { headers: adminRequestHeaders } });

  const migrateAdminContextCookie = (response: NextResponse) => {
    if (!adminContextRaw || !adminContext) return;
    response.cookies.set(LEGACY_ADMIN_CONTEXT_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: LEGACY_ADMIN_CONTEXT_PATH,
      maxAge: 0,
    });
    response.cookies.set(ADMIN_CONTEXT_COOKIE, adminContextRaw, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: ADMIN_CONTEXT_PATH,
      maxAge: ADMIN_CONTEXT_MAX_AGE,
    });
  };

  if (pathname === "/admin/login") {
    if (adminAuthed) {
      return NextResponse.redirect(new URL("/admin", request.url));
    }
    const response = nextAdmin();
    // 登入頁不再套用任何殘留店家 shell，避免顯示上一個店家的配色與載入畫面
    response.cookies.set(ADMIN_SHELL_COOKIE, "", {
      httpOnly: false,
      sameSite: "lax",
      secure: isHttps,
      path: ADMIN_SHELL_PATH,
      maxAge: 0,
    });
    migrateAdminContextCookie(response);
    return response;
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
    await attachAdminShellCookie(response, resolvedAdminShopId);
    migrateAdminContextCookie(response);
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
    // 沒有已驗證的管理店家時不猜測、不回退最早店家；清掉舊 shell 以免顯示錯店。
    if (!shopId) {
      response.cookies.set(ADMIN_SHELL_COOKIE, "", {
        httpOnly: false,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: ADMIN_SHELL_PATH,
        maxAge: 0,
      });
      return;
    }
    const targetShopId = shopId;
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
