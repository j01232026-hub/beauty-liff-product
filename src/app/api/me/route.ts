import { NextResponse } from "next/server";
import { getCurrentCustomer } from "@/lib/customer-session";
import { getCurrentShopLineLoginConfig } from "@/lib/shop-line-config";

export async function GET() {
  const [customer, lineLogin] = await Promise.all([
    getCurrentCustomer(),
    getCurrentShopLineLoginConfig(),
  ]);
  return NextResponse.json(
    {
      customer: customer
        ? {
            name: customer.name || customer.lineDisplayName || "會員",
            phone: customer.phone,
            avatarUrl: customer.linePictureUrl,
            lineDisplayName: customer.lineDisplayName,
            linePictureUrl: customer.linePictureUrl,
          }
        : null,
      lineLoginEnabled: lineLogin.enabled,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
