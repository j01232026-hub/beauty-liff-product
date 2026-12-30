"use server";

import { revalidatePath } from "next/cache";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type SubmitLast5Result =
  | { ok: true; status: "submitted" }
  | { ok: false; error: string };

export async function submitTransferLast5Action(input: {
  appointmentId?: unknown;
  id?: unknown;
  last5?: unknown;
  transferLast5?: unknown;
  transfer_last5?: unknown;
}): Promise<SubmitLast5Result> {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "系統尚未完成設定，請稍後再試。" };
  }

  const appointmentId = String(
    input?.appointmentId ?? input?.id ?? "",
  ).trim();
  const rawLast5 = String(
    input?.last5 ?? input?.transferLast5 ?? input?.transfer_last5 ?? "",
  ).replace(/\s/g, "");
  if (!appointmentId) {
    return { ok: false, error: "找不到這筆預約資料。" };
  }
  if (!/^\d{5}$/.test(rawLast5)) {
    return { ok: false, error: "請輸入 5 位數字的匯款帳號末五碼。" };
  }

  const shop = await getCurrentShopSettings();
  if (!shop) {
    console.warn(
      "[book/success] transfer rejected",
      JSON.stringify({
        step: "resolve_shop",
        appointmentId,
        reason: "missing_or_invalid_shop",
      }),
    );
    return { ok: false, error: "找不到店家資料，請重新由店家連結進入。" };
  }

  const { data: appointment, error } = await supabase
    .from("appointments")
    .select(
      "id, shop_id, status, deposit_amount, deposit_status, deposit_due_at",
    )
    .eq("id", appointmentId)
    .eq("shop_id", shop.id)
    .maybeSingle();

  if (error || !appointment) {
    console.warn(
      "[book/success] transfer rejected",
      JSON.stringify({
        step: "load_appointment",
        shopId: shop.id,
        appointmentId,
        reason: "appointment_not_in_current_shop",
        error: error?.message ?? null,
      }),
    );
    return { ok: false, error: "找不到這筆預約資料。" };
  }
  if (appointment.status !== "confirmed") {
    return { ok: false, error: "此預約目前無法補送末五碼。" };
  }
  const depositStatus = String(appointment.deposit_status ?? "none");
  if (depositStatus === "confirmed") {
    return { ok: false, error: "訂金已經確認，不需再送出。" };
  }
  if (!["pending", "submitted"].includes(depositStatus)) {
    return { ok: false, error: "此預約目前無法補送末五碼。" };
  }
  const dueAt = appointment.deposit_due_at
    ? String(appointment.deposit_due_at)
    : null;
  if (dueAt && new Date(dueAt).getTime() < Date.now()) {
    return {
      ok: false,
      error: "已超過匯款期限，預約將自動取消，請重新預約。",
    };
  }

  const { error: updateError } = await supabase
    .from("appointments")
    .update({
      transfer_last5: rawLast5,
      deposit_status: "submitted",
      updated_at: new Date().toISOString(),
    })
    .eq("id", appointmentId)
    .eq("shop_id", shop.id)
    .eq("status", "confirmed");

  if (updateError) {
    return { ok: false, error: "送出失敗，請稍後再試。" };
  }

  revalidatePath(`/book/success/${appointmentId}`);
  revalidatePath("/my-bookings");
  revalidatePath("/admin/deposits");
  revalidatePath("/admin/calendar");
  return { ok: true, status: "submitted" };
}
