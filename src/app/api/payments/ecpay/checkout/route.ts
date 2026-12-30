import { NextResponse } from "next/server";
import {
  buildEcpayAutoSubmitHtml,
  buildEcpayPaymentParams,
  generateMerchantTradeNo,
  isMissingEcpayError,
  resolveEcpayBaseUrl,
  loadEcpayCheckoutAvailability,
  loadEcpayConfig,
} from "@/lib/ecpay-server";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const NO_STORE = { "Cache-Control": "no-store" };

function errorPage(message: string, backHref: string): Response {
  const safeMessage = message
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return new Response(
    `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>無法前往付款</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #FAF6F2; color: #4A372F; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans TC", sans-serif; }
    .card { width: min(320px, calc(100vw - 40px)); padding: 24px; background: #fff; border-radius: 16px; box-shadow: 0 2px 10px rgba(74,55,47,.08); text-align: center; }
    h1 { font-size: 17px; margin: 0 0 8px; }
    p { font-size: 13px; line-height: 1.6; margin: 0 0 16px; opacity: .8; }
    a { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 18px; border-radius: 12px; background: #4A372F; color: #fff; text-decoration: none; font-size: 14px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="card">
    <h1>無法前往付款</h1>
    <p>${safeMessage}</p>
    <a href="${backHref}">返回付款方式</a>
  </div>
</body>
</html>`,
    { status: 400, headers: { "Content-Type": "text/html; charset=utf-8", ...NO_STORE } },
  );
}

export async function POST(request: Request) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return errorPage("付款請求格式不正確，請重新操作。", "/");
  }
  const appointmentId = String(formData.get("appointmentId") ?? "").trim();
  // 舊版請求／未帶付款方式：維持原本現金流程，不硬錯誤
  const rawMethod = String(formData.get("paymentMethod") ?? "").trim();
  const paymentMethod = rawMethod || "cash";

  if (!appointmentId) {
    return errorPage("找不到預約資料，請回到預約頁重新操作。", "/my-bookings");
  }
  const shop = await getCurrentShopSettings();
  if (!shop) {
    return errorPage("找不到店家資料，請稍後再試。", `/pay/${appointmentId}`);
  }
  const payHref = `/pay/${appointmentId}?shop=${encodeURIComponent(shop.id)}`;
  const successHref = `/book/success/${appointmentId}?shop=${encodeURIComponent(shop.id)}`;
  const myBookingsHref = `/my-bookings?shop=${encodeURIComponent(shop.id)}`;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return errorPage("系統尚未完成設定，請稍後再試。", payHref);
  }
  const { data: appointment, error: appointmentError } = await supabase
    .from("appointments")
    .select(
      "id, shop_id, customer_id, service_name, price_snapshot, starts_at, status, deposit_amount, deposit_status",
    )
    .eq("id", appointmentId)
    .eq("shop_id", shop.id)
    .maybeSingle();
  if (appointmentError || !appointment) {
    return errorPage("找不到這筆預約，請回到預約頁重新操作。", myBookingsHref);
  }

  if (paymentMethod !== "credit") {
    return NextResponse.redirect(
      `${resolveEcpayBaseUrl(request)}${successHref}`,
      303,
    );
  }

  const availability = await loadEcpayCheckoutAvailability(supabase, shop.id);
  if (!availability.enabled) {
    return errorPage("店家尚未開啟信用卡付款，請選擇其他付款方式。", payHref);
  }
  const configResult = await loadEcpayConfig(supabase, shop.id);
  if (!configResult.ok) {
    return errorPage(configResult.error, payHref);
  }
  const config = configResult.config;

  if (appointment.status !== "confirmed") {
    return errorPage("此預約目前無法付款，請回到我的預約確認狀態。", myBookingsHref);
  }
  const depositAmount = Math.round(Number(appointment.deposit_amount ?? 0));
  if (depositAmount <= 0) {
    return errorPage("此預約不需支付訂金。", successHref);
  }
  if (appointment.deposit_status === "confirmed") {
    const { data: paidTx } = await supabase
      .from("ecpay_transactions")
      .select("merchant_trade_no")
      .eq("shop_id", shop.id)
      .eq("appointment_id", appointment.id)
      .eq("status", "paid")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (paidTx?.merchant_trade_no) {
      return NextResponse.redirect(
        `${resolveEcpayBaseUrl(request)}/pay/${appointment.id}/result?tx=${encodeURIComponent(paidTx.merchant_trade_no)}&shop=${encodeURIComponent(shop.id)}`,
        303,
      );
    }
    return NextResponse.redirect(
      `${resolveEcpayBaseUrl(request)}${successHref}`,
      303,
    );
  }
  if (
    appointment.deposit_status !== "pending" &&
    appointment.deposit_status !== "submitted"
  ) {
    return errorPage("此預約的訂金目前無法線上付款，請聯絡店家。", payHref);
  }

  const merchantTradeNo = generateMerchantTradeNo();
  const rawServiceName = String(appointment.service_name ?? "美容服務")
    .replace(/[#&<>"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const itemName = `訂金-${rawServiceName || "美容服務"}`.slice(0, 100);

  const { error: insertError } = await supabase
    .from("ecpay_transactions")
    .insert({
      shop_id: shop.id,
      order_type: "deposit",
      appointment_id: appointment.id,
      customer_id: appointment.customer_id ?? null,
      merchant_trade_no: merchantTradeNo,
      merchant_id: config.merchantId,
      amount: depositAmount,
      item_name: itemName,
      status: "pending",
      is_test: config.isTest,
    });
  if (insertError) {
    if (isMissingEcpayError(insertError)) {
      return errorPage(
        "綠界金流資料表尚未建立，請聯絡店家完成設定。",
        payHref,
      );
    }
    return errorPage("建立付款交易失敗，請稍後再試。", payHref);
  }

  const baseUrl = resolveEcpayBaseUrl(request);
  const returnUrl = `${baseUrl}/api/payments/ecpay/return`;
  const resultRedirectUrl = `${baseUrl}/api/payments/ecpay/result-redirect`;
  const params = buildEcpayPaymentParams({
    config,
    merchantTradeNo,
    amount: depositAmount,
    itemName,
    returnUrl,
    orderResultUrl: resultRedirectUrl,
    clientBackUrl: `${resultRedirectUrl}?tx=${encodeURIComponent(merchantTradeNo)}`,
  });

  const html = buildEcpayAutoSubmitHtml(config.actionUrl, params);
  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", ...NO_STORE },
  });
}
