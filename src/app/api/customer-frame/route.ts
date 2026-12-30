import { NextResponse } from "next/server";
import { resolveCustomerAdminEntry } from "@/lib/customer-admin";
import { buildCustomerHeaderShop } from "@/lib/customer-header";
import { getCurrentCustomer } from "@/lib/customer-session";
import { getShopSettingsCached } from "@/lib/shop-settings-server";

export async function GET() {
  const [shopSettings, customer] = await Promise.all([
    getShopSettingsCached(),
    getCurrentCustomer(),
  ]);
  const headers = { "Cache-Control": "private, no-store" };

  if (!shopSettings) {
    return NextResponse.json(
      { error: "目前無法載入店家資訊，請稍後再試。" },
      { status: 500, headers },
    );
  }

  const entry =
    customer && customer.shopId === shopSettings.id
      ? await resolveCustomerAdminEntry({
          shopId: shopSettings.id,
          customer,
        })
      : null;
  if (customer) {
    console.info(
      "[customer/admin-entry]",
      JSON.stringify({
        event: "visibility",
        source: "customer-frame",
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

  return NextResponse.json(
    {
      shop: buildCustomerHeaderShop(shopSettings),
      productMode: shopSettings.productMode,
      customer: customer
        ? {
            name: customer.name || customer.lineDisplayName || "會員",
            avatarUrl: customer.linePictureUrl,
          }
        : null,
      adminEntry: entry?.visible ?? false,
    },
    { headers },
  );
}
