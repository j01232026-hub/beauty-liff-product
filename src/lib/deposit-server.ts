import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatTaipeiDateTime,
  isDepositActiveStatus,
  normalizeDepositStatus,
} from "./deposit";
import { scheduleDepositNotification } from "./notifications";
import { getWalletBalances, isMissingWalletTable } from "./wallet";

export async function reserveWalletDepositWithBalance(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    customerId: string;
    appointmentId: string;
    amount: number;
    balance: number;
  },
): Promise<boolean> {
  try {
    if (input.balance < input.amount) return false;
    const { error } = await supabase.from("wallet_ledger").insert({
      shop_id: input.shopId,
      customer_id: input.customerId,
      account: "stored_value",
      change_amount: -input.amount,
      balance_after: input.balance - input.amount,
      kind: "deduct",
      note: "旺季訂金圈存",
      appointment_id: input.appointmentId,
    });
    return !error;
  } catch {
    return false;
  }
}

export async function reserveWalletDeposit(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    customerId: string;
    appointmentId: string;
    amount: number;
  },
): Promise<boolean> {
  try {
    const balancesResult = await getWalletBalances(
      supabase,
      input.shopId,
      input.customerId,
    );
    if (!balancesResult.ok) return false;
    return reserveWalletDepositWithBalance(supabase, {
      ...input,
      balance: balancesResult.balances.stored_value,
    });
  } catch {
    return false;
  }
}

export async function refundWalletDeposit(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    customerId: string;
    appointmentId: string;
    amount: number;
  },
): Promise<boolean> {
  try {
    const { data: reserveRows } = await supabase
      .from("wallet_ledger")
      .select("id")
      .eq("shop_id", input.shopId)
      .eq("customer_id", input.customerId)
      .eq("appointment_id", input.appointmentId)
      .eq("account", "stored_value")
      .eq("kind", "deduct")
      .eq("note", "旺季訂金圈存")
      .limit(1);
    if (!reserveRows || reserveRows.length === 0) return false;

    const { data: refundRows } = await supabase
      .from("wallet_ledger")
      .select("id")
      .eq("shop_id", input.shopId)
      .eq("customer_id", input.customerId)
      .eq("appointment_id", input.appointmentId)
      .eq("account", "stored_value")
      .eq("kind", "refund")
      .eq("note", "旺季訂金退回")
      .limit(1);
    if (refundRows && refundRows.length > 0) return true;

    const balancesResult = await getWalletBalances(
      supabase,
      input.shopId,
      input.customerId,
    );
    if (!balancesResult.ok) return false;
    const balance = balancesResult.balances.stored_value;
    const { error } = await supabase.from("wallet_ledger").insert({
      shop_id: input.shopId,
      customer_id: input.customerId,
      account: "stored_value",
      change_amount: input.amount,
      balance_after: balance + input.amount,
      kind: "refund",
      note: "旺季訂金退回",
      appointment_id: input.appointmentId,
    });
    return !error;
  } catch {
    return false;
  }
}

type DepositWaiverRefundResult =
  | { ok: true; refunded: boolean; ledgerId: string | null }
  | { ok: false; error: string };

// 訂金免收時，若該筆有儲值金圈存，自動全額退回並留下「訂金免收退回」流水
async function refundWalletDepositForWaiver(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    customerId: string;
    appointmentId: string;
    amount: number;
  },
): Promise<DepositWaiverRefundResult> {
  try {
    const { data: holdRows, error: holdError } = await supabase
      .from("wallet_ledger")
      .select("id, change_amount")
      .eq("shop_id", input.shopId)
      .eq("customer_id", input.customerId)
      .eq("appointment_id", input.appointmentId)
      .eq("account", "stored_value")
      .eq("kind", "deduct")
      .eq("note", "旺季訂金圈存")
      .limit(1);
    if (holdError) {
      if (isMissingWalletTable(holdError)) {
        return { ok: true, refunded: false, ledgerId: null };
      }
      return { ok: false, error: "讀取儲值金圈存紀錄失敗，請稍後再試。" };
    }
    if (!holdRows || holdRows.length === 0) {
      return { ok: true, refunded: false, ledgerId: null };
    }

    const heldAmount =
      Math.abs(Number((holdRows[0] as { change_amount?: number }).change_amount ?? 0)) ||
      Math.max(0, input.amount);
    if (heldAmount <= 0) {
      return { ok: true, refunded: false, ledgerId: null };
    }

    const { data: refundRows, error: refundLookupError } = await supabase
      .from("wallet_ledger")
      .select("id")
      .eq("shop_id", input.shopId)
      .eq("customer_id", input.customerId)
      .eq("appointment_id", input.appointmentId)
      .eq("account", "stored_value")
      .eq("kind", "refund")
      .in("note", ["訂金免收退回", "旺季訂金退回"])
      .limit(1);
    if (refundLookupError) {
      return { ok: false, error: "讀取儲值金退款紀錄失敗，請稍後再試。" };
    }
    if (refundRows && refundRows.length > 0) {
      return { ok: true, refunded: false, ledgerId: null };
    }

    const balancesResult = await getWalletBalances(
      supabase,
      input.shopId,
      input.customerId,
    );
    if (!balancesResult.ok) {
      return { ok: false, error: balancesResult.error };
    }
    const balance = balancesResult.balances.stored_value;
    const { data: inserted, error: insertError } = await supabase
      .from("wallet_ledger")
      .insert({
        shop_id: input.shopId,
        customer_id: input.customerId,
        account: "stored_value",
        change_amount: heldAmount,
        balance_after: balance + heldAmount,
        kind: "refund",
        note: "訂金免收退回",
        appointment_id: input.appointmentId,
      })
      .select("id")
      .maybeSingle();
    if (insertError || !inserted) {
      return { ok: false, error: "退回儲值金失敗，請稍後再試。" };
    }
    return {
      ok: true,
      refunded: true,
      ledgerId: String((inserted as { id: string }).id),
    };
  } catch {
    return { ok: false, error: "退回儲值金失敗，請稍後再試。" };
  }
}

export type WaiveDepositResult =
  | { ok: true; refunded: boolean; message: string }
  | { ok: false; error: string };

export async function waiveAppointmentDeposit(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    appointmentId: string;
    operator?: string;
  },
): Promise<WaiveDepositResult> {
  const { data, error } = await supabase
    .from("appointments")
    .select(
      "id, shop_id, customer_id, service_name, starts_at, status, deposit_amount, deposit_status",
    )
    .eq("id", input.appointmentId)
    .eq("shop_id", input.shopId)
    .maybeSingle();
  if (error) {
    return { ok: false, error: "讀取預約資料失敗，請稍後再試。" };
  }
  if (!data) return { ok: false, error: "找不到這筆預約。" };
  const appointment = data as {
    id: string;
    shop_id: string;
    customer_id: string | null;
    service_name: string;
    starts_at: string;
    status: string;
    deposit_amount: number | null;
    deposit_status: string | null;
  };

  const depositStatus = normalizeDepositStatus(appointment.deposit_status);
  if (depositStatus === "confirmed") {
    return {
      ok: false,
      error: "已確認收到的訂金不適用免收，請走退款流程。",
    };
  }
  if (depositStatus !== "pending" && depositStatus !== "submitted") {
    return { ok: false, error: "只有待付或待核對的訂金可以免收。" };
  }
  if (appointment.status !== "confirmed") {
    return { ok: false, error: "只有已確認的預約可以免收訂金。" };
  }

  let refunded = false;
  let refundLedgerId: string | null = null;
  if (appointment.customer_id) {
    const refund = await refundWalletDepositForWaiver(supabase, {
      shopId: input.shopId,
      customerId: appointment.customer_id,
      appointmentId: appointment.id,
      amount: Number(appointment.deposit_amount ?? 0),
    });
    if (!refund.ok) return { ok: false, error: refund.error };
    refunded = refund.refunded;
    refundLedgerId = refund.ledgerId;
  }

  const nowIso = new Date().toISOString();
  const { data: updated, error: updateError } = await supabase
    .from("appointments")
    .update({
      deposit_status: "waived",
      deposit_due_at: null,
      deposit_waived_at: nowIso,
      deposit_waived_by: input.operator?.trim() || "admin",
      updated_at: nowIso,
    })
    .eq("id", appointment.id)
    .eq("shop_id", input.shopId)
    .eq("status", "confirmed")
    .in("deposit_status", ["pending", "submitted"])
    .select("id");

  if (updateError || !updated || updated.length === 0) {
    if (refundLedgerId) {
      await supabase
        .from("wallet_ledger")
        .delete()
        .eq("id", refundLedgerId)
        .eq("shop_id", input.shopId);
    }
    const message = updateError?.message ?? "";
    if (
      updateError?.code === "42703" ||
      updateError?.code === "PGRST204" ||
      /column .* does not exist|could not find the .* column/i.test(message)
    ) {
      return {
        ok: false,
        error:
          "資料庫尚未套用最新 migration，請先執行 supabase/migrations/20261221_0019_peak_payment_rules.sql。",
      };
    }
    return { ok: false, error: "更新訂金狀態失敗，請稍後再試。" };
  }

  await scheduleDepositNotification(supabase, {
    shopId: input.shopId,
    customerId: appointment.customer_id,
    appointmentId: appointment.id,
    kind: "deposit_waived",
    payload: {
      serviceName: appointment.service_name,
      startsAt: appointment.starts_at,
      depositAmount: Number(appointment.deposit_amount ?? 0),
    },
  });

  return {
    ok: true,
    refunded,
    message: refunded
      ? "已免收訂金並退回儲值圈存，已寄信通知客人。"
      : "已免收訂金，並寄信通知客人。",
  };
}

export type CancellableDepositAppointment = {
  id: string;
  shop_id: string;
  customer_id: string | null;
  starts_at: string;
  deposit_amount: number | null;
  deposit_status: string | null;
};

// 取消旺季預約：48 小時前退款（儲值圈存自動退回），48 小時內沒收訂金
export async function computeCancelDepositUpdate(
  supabase: SupabaseClient,
  appointment: CancellableDepositAppointment,
  nowMs = Date.now(),
): Promise<Record<string, unknown>> {
  const amount = Number(appointment.deposit_amount ?? 0);
  const status = normalizeDepositStatus(appointment.deposit_status);
  if (amount <= 0 || !isDepositActiveStatus(status)) return {};

  const hoursBefore =
    (new Date(appointment.starts_at).getTime() - nowMs) / 3_600_000;
  if (hoursBefore < 48) {
    return { deposit_status: "forfeited" };
  }

  const nowIso = new Date(nowMs).toISOString();
  let refundedAt: string | null = null;
  if (status === "confirmed" && appointment.customer_id) {
    const walletRefunded = await refundWalletDeposit(supabase, {
      shopId: appointment.shop_id,
      customerId: appointment.customer_id,
      appointmentId: appointment.id,
      amount,
    });
    if (walletRefunded) refundedAt = nowIso;
  }
  return {
    deposit_status: "refunded",
    deposit_refunded_at: refundedAt,
  };
}

export function depositDeadlineLabel(iso: string): string {
  return formatTaipeiDateTime(iso);
}

export function isOverdue(iso: string | null, nowMs = Date.now()): boolean {
  if (!iso) return false;
  return new Date(iso).getTime() < nowMs;
}
