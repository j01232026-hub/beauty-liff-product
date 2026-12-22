import type { Metadata } from "next";
import { Suspense, type CSSProperties } from "react";
import { getCurrentCustomer } from "@/lib/customer-session";
import {
  getLineLoginConfig,
  LINE_LOGIN_DISABLED_MESSAGE,
} from "@/lib/line-config";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { buildThemeCssVars } from "@/lib/theme";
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
              "try{if(sessionStorage.getItem('route_progress_pending'))document.documentElement.classList.add('route-enter')}catch(e){}",
          }}
        />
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
      </body>
    </html>
  );
}
