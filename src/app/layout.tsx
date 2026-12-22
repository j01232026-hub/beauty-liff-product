import type { Metadata } from "next";
import { Suspense, type CSSProperties } from "react";
import { getCurrentCustomer } from "@/lib/customer-session";
import {
  getLineLoginConfig,
  LINE_LOGIN_DISABLED_MESSAGE,
} from "@/lib/line-config";
import { resolveShopLogoUrl } from "@/lib/shop-logo";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { buildThemeCssVars } from "@/lib/theme";
import GlobalLoadingProvider from "@/components/global-loading";
import LineAuthProvider from "@/components/line-auth-provider";
import RouteFeedback from "./route-feedback";
import "./globals.css";

export const instant = false;
export const prefetch = "force-disabled";

function displayName(shop: { name: string; nameEn: string } | null): string {
  if (!shop) return "線上服務";
  return [shop.name, shop.nameEn].filter(Boolean).join(" ");
}

export async function generateMetadata(): Promise<Metadata> {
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
  const [shop, customer] = await Promise.all([
    getCurrentShopSettings(),
    getCurrentCustomer(),
  ]);
  const lineLogin = getLineLoginConfig();
  const loadingShopName = shop?.name?.trim() || "線上服務";
  const loadingLogoUrl = shop
    ? resolveShopLogoUrl({
        source: shop.logoSource,
        customUrl: shop.logoUrl,
        builtinCode: shop.logoBuiltin,
      })
    : "";
  const themeVars = buildThemeCssVars(
    shop
      ? {
          primary: shop.themeColor,
          secondary: shop.accentColor,
          background: shop.backgroundColor,
          categoryColors: shop.categoryColors,
        }
      : null,
  );

  return (
    <html
      lang="zh-Hant"
      suppressHydrationWarning
      style={
        {
          ...themeVars,
          backgroundColor: "var(--bg)",
        } as CSSProperties
      }
    >
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(sessionStorage.getItem('route_progress_pending')){document.documentElement.classList.add('route-enter');document.documentElement.setAttribute('data-skip-initial-loading','1')}}catch(e){}",
          }}
        />
        <GlobalLoadingProvider
          shopName={loadingShopName}
          logoUrl={loadingLogoUrl}
        >
          <LineAuthProvider
            enabled={lineLogin.enabled}
            liffId={lineLogin.liffId}
            liffSdkUrl={lineLogin.liffSdkUrl}
            loggedIn={Boolean(customer)}
            disabledMessage={LINE_LOGIN_DISABLED_MESSAGE}
          >
            <Suspense fallback={null}>
              <RouteFeedback />
            </Suspense>
            {children}
          </LineAuthProvider>
        </GlobalLoadingProvider>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){var el=document.getElementById('system-loading');if(!el)return;if(document.documentElement.getAttribute('data-skip-initial-loading')==='1')return;if(!window.__systemLoadingShownAt)window.__systemLoadingShownAt=Date.now();window.setTimeout(function(){var node=document.getElementById('system-loading');if(!node)return;if(node.getAttribute('data-react-managed')==='1')return;if(node.getAttribute('data-visible')==='0')return;node.classList.add('system-loading-fallback-hidden');node.setAttribute('data-visible','0');node.setAttribute('aria-hidden','true');if(!document.getElementById('system-loading-fallback-error')){var err=document.createElement('div');err.id='system-loading-fallback-error';err.className='system-loading-fallback-error';err.setAttribute('role','alert');err.textContent='載入時間較長，請檢查網路後重新整理。';document.body.appendChild(err);}},8000);})();",
          }}
        />
      </body>
    </html>
  );
}
