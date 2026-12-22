import { NextResponse } from "next/server";
import { getCurrentCustomer } from "@/lib/customer-session";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function GET() {
  const customer = await getCurrentCustomer();
  if (!customer) {
    return NextResponse.json(
      { customer: null, favoriteKeys: [] },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  let favoriteKeys: string[] = [];
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data, error } = await supabase
      .from("customer_favorites")
      .select("item_type, item_id")
      .eq("shop_id", customer.shopId)
      .eq("customer_id", customer.id);
    if (!error) {
      favoriteKeys = ((data ?? []) as {
        item_type: string;
        item_id: string;
      }[]).map((row) => `${row.item_type}-${row.item_id}`);
    }
  }

  return NextResponse.json(
    {
      customer: {
        name: customer.name || customer.lineDisplayName || "會員",
        avatarUrl: customer.linePictureUrl,
        needsPhone: !customer.phone,
      },
      favoriteKeys,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
