import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatTaipeiDateTime,
  isDepositActiveStatus,
  normalizeDepositStatus,
} from "./deposit";
import { getWalletBalances } from "./wallet";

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
