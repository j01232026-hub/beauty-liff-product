import { NextResponse } from "next/server";
import { lookupMyBookingsForSessionAction } from "@/app/my-bookings/actions";
import { getCurrentCustomer } from "@/lib/customer-session";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET() {
  const customer = await getCurrentCustomer();
  if (!customer) {
    return NextResponse.json(
      { ok: false, error: "請先使用 LINE 登入。" },
      { status: 401, headers: NO_STORE },
    );
  }
  const result = await lookupMyBookingsForSessionAction();
  return NextResponse.json(result, { headers: NO_STORE });
}
