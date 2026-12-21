"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-auth";
import {
  DEPOSIT_STATUSES,
  normalizeDepositStatus,
  type DepositStatus,
} from "@/lib/deposit";
import { waiveAppointmentDeposit } from "@/lib/deposit-server";
import { scheduleDepositNotification } from "@/lib/notifications";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type DepositActionResult =
  | { ok: true; message?: string }
  | { ok: false; error: string };

type DepositAppointmentRow = {
  id: string;
  shop_id: string;
  customer_id: string | null;
  service_name: string;
  starts_at: string;
  deposit_amount: number | null;
  deposit_status: string | null;
  transfer_last5: string | null;
  deposit_refunded_at: string | null;
};

async function loadContext() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false as const, error: "尚未設定 Supabase 環境變數。" };
  const shop = await getCurrentShopSettings();
  if (!shop) return { ok: false as const, error: "找不到目前店家資料。" };
  return { ok: true as const, supabase, shop };
}

async function loadAppointment(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  shopId: string,
  appointmentId: string,
): Promise<DepositAppointmentRow | null> {
  const { data, error } = await supabase
    .from("appointments")
    .select(
      "id, shop_id, customer_id, service_name, starts_at, deposit_amount, deposit_status, transfer_last5, deposit_refunded_at",
    )
    .eq("id", appointmentId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (error || !data) return null;
  return data as DepositAppointmentRow;
}

export async function confirmDepositAction(input: {
  appointmentId?: unknown;
}): Promise<DepositActionResult> {
  const ctx = await loadContext();
  if (!ctx.ok) return ctx;
  const appointmentId = String(input?.appointmentId ?? "").trim();
  if (!appointmentId) return { ok: false, error: "缺少預約編號。" };

  const appointment = await loadAppointment(
    ctx.supabase,
    ctx.shop.id,
    appointmentId,
  );
  if (!appointment) return { ok: false, error: "找不到這筆預約。" };
  const status = normalizeDepositStatus(appointment.deposit_status);
  if (status !== "submitted" && status !== "pending") {
    return { ok: false, error: "這筆訂金目前不需確認收款。" };
  }

  const { error } = await ctx.supabase
    .from("appointments")
    .update({
      deposit_status: "confirmed",
      deposit_due_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", appointment.id)
    .eq("shop_id", ctx.shop.id);
  if (error) return { ok: false, error: "更新訂金狀態失敗，請稍後再試。" };

  await scheduleDepositNotification(ctx.supabase, {
    shopId: ctx.shop.id,
    customerId: appointment.customer_id,
    appointmentId: appointment.id,
    kind: "deposit_confirmed",
    payload: {
      serviceName: appointment.service_name,
      startsAt: appointment.starts_at,
      depositAmount: Number(appointment.deposit_amount ?? 0),
    },
  });

  revalidatePath("/admin/deposits");
  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  return { ok: true, message: "已確認收到訂金，並寄出通知信。" };
}

export async function waiveDepositAction(input: {
  appointmentId?: unknown;
}): Promise<DepositActionResult> {
  const ctx = await loadContext();
  if (!ctx.ok) return ctx;
  const appointmentId = String(input?.appointmentId ?? "").trim();
  if (!appointmentId) return { ok: false, error: "缺少預約編號。" };

  const result = await waiveAppointmentDeposit(ctx.supabase, {
    shopId: ctx.shop.id,
    appointmentId,
    operator: "admin",
  });
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/admin/deposits");
  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  return { ok: true, message: result.message };
}

export async function rejectDepositAction(input: {
  appointmentId?: unknown;
}): Promise<DepositActionResult> {
  const ctx = await loadContext();
  if (!ctx.ok) return ctx;
  const appointmentId = String(input?.appointmentId ?? "").trim();
  if (!appointmentId) return { ok: false, error: "缺少預約編號。" };

  const appointment = await loadAppointment(
    ctx.supabase,
    ctx.shop.id,
    appointmentId,
  );
  if (!appointment) return { ok: false, error: "找不到這筆預約。" };
  if (normalizeDepositStatus(appointment.deposit_status) !== "submitted") {
    return { ok: false, error: "這筆訂金目前不在待核對狀態。" };
  }

  const newDueAt = new Date(Date.now() + 2 * 3_600_000).toISOString();
  const { error } = await ctx.supabase
    .from("appointments")
    .update({
      deposit_status: "pending",
      transfer_last5: null,
      deposit_due_at: newDueAt,
      updated_at: new Date().toISOString(),
    })
    .eq("id", appointment.id)
    .eq("shop_id", ctx.shop.id);
  if (error) return { ok: false, error: "更新訂金狀態失敗，請稍後再試。" };

  await scheduleDepositNotification(ctx.supabase, {
    shopId: ctx.shop.id,
    customerId: appointment.customer_id,
    appointmentId: appointment.id,
    kind: "deposit_rejected",
    payload: {
      serviceName: appointment.service_name,
      startsAt: appointment.starts_at,
      depositAmount: Number(appointment.deposit_amount ?? 0),
      newDueAt,
      appointmentId: appointment.id,
    },
  });

  revalidatePath("/admin/deposits");
  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  return {
    ok: true,
    message: "已退回待匯款，匯款期限延長 2 小時，並寄信請客人確認末五碼。",
  };
}

export async function markDepositRefundedAction(input: {
  appointmentId?: unknown;
}): Promise<DepositActionResult> {
  const ctx = await loadContext();
  if (!ctx.ok) return ctx;
  const appointmentId = String(input?.appointmentId ?? "").trim();
  if (!appointmentId) return { ok: false, error: "缺少預約編號。" };

  const appointment = await loadAppointment(
    ctx.supabase,
    ctx.shop.id,
    appointmentId,
  );
  if (!appointment) return { ok: false, error: "找不到這筆預約。" };
  if (normalizeDepositStatus(appointment.deposit_status) !== "refunded") {
    return { ok: false, error: "只有已標記退款的預約可以操作。" };
  }

  const { error } = await ctx.supabase
    .from("appointments")
    .update({
      deposit_refunded_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", appointment.id)
    .eq("shop_id", ctx.shop.id);
  if (error) return { ok: false, error: "更新退款狀態失敗，請稍後再試。" };

  revalidatePath("/admin/deposits");
  return { ok: true, message: "已標記為已退款。" };
}

export async function updateDepositStatusAction(input: {
  appointmentId?: unknown;
  depositStatus?: unknown;
}): Promise<DepositActionResult> {
  const ctx = await loadContext();
  if (!ctx.ok) return ctx;
  const appointmentId = String(input?.appointmentId ?? "").trim();
  const rawStatus = String(input?.depositStatus ?? "").trim();
  if (!appointmentId) return { ok: false, error: "缺少預約編號。" };
  if (!(DEPOSIT_STATUSES as readonly string[]).includes(rawStatus)) {
    return { ok: false, error: "訂金狀態不正確。" };
  }
  const nextStatus = rawStatus as DepositStatus;

  const appointment = await loadAppointment(
    ctx.supabase,
    ctx.shop.id,
    appointmentId,
  );
  if (!appointment) return { ok: false, error: "找不到這筆預約。" };

  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    deposit_status: nextStatus,
    updated_at: nowIso,
  };
  if (nextStatus === "pending") {
    patch.deposit_due_at = new Date(Date.now() + 2 * 3_600_000).toISOString();
  } else if (nextStatus === "confirmed" || nextStatus === "waived") {
    patch.deposit_due_at = null;
  }
  if (nextStatus === "refunded" && !appointment.deposit_refunded_at) {
    patch.deposit_refunded_at = null;
  }

  const { error } = await ctx.supabase
    .from("appointments")
    .update(patch)
    .eq("id", appointment.id)
    .eq("shop_id", ctx.shop.id);
  if (error) return { ok: false, error: "更新訂金狀態失敗，請稍後再試。" };

  revalidatePath("/admin/deposits");
  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  return { ok: true, message: "已更新訂金狀態。" };
}
