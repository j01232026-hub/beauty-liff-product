import { NextResponse } from "next/server";
import { getCurrentCustomer } from "@/lib/customer-session";
import { getLineLoginConfig } from "@/lib/line-config";

export async function GET() {
  const customer = await getCurrentCustomer();
  const lineLogin = getLineLoginConfig();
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
