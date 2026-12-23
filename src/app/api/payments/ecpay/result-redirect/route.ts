import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

// OrderResultURL／ClientBackURL 只負責把客人帶回結果頁，絕不在這裡修改付款狀態。
async function redirectToResult(
  request: Request,
  merchantTradeNo: string | null,
): Promise<Response> {
  if (!merchantTradeNo) {
    return NextResponse.redirect(new URL("/my-bookings", request.url), 303);
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.redirect(new URL("/my-bookings", request.url), 303);
  }
  const { data: tx } = await supabase
    .from("ecpay_transactions")
    .select("appointment_id, merchant_trade_no")
    .eq("merchant_trade_no", merchantTradeNo)
    .maybeSingle();
  const appointmentId = tx?.appointment_id;
  if (!appointmentId) {
    return NextResponse.redirect(new URL("/my-bookings", request.url), 303);
  }
  return NextResponse.redirect(
    new URL(
      `/pay/${appointmentId}/result?tx=${encodeURIComponent(merchantTradeNo)}`,
      request.url,
    ),
    303,
  );
}

export async function POST(request: Request) {
  let merchantTradeNo: string | null = null;
  try {
    const raw = await request.text();
    const params = new URLSearchParams(raw);
    merchantTradeNo =
      params.get("MerchantTradeNo") ??
      new URL(request.url).searchParams.get("tx");
  } catch {
    merchantTradeNo = new URL(request.url).searchParams.get("tx");
  }
  return redirectToResult(request, merchantTradeNo);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  return redirectToResult(
    request,
    url.searchParams.get("tx") ??
      url.searchParams.get("MerchantTradeNo"),
  );
}
