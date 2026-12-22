import { NextResponse } from "next/server";
import { buildPublicTree, loadCatalogRows } from "@/lib/customer-catalog";
import { buildWallPortfolio } from "@/lib/home-wall-data";
import { loadPublishedPortfolioPage } from "@/lib/portfolio";
import { getShopSettingsCached } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawOffset = Number(searchParams.get("offset") ?? 0);
  const rawLimit = Number(searchParams.get("limit") ?? 12);
  const offset =
    Number.isFinite(rawOffset) && rawOffset > 0 ? Math.trunc(rawOffset) : 0;
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), 24)
    : 12;
  const tag = (searchParams.get("tag") ?? "").trim();

  const shopSettings = await getShopSettingsCached();
  const supabase = getSupabaseAdmin();
  if (!shopSettings || !supabase) {
    return NextResponse.json(
      { error: "目前無法載入作品，請稍後再試。" },
      { status: 500 },
    );
  }

  const [rows, portfolioPage] = await Promise.all([
    loadCatalogRows(supabase, shopSettings.id),
    loadPublishedPortfolioPage(supabase, shopSettings.id, {
      offset,
      limit,
      tag: tag || null,
    }),
  ]);

  if (!rows.ok) {
    return NextResponse.json(
      { error: "目前無法載入作品，請稍後再試。" },
      { status: 500 },
    );
  }

  const tree = buildPublicTree(rows.categories);
  const items = buildWallPortfolio(
    tree,
    rows.services,
    portfolioPage.items,
  );

  return NextResponse.json(
    { items, hasMore: portfolioPage.hasMore },
    { headers: { "Cache-Control": "no-store" } },
  );
}
