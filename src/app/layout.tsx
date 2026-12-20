import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { connection } from "next/server";
import { loadShopSettings } from "@/lib/shop-settings";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { buildThemeCssVars } from "@/lib/theme";
import "./globals.css";

export const instant = false;
export const prefetch = "force-disabled";

async function getCurrentShop() {
  await connection();
  const supabase = getSupabaseAdmin();
  return supabase ? loadShopSettings(supabase) : null;
}

function displayName(shop: { name: string; nameEn: string } | null): string {
  if (!shop) return "線上服務";
  return [shop.name, shop.nameEn].filter(Boolean).join(" ");
}

export async function generateMetadata(): Promise<Metadata> {
  const shop = await getCurrentShop();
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
  const shop = await getCurrentShop();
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
    <html lang="zh-Hant" style={themeVars as CSSProperties}>
      <body>{children}</body>
    </html>
  );
}
