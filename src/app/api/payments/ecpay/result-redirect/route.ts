import { NextResponse } from "next/server";
import { resolveEcpayBaseUrl } from "@/lib/ecpay-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

// OrderResultURL／ClientBackURL 只負責把客人帶回結果頁，絕不在這裡修改付款狀態。
async function redirectToResult(
  request: Request,
  merchantTradeNo: string | null,
): Promise<Response> {
  const baseUrl = resolveEcpayBaseUrl(request);
  if (!merchantTradeNo) {
    return NextResponse.redirect(`${baseUrl}/my-bookings`, 303);
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.redirect(`${baseUrl}/my-bookings`, 303);
  }
  const { data: tx } = await supabase
    .from("ecpay_transactions")
    .select("appointment_id, merchant_trade_no, shop_id")
    .eq("merchant_trade_no", merchantTradeNo)
    .maybeSingle();
  const appointmentId = tx?.appointment_id;
  const shopId = tx?.shop_id ? String(tx.shop_id) : "";
  const shopQuery = shopId ? `shop=${encodeURIComponent(shopId)}` : "";
  if (!appointmentId) {
    return NextResponse.redirect(
      `${baseUrl}/my-bookings${shopQuery ? `?${shopQuery}` : ""}`,
      303,
    );
  }
  return NextResponse.redirect(
    `${baseUrl}/pay/${appointmentId}/result?tx=${encodeURIComponent(merchantTradeNo)}${shopId ? `&${shopQuery}` : ""}`,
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
