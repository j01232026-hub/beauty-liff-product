import { NextResponse } from "next/server";
import { connection } from "next/server";
import {
  buildPublicTree,
  formatBusinessHours,
  loadCatalogRows,
} from "@/lib/customer-catalog";
import { resolveHeaderBackground } from "@/lib/header-background";
import {
  buildWallCategories,
  buildWallPortfolio,
  buildWallPortfolioTagsByCategory,
  buildWallServices,
  INITIAL_PORTFOLIO_LIMIT,
  type WallShop,
} from "@/lib/home-wall-data";
import { loadPublishedPortfolio } from "@/lib/portfolio";
import { loadPublicProducts } from "@/lib/products";
import { resolveShopLogoUrl } from "@/lib/shop-logo";
import { getShopSettingsCached } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  const shopSettings = await getShopSettingsCached();
  const supabase = getSupabaseAdmin();
  if (!shopSettings || !supabase) {
    return NextResponse.json(
      { error: "目前無法載入店家資訊，請稍後再試。" },
      { status: 500 },
    );
  }

  const [rows, allPortfolioItems, products] = await Promise.all([
    loadCatalogRows(supabase, shopSettings.id),
    loadPublishedPortfolio(supabase, shopSettings.id, 500),
    shopSettings.productWallEnabled
      ? loadPublicProducts(supabase, shopSettings.id, shopSettings.productMode)
      : Promise.resolve([]),
  ]);

  if (!rows.ok) {
    return NextResponse.json(
      { error: "目前無法載入店家資訊，請稍後再試。" },
      { status: 500 },
    );
  }

  const tree = buildPublicTree(rows.categories);
  const categories = buildWallCategories(tree);
  const services = buildWallServices(tree, rows.services);
  const allPortfolio = buildWallPortfolio(tree, rows.services, allPortfolioItems);
  const portfolio = allPortfolio.slice(0, INITIAL_PORTFOLIO_LIMIT);
  const hasMore = allPortfolio.length > INITIAL_PORTFOLIO_LIMIT;
  const portfolioTagsByCategory = buildWallPortfolioTagsByCategory(
    categories,
    allPortfolio,
  );

  const legacyParts = shopSettings.name.split(" ").filter(Boolean);
  const brandName = shopSettings.nameEn
    ? shopSettings.name
    : (legacyParts[0] ?? shopSettings.name);
  const brandEn = shopSettings.nameEn || legacyParts.slice(1).join(" ");

  const headerBackground = resolveHeaderBackground({
    enabled: shopSettings.headerBgEnabled,
    source: shopSettings.headerBgSource,
    imageUrl: shopSettings.headerBgImageUrl,
    colors: {
      primary: shopSettings.themeColor,
      secondary: shopSettings.accentColor,
      background: shopSettings.backgroundColor,
      categoryColors: shopSettings.categoryColors,
    },
  });
  const logoUrl = resolveShopLogoUrl({
    source: shopSettings.logoSource,
    customUrl: shopSettings.logoUrl,
    builtinCode: shopSettings.logoBuiltin,
  });

  const shop: WallShop = {
    name: brandName,
    nameEn: brandEn,
    logoUrl,
    hours: formatBusinessHours(shopSettings.openTime, shopSettings.closeTime),
    address: shopSettings.address ?? "",
    phone: shopSettings.phone ?? "",
    headerBgImageUrl: headerBackground?.imageUrl ?? "",
  };

  return NextResponse.json(
    {
      shop,
      productMode: shopSettings.productMode,
      categories,
      services,
      portfolio,
      hasMore,
      portfolioTagsByCategory,
      products,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
