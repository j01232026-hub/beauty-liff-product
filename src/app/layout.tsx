import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense, type CSSProperties } from "react";
import { getCurrentCustomer } from "@/lib/customer-session";
import {
  ADMIN_ROUTE_HEADER,
  ADMIN_SHOP_HEADER,
  PLATFORM_ROUTE_HEADER,
} from "@/lib/platform-route";
import { LINE_LOGIN_DISABLED_MESSAGE } from "@/lib/line-config";
import { getCurrentShopLineLoginConfig } from "@/lib/shop-line-config";
import { resolveShopLogoUrl } from "@/lib/shop-logo";
import {
  getCurrentShopSettings,
  getShopSettingsById,
} from "@/lib/shop-settings-server";
import { buildThemeCssVars } from "@/lib/theme";
import GlobalLoadingProvider from "@/components/global-loading";
import LineAuthProvider from "@/components/line-auth-provider";
import RouteFeedback from "./route-feedback";
import "./globals.css";

// 根 layout 需依客人端 ?shop=／cookie 解析目前店家（載入頁、主題、Logo 與 metadata
// 都要同步），因此允許 blocking dynamic render。
export const instant = false;

// 後台首屏：在第一次繪製前同步套用目前管理店家的 shell cookie（主題底色、標題），
// 避免重新整理時先閃公開店家的奶茶色底。
const ROOT_BOOT_SCRIPT = String.raw`(function(){try{var r=document.documentElement;if(location.pathname.indexOf('/admin')===0){r.setAttribute('data-admin-route','1');var m=document.cookie.match(/(?:^|;\s*)nuna_admin_shell=([^;]+)/);if(m){var s=JSON.parse(decodeURIComponent(m[1]));if(s&&s.themeVars){for(var k in s.themeVars){if(Object.prototype.hasOwnProperty.call(s.themeVars,k)&&/^#[0-9a-fA-F]{6}$/.test(s.themeVars[k])){r.style.setProperty(k,s.themeVars[k]);}}}if(s&&typeof s.bg==='string'&&/^#[0-9a-fA-F]{6}$/.test(s.bg)){r.style.backgroundColor=s.bg;var st=document.createElement('style');st.id='admin-shell-theme';st.textContent='html[data-admin-route="1"],html[data-admin-route="1"] body{background-color:'+s.bg+'!important}';document.head.appendChild(st);}if(s&&typeof s.title==='string'&&s.title){document.title=s.title;}window.__adminShell=s;}}if(sessionStorage.getItem('route_progress_pending')){r.classList.add('route-enter');r.setAttribute('data-skip-initial-loading','1')}}catch(e){}})();`;

// 後台首屏：同步把載入畫面的 Logo／店名換成目前管理店家（頭像載入完成才淡入，失敗退回字首）。
const SYSTEM_LOADING_SCRIPT = String.raw`(function(){var el=document.getElementById('system-loading');if(!el)return;if(document.documentElement.getAttribute('data-skip-initial-loading')==='1')return;var sh=window.__adminShell;if(sh){try{if(typeof sh.name==='string'&&sh.name){el.setAttribute('aria-label',sh.name+' 載入中');var se=el.querySelector('.system-loading__shop');if(se)se.textContent=sh.name;}if(typeof sh.title==='string'&&sh.title){document.title=sh.title;}var logo=el.querySelector('[data-system-loading-logo]');if(logo){logo.setAttribute('data-loaded','0');logo.setAttribute('data-failed',sh.logoUrl?'0':'1');logo.textContent='';var fb=document.createElement('span');fb.className='system-loading__logo-fallback system-loading__serif';fb.setAttribute('aria-hidden','true');fb.textContent=sh.firstChar||'店';if(sh.logoUrl){var img=document.createElement('img');img.className='system-loading__logo-image';img.alt='';img.decoding='async';img.onload=function(){logo.setAttribute('data-loaded','1');};img.onerror=function(){logo.setAttribute('data-failed','1');logo.setAttribute('data-loaded','0');};img.src=sh.logoUrl;logo.appendChild(img);}logo.appendChild(fb);}}catch(e){}}if(!window.__systemLoadingShownAt)window.__systemLoadingShownAt=Date.now();window.setTimeout(function(){var node=document.getElementById('system-loading');if(!node)return;if(node.getAttribute('data-react-managed')==='1')return;if(node.getAttribute('data-visible')==='0')return;node.classList.add('system-loading-fallback-hidden');node.setAttribute('data-visible','0');node.setAttribute('aria-hidden','true');if(!document.getElementById('system-loading-fallback-error')){var err=document.createElement('div');err.id='system-loading-fallback-error';err.className='system-loading-fallback-error';err.setAttribute('role','alert');err.textContent='載入時間較長，請檢查網路後重新整理。';document.body.appendChild(err);}},8000);})();`;

function displayName(shop: { name: string; nameEn: string } | null): string {
  if (!shop) return "線上服務";
  return [shop.name, shop.nameEn].filter(Boolean).join(" ");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildLoadingCriticalCss(
  background: string,
  brand: string,
  accent: string,
): string {
  return `
html{background-color:${background}}
body{margin:0;background-color:${background}}
#system-loading{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:24px 16px calc(24px + env(safe-area-inset-bottom,0px));background-color:var(--bg,${background});color:var(--ink,${brand});opacity:1;visibility:visible;transition:opacity 220ms ease,visibility 220ms ease;box-sizing:border-box}
#system-loading[data-visible="0"]{opacity:0;visibility:hidden;pointer-events:none}
html[data-skip-initial-loading="1"] #system-loading{display:none!important}
.system-loading-fallback-hidden{opacity:0!important;visibility:hidden!important;pointer-events:none!important}
.system-loading__center{display:flex;flex-direction:column;align-items:center;gap:14px;width:100%;max-width:320px;text-align:center}
.system-loading__logo{flex:0 0 auto;position:relative;width:96px;height:96px;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;overflow:hidden;background-color:#fff;border:1px solid var(--line,color-mix(in srgb,${accent} 47%,${background}));box-shadow:0 4px 16px color-mix(in srgb,${brand} 10%,transparent);box-sizing:border-box}
.system-loading__logo-image{position:relative;z-index:2;display:block;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity 180ms ease}
.system-loading__logo[data-loaded="1"] .system-loading__logo-image{opacity:1}
.system-loading__logo-fallback{position:absolute;inset:0;z-index:1;display:inline-flex;align-items:center;justify-content:center;background-color:var(--brand,${brand});color:#fff;font-size:38px;font-weight:600;line-height:1}
.system-loading__logo[data-loaded="1"] .system-loading__logo-fallback{display:none}
.system-loading__logo[data-failed="1"] .system-loading__logo-image{display:none}
.system-loading__logo[data-failed="1"] .system-loading__logo-fallback{display:inline-flex}
.system-loading__serif{font-family:"Noto Serif TC","Songti TC","STSong","PMingLiU",Georgia,"Times New Roman",serif}
.system-loading__shop{margin:0;font-size:24px;font-weight:600;letter-spacing:.06em;line-height:1.4;color:var(--brand,${brand});word-break:break-word}
.system-loading__admin{display:none;margin:-8px 0 0;font-size:13px;line-height:1.5;letter-spacing:.14em;color:var(--ink-soft,color-mix(in srgb,${brand} 76%,${background}))}
html[data-admin-route="1"] #system-loading .system-loading__admin{display:block}
.system-loading__dots{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:20px;margin-top:2px}
.system-loading__dots span{width:7px;height:7px;border-radius:50%;background-color:var(--brand,${brand});opacity:.3;animation:systemLoadingBreath 1.2s ease-in-out infinite}
.system-loading__dots span:nth-child(2){animation-delay:160ms}
.system-loading__dots span:nth-child(3){animation-delay:320ms}
@keyframes systemLoadingBreath{0%,80%,100%{opacity:.3;transform:scale(.85)}40%{opacity:1;transform:scale(1)}}
.system-loading-error,.system-loading-fallback-error{position:fixed;left:50%;bottom:calc(24px + env(safe-area-inset-bottom,0px));z-index:10001;transform:translateX(-50%);display:flex;align-items:center;gap:10px;width:max-content;max-width:min(92vw,440px);padding:12px 12px 12px 16px;background-color:#fff;color:#8f4038;border:1px solid #efd3cf;border-radius:16px;box-shadow:0 8px 24px rgba(0,0,0,.14);font-size:14px;line-height:1.55;box-sizing:border-box}
.system-loading-error__close{flex:0 0 auto;width:32px;height:32px;display:inline-flex;align-items:center;justify-content:center;border:none;border-radius:50%;background:transparent;color:#8f4038;font-size:20px;line-height:1;cursor:pointer}
@media (prefers-reduced-motion:reduce){#system-loading,.system-loading__logo-image{transition:none}.system-loading__dots span{animation:none;opacity:.65;transform:none}}
`.trim();
}

function buildLoadingInnerHtml(
  shopName: string,
  logoUrl: string,
  firstChar: string,
): string {
  const escapedName = escapeHtml(shopName);
  const escapedChar = escapeHtml(firstChar);
  const imageHtml = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" alt="" class="system-loading__logo-image" decoding="async" onload="this.parentNode&&this.parentNode.setAttribute('data-loaded','1')" onerror="this.parentNode&&(this.parentNode.setAttribute('data-failed','1'),this.parentNode.setAttribute('data-loaded','0'))">`
    : "";
  return `<div class="system-loading__center"><span class="system-loading__logo" data-system-loading-logo data-loaded="0" data-failed="${logoUrl ? "0" : "1"}">${imageHtml}<span class="system-loading__logo-fallback system-loading__serif" aria-hidden="true">${escapedChar}</span></span><p class="system-loading__shop system-loading__serif">${escapedName}</p><p class="system-loading__admin">管理後台</p><div class="system-loading__dots" aria-hidden="true"><span></span><span></span><span></span></div></div>`;
}

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  if (requestHeaders.get(PLATFORM_ROUTE_HEADER) === "1") {
    return {
      title: "美業通mini平台管理",
      description: "美業通mini平台管理",
    };
  }
  if (requestHeaders.get(ADMIN_ROUTE_HEADER) === "1") {
    const adminShopId = requestHeaders.get(ADMIN_SHOP_HEADER)?.trim() || "";
    const adminShop = adminShopId
      ? await getShopSettingsById(adminShopId)
      : null;
    return {
      title: adminShop ? `${displayName(adminShop)} 管理後台` : "管理後台",
      description: adminShop
        ? `${displayName(adminShop)} 管理後台`
        : "管理後台",
    };
  }
  const shop = await getCurrentShopSettings();
  return {
    title: displayName(shop),
    description: shop ? `${displayName(shop)} 線上服務瀏覽` : "線上服務瀏覽",
  };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const requestHeaders = await headers();
  const isPlatformRoute = requestHeaders.get(PLATFORM_ROUTE_HEADER) === "1";
  const isAdminRoute = requestHeaders.get(ADMIN_ROUTE_HEADER) === "1";
  const adminShopId = requestHeaders.get(ADMIN_SHOP_HEADER)?.trim() || "";
  // 平台固定品牌色；後台只依 proxy 注入的已驗證管理店家，不讀公開預設店家。
  const shop = isPlatformRoute
    ? null
    : isAdminRoute
      ? adminShopId
        ? await getShopSettingsById(adminShopId)
        : null
      : await getCurrentShopSettings();
  const loadingShopName = isPlatformRoute
    ? "美業通mini平台管理"
    : isAdminRoute && !shop
      ? "管理後台"
      : shop?.name?.trim() || "線上服務";
  const loadingFirstChar = isPlatformRoute
    ? "美"
    : Array.from(loadingShopName)[0] ?? "店";
  const loadingLogoUrl =
    !isPlatformRoute && shop
      ? resolveShopLogoUrl({
          source: shop.logoSource,
          customUrl: shop.logoUrl,
          builtinCode: shop.logoBuiltin,
        })
      : "";
  // 平台管理區固定使用美業通 mini 品牌色（奶茶可可），不讀目前店家配色
  const themeVars = buildThemeCssVars(
    !isPlatformRoute && shop
      ? {
          primary: shop.themeColor,
          secondary: shop.accentColor,
          background: shop.backgroundColor,
          categoryColors: shop.categoryColors,
        }
      : null,
  );
  const loadingBackground = themeVars["--bg"] ?? "#faf6f2";
  const loadingBrand = themeVars["--brand"] ?? "#4a372f";
  const loadingAccent = themeVars["--brand-soft"] ?? "#c48f88";
  const loadingCriticalCss = buildLoadingCriticalCss(
    loadingBackground,
    loadingBrand,
    loadingAccent,
  );
  const loadingInnerHtml = buildLoadingInnerHtml(
    loadingShopName,
    loadingLogoUrl,
    loadingFirstChar,
  );

  return (
    <html
      lang="zh-Hant"
      data-shop-id={isPlatformRoute ? "" : shop?.id ?? ""}
      data-platform-route={isPlatformRoute ? "1" : undefined}
      data-admin-route={isAdminRoute ? "1" : undefined}
      suppressHydrationWarning
      style={
        {
          ...themeVars,
          backgroundColor: "var(--bg)",
        } as CSSProperties
      }
    >
      <head>
        <script
          dangerouslySetInnerHTML={{ __html: ROOT_BOOT_SCRIPT }}
        />
        <style
          id="system-loading-critical"
          dangerouslySetInnerHTML={{ __html: loadingCriticalCss }}
        />
      </head>
      <body>
        <div
          id="system-loading"
          className="system-loading"
          data-visible="1"
          aria-hidden={false}
          aria-label={`${loadingShopName} 載入中`}
          role="status"
          aria-live="polite"
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: loadingInnerHtml }}
        />
        <script
          dangerouslySetInnerHTML={{ __html: SYSTEM_LOADING_SCRIPT }}
        />
        <Suspense fallback={null}>
          <AppShell>{children}</AppShell>
        </Suspense>
      </body>
    </html>
  );
}

// 會員狀態與頁面資料都在 Loading 靜態區塊之後才串流輸出，不阻塞首次回應
async function AppShell({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const isPlatformRoute = requestHeaders.get(PLATFORM_ROUTE_HEADER) === "1";
  const isAdminRoute = requestHeaders.get(ADMIN_ROUTE_HEADER) === "1";
  // 後台與平台不使用客人 LINE 登入，也不應解析公開預設店家的 LIFF／會員狀態
  const customerLineLogin = isPlatformRoute || isAdminRoute
    ? null
    : await Promise.all([
        getCurrentCustomer(),
        getCurrentShopLineLoginConfig(),
      ]).then(([customer, lineLogin]) => ({ customer, lineLogin }));

  return (
    <GlobalLoadingProvider>
      <LineAuthProvider
        enabled={Boolean(customerLineLogin?.lineLogin.enabled)}
        liffId={customerLineLogin?.lineLogin.liffId ?? ""}
        liffSdkUrl={customerLineLogin?.lineLogin.liffSdkUrl ?? ""}
        loggedIn={Boolean(customerLineLogin?.customer)}
        disabledMessage={LINE_LOGIN_DISABLED_MESSAGE}
      >
        <Suspense fallback={null}>
          <RouteFeedback />
        </Suspense>
        {children}
      </LineAuthProvider>
    </GlobalLoadingProvider>
  );
}
