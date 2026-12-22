import type { Metadata } from "next";
import { Suspense, type CSSProperties } from "react";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { buildThemeCssVars } from "@/lib/theme";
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
  const shop = await getCurrentShopSettings();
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
        <Suspense fallback={null}>
          <RouteFeedback />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
