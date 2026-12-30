import { NextResponse } from "next/server";
import { connection } from "next/server";
import {
  isMissingProductsError,
  mapProductRow,
  toPublicProduct,
} from "@/lib/products";
import { getShopSettingsCached } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  const { id } = await context.params;
  const shop = await getShopSettingsCached();
  const supabase = getSupabaseAdmin();
  if (!shop || !supabase || shop.productMode === "off") {
    console.warn(
      "[api/products/id] rejected",
      JSON.stringify({
        shopId: shop?.id ?? null,
        productId: id,
        reason: !shop ? "missing_or_invalid_shop" : !supabase ? "missing_supabase" : "product_mode_off",
      }),
    );
    return NextResponse.json(
      { error: "找不到此商品。" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data, error } = await supabase
    .from("products")
    .select(
      "id, shop_id, name, price, cost, image_url, description, stock_quantity, low_stock_threshold, is_active, sort_order, sold_count, is_demo, created_at, updated_at",
    )
    .eq("id", id)
    .eq("shop_id", shop.id)
    .eq("is_active", true)
    .maybeSingle();

  if (error || !data) {
    console.warn(
      "[api/products/id] rejected",
      JSON.stringify({
        shopId: shop.id,
        productId: id,
        reason: error ? "query_error" : "not_found_or_other_shop",
      }),
    );
    return NextResponse.json(
      {
        error: isMissingProductsError(error)
          ? "資料庫尚未套用商品 migration。"
          : "找不到此商品。",
      },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const product = toPublicProduct(
    mapProductRow(data as Record<string, unknown>),
    shop.productMode,
  );
  return NextResponse.json(
    {
      product,
      shop: {
        name: shop.name,
        lineOaId: shop.lineOaId ?? "",
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
