import { NextResponse } from "next/server";
import { clearCustomerSessionCookie } from "@/lib/customer-session";

export const instant = false;

export async function POST() {
  await clearCustomerSessionCookie();
  return NextResponse.json({ ok: true });
}
