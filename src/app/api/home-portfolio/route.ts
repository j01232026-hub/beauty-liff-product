import { NextResponse } from "next/server";
import { buildPublicTree, loadCatalogRows } from "@/lib/customer-catalog";
import { buildWallPortfolio } from "@/lib/home-wall-data";
import { loadPublishedPortfolioForWall } from "@/lib/portfolio";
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
  const category = (searchParams.get("category") ?? "").trim();
  const tag = (searchParams.get("tag") ?? "").trim();

  const shopSettings = await getShopSettingsCached();
  const supabase = getSupabaseAdmin();
  if (!shopSettings || !supabase) {
    return NextResponse.json(
      { error: "目前無法載入作品，請稍後再試。" },
      { status: 500 },
    );
  }

  const [rows, allPortfolioItems] = await Promise.all([
    loadCatalogRows(supabase, shopSettings.id, { mode: "display" }),
    loadPublishedPortfolioForWall(supabase, shopSettings.id, { limit: 500 }),
  ]);

  if (!rows.ok) {
    return NextResponse.json(
      { error: "目前無法載入作品，請稍後再試。" },
      { status: 500 },
    );
  }

  const tree = buildPublicTree(rows.categories);
  let items = buildWallPortfolio(tree, rows.services, allPortfolioItems);
  if (category) {
    items = items.filter((item) => item.rootId === category);
  }
  if (tag) {
    items = items.filter((item) => item.tags.includes(tag));
  }

  const pageItems = items.slice(offset, offset + limit);
  return NextResponse.json(
    { items: pageItems, hasMore: items.length > offset + limit },
    { headers: { "Cache-Control": "no-store" } },
  );
}
