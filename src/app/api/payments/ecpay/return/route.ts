import { revalidatePath } from "next/cache";
import {
  isMissingEcpayError,
  loadEcpayConfigForMode,
  verifyCheckMacValue,
} from "@/lib/ecpay-server";
import { scheduleDepositNotification } from "@/lib/notifications";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const TEXT_HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "no-store",
};

function plain(body: string, status = 200): Response {
  return new Response(body, { status, headers: TEXT_HEADERS });
}

type EcpayTransactionRow = {
  id: string;
  shop_id: string;
  order_type: string;
  appointment_id: string | null;
  checkout_id: string | null;
  customer_id: string | null;
  merchant_trade_no: string;
  merchant_id: string;
  amount: number;
  status: string;
  is_test: boolean;
};

/**
 * 綠界伺服器端付款通知（ReturnURL）：唯一判定付款成功的地方。
 * 驗證 CheckMacValue 通過且 RtnCode=1、金額一致才更新訂單；重複通知冪等回 1|OK。
 */
export async function POST(request: Request) {
  let rawBody = "";
  try {
    rawBody = await request.text();
  } catch {
    return plain("0|Invalid Body");
  }
  const params: Record<string, string> = {};
  new URLSearchParams(rawBody).forEach((value, key) => {
    params[key] = value;
  });
  if (Object.keys(params).length === 0) {
    new URL(request.url).searchParams.forEach((value, key) => {
      params[key] = value;
    });
  }

  const merchantTradeNo = params.MerchantTradeNo?.trim();
  if (!merchantTradeNo) return plain("0|Missing MerchantTradeNo");

  const supabase = getSupabaseAdmin();
  if (!supabase) return plain("0|Service Unavailable");
  const { data: txData, error: txError } = await supabase
    .from("ecpay_transactions")
    .select(
      "id, shop_id, order_type, appointment_id, checkout_id, customer_id, merchant_trade_no, merchant_id, amount, status, is_test",
    )
    .eq("merchant_trade_no", merchantTradeNo)
    .maybeSingle();
  if (txError) {
    return plain(
      isMissingEcpayError(txError) ? "0|Service Unavailable" : "0|Lookup Error",
    );
  }
  if (!txData) return plain("0|Order Not Found");
  const tx = txData as EcpayTransactionRow;

  const configResult = await loadEcpayConfigForMode(
    supabase,
    tx.shop_id,
    Boolean(tx.is_test),
  );
  if (!configResult.ok) return plain("0|Config Error");
  const config = configResult.config;

  // 先驗 CheckMacValue；驗不過不改任何狀態
  if (!verifyCheckMacValue(params, config.hashKey, config.hashIv)) {
    return plain("0|CheckMacValue Error");
  }
  if (params.MerchantID && params.MerchantID !== config.merchantId) {
    return plain("0|MerchantID Error");
  }

  // 已處理過的交易直接回應 1|OK，不重複入帳、不重複發通知
  const terminalStatuses = ["paid", "failed", "cancelled", "amount_mismatch"];
  if (terminalStatuses.includes(tx.status)) {
    return plain("1|OK");
  }

  const rtnCode = params.RtnCode?.trim() ?? "";
  const rtnMsg = params.RtnMsg?.trim() ?? "";
  const nowIso = new Date().toISOString();

  if (rtnCode !== "1") {
    await supabase
      .from("ecpay_transactions")
      .update({
        status: "failed",
        rtn_code: rtnCode || null,
        rtn_msg: rtnMsg || null,
        failure_reason: rtnMsg || "綠界回傳付款失敗",
        updated_at: nowIso,
      })
      .eq("id", tx.id)
      .eq("shop_id", tx.shop_id)
      .in("status", ["pending", "processing"]);
    return plain("1|OK");
  }

  const tradeAmtRaw = params.TradeAmt?.trim() ?? "";
  const tradeAmt = Number(tradeAmtRaw);
  if (!Number.isFinite(tradeAmt) || Math.round(tradeAmt) !== Number(tx.amount)) {
    await supabase
      .from("ecpay_transactions")
      .update({
        status: "amount_mismatch",
        ecpay_trade_no: params.TradeNo?.trim() || null,
        rtn_code: rtnCode,
        rtn_msg: rtnMsg || null,
        failure_reason: `金額不一致：綠界回傳 NT$${tradeAmtRaw || "0"}，訂單金額 NT$${tx.amount}`,
        updated_at: nowIso,
      })
      .eq("id", tx.id)
      .eq("shop_id", tx.shop_id)
      .in("status", ["pending", "processing"]);
    return plain("1|OK");
  }

  // 條件更新確保重複／並行通知只有一次會成功入帳
  const { data: updatedRows, error: updateError } = await supabase
    .from("ecpay_transactions")
    .update({
      status: "paid",
      ecpay_trade_no: params.TradeNo?.trim() || null,
      payment_date: params.PaymentDate?.trim() || null,
      rtn_code: rtnCode,
      rtn_msg: rtnMsg || null,
      failure_reason: null,
      paid_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", tx.id)
    .eq("shop_id", tx.shop_id)
    .in("status", ["pending", "processing"])
    .select("id");
  if (updateError) return plain("0|Update Error");
  if (!updatedRows || updatedRows.length === 0) {
    const { data: latest } = await supabase
      .from("ecpay_transactions")
      .select("status")
      .eq("id", tx.id)
      .maybeSingle();
    if (latest && terminalStatuses.includes(String(latest.status))) {
      return plain("1|OK");
    }
    return plain("0|Retry");
  }

  if (tx.order_type === "deposit" && tx.appointment_id) {
    const { data: updatedAppointments } = await supabase
      .from("appointments")
      .update({
        deposit_status: "confirmed",
        deposit_due_at: null,
        updated_at: nowIso,
      })
      .eq("id", tx.appointment_id)
      .eq("shop_id", tx.shop_id)
      .eq("status", "confirmed")
      .in("deposit_status", ["pending", "submitted"])
      .select("id, service_name, starts_at, deposit_amount, customer_id");

    const appointment = updatedAppointments?.[0];
    if (appointment) {
      await scheduleDepositNotification(supabase, {
        shopId: tx.shop_id,
        customerId: appointment.customer_id ?? tx.customer_id,
        appointmentId: appointment.id,
        kind: "deposit_confirmed",
        payload: {
          serviceName: appointment.service_name,
          startsAt: appointment.starts_at,
          depositAmount: Number(appointment.deposit_amount) || Number(tx.amount),
          appointmentId: appointment.id,
        },
      });
      revalidatePath(`/pay/${appointment.id}/result`);
      revalidatePath(`/book/success/${appointment.id}`);
      revalidatePath("/admin/deposits");
      revalidatePath("/admin/ecpay/transactions");
      revalidatePath("/my-bookings");
    }
  }

  return plain("1|OK");
}
