import { NextResponse } from "next/server";
import { resolveCustomerAdminEntry } from "@/lib/customer-admin";
import { getCurrentCustomer } from "@/lib/customer-session";
import { getShopSettingsCached } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function GET() {
  const [shopSettings, customer] = await Promise.all([
    getShopSettingsCached(),
    getCurrentCustomer(),
  ]);
  if (!customer) {
    return NextResponse.json(
      { customer: null, favoriteKeys: [], adminEntry: false },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const supabase = getSupabaseAdmin();
  const [entry, favoritesResult] = await Promise.all([
    shopSettings && customer.shopId === shopSettings.id
      ? resolveCustomerAdminEntry({ shopId: shopSettings.id, customer })
      : Promise.resolve(null),
    supabase
      ? supabase
          .from("customer_favorites")
          .select("item_type, item_id")
          .eq("shop_id", customer.shopId)
          .eq("customer_id", customer.id)
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (shopSettings) {
    console.info(
      "[customer/admin-entry]",
      JSON.stringify({
        event: "visibility",
        source: "home-me",
        shopId: shopSettings.id,
        customerId: customer.id,
        staffId: entry?.staffId ?? null,
        role: entry?.role ?? null,
        visible: entry?.visible ?? false,
        reason:
          customer.shopId === shopSettings.id
            ? (entry?.reason ?? "not_admin")
            : "shop_mismatch",
      }),
    );
  }

  let favoriteKeys: string[] = [];
  if (!favoritesResult.error) {
    favoriteKeys = ((favoritesResult.data ?? []) as {
      item_type: string;
      item_id: string;
    }[]).map((row) => `${row.item_type}-${row.item_id}`);
  }

  return NextResponse.json(
    {
      customer: {
        name: customer.name || customer.lineDisplayName || "會員",
        avatarUrl: customer.linePictureUrl,
        needsPhone: !customer.phone,
      },
      favoriteKeys,
      adminEntry: entry?.visible ?? false,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
