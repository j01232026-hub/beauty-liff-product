import { NextResponse } from "next/server";
import { connection } from "next/server";
import { loadPublicProducts } from "@/lib/products";
import { getShopSettingsCached } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  const shop = await getShopSettingsCached();
  const supabase = getSupabaseAdmin();
  if (!shop || !supabase) {
    return NextResponse.json(
      { error: "目前無法載入商品資料，請稍後再試。" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }

  const products = await loadPublicProducts(supabase, shop.id, shop.productMode);
  return NextResponse.json(
    {
      shopName: shop.name,
      mode: shop.productMode,
      products,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
