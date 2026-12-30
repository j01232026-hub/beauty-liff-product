import { NextResponse } from "next/server";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const tx = url.searchParams.get("tx")?.trim();
  const appointmentId = url.searchParams.get("appointmentId")?.trim();
  if (!tx) {
    return NextResponse.json(
      { ok: false, error: "缺少交易編號。" },
      { status: 400, headers: NO_STORE },
    );
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json(
      { ok: false, error: "系統尚未完成設定，請稍後再試。" },
      { status: 500, headers: NO_STORE },
    );
  }
  const shop = await getCurrentShopSettings();
  if (!shop) {
    console.warn(
      "[ecpay/status] rejected",
      JSON.stringify({
        step: "resolve_shop",
        tx,
        appointmentId,
        reason: "missing_or_invalid_shop",
      }),
    );
    return NextResponse.json(
      { ok: false, error: "找不到付款交易。" },
      { status: 404, headers: NO_STORE },
    );
  }
  let query = supabase
    .from("ecpay_transactions")
    .select(
      "shop_id, merchant_trade_no, appointment_id, status, amount, is_test, ecpay_trade_no, payment_date, rtn_code, rtn_msg, failure_reason, paid_at, created_at, order_type",
    )
    .eq("merchant_trade_no", tx)
    .eq("shop_id", shop.id);
  if (appointmentId) {
    query = query.eq("appointment_id", appointmentId);
  }
  const { data, error } = await query.maybeSingle();
  if (error) {
    return NextResponse.json(
      { ok: false, error: "查詢付款狀態失敗，請稍後再試。" },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!data) {
    console.warn(
      "[ecpay/status] rejected",
      JSON.stringify({
        step: "load_transaction",
        shopId: shop.id,
        tx,
        appointmentId,
        reason: "transaction_not_in_current_shop",
      }),
    );
    return NextResponse.json(
      { ok: false, error: "找不到付款交易。" },
      { status: 404, headers: NO_STORE },
    );
  }
  return NextResponse.json(
    {
      ok: true,
      transaction: {
        merchantTradeNo: data.merchant_trade_no,
        appointmentId: data.appointment_id,
        status: data.status,
        amount: Number(data.amount),
        isTest: Boolean(data.is_test),
        ecpayTradeNo: data.ecpay_trade_no,
        paymentDate: data.payment_date,
        rtnCode: data.rtn_code,
        rtnMsg: data.rtn_msg,
        failureReason: data.failure_reason,
        paidAt: data.paid_at,
        createdAt: data.created_at,
        orderType: data.order_type,
      },
    },
    { headers: NO_STORE },
  );
}
