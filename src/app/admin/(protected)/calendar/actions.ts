"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  isPastSlot,
  isoToTaipeiParts,
  parseDateString,
  taipeiLocalToIso,
  timeToMinutes,
} from "@/lib/calendar";
import {
  computeCancelDepositUpdate,
  waiveAppointmentDeposit,
} from "@/lib/deposit-server";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { offerNextWaitlistForReleasedSlot } from "@/lib/waitlist-server";
import {
  handleAppointmentCancelled,
  handleAppointmentRescheduled,
} from "@/lib/notifications";
import {
  enqueueAppointmentCancelledLineNotification,
  enqueueAppointmentRescheduledLineNotification,
} from "@/lib/line-queue";

export type CalendarActionResult =
  | { ok: true }
  | { ok: false; error: string; conflicts?: string[] };

async function requireAdminOrRedirect() {
  if (!(await isAdminAuthenticated())) {
    redirect("/admin/login");
  }
}

async function getCurrentShopId(): Promise<string | null> {
  const settings = await getAdminShopSettings();
  return settings?.id ?? null;
}

function conflictTimeRange(startsAt: string, endsAt: string): string {
  return `${isoToTaipeiParts(startsAt).time}–${isoToTaipeiParts(endsAt).time}`;
}

export async function createAppointmentAction(input: {
  staffId: string;
  serviceId: string;
  date: string;
  startTime: string;
  customerName: string;
  customerPhone: string;
  note: string;
}): Promise<CalendarActionResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getCurrentShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  if (!parseDateString(input.date)) {
    return { ok: false, error: "日期格式不正確。" };
  }
  const startMinutes = timeToMinutes(input.startTime);
  if (startMinutes === null) {
    return { ok: false, error: "開始時間格式不正確。" };
  }
  if (isPastSlot(input.date, startMinutes)) {
    return { ok: false, error: "此時段已過，請選擇其他時間。" };
  }
  const customerName = input.customerName.trim();
  if (!customerName) return { ok: false, error: "請填寫客人姓名。" };
  if (!input.serviceId) return { ok: false, error: "請選擇服務項目。" };

  const [{ data: staff }, { data: service }, { data: override }] =
    await Promise.all([
      supabase
        .from("staff_members")
        .select("id")
        .eq("id", input.staffId)
        .eq("shop_id", shopId)
        .maybeSingle(),
      supabase
        .from("services")
        .select("id, name, duration_minutes, price, trial_price")
        .eq("id", input.serviceId)
        .eq("shop_id", shopId)
        .eq("is_active", true)
        .maybeSingle(),
      supabase
        .from("staff_services")
        .select("duration_minutes")
        .eq("shop_id", shopId)
        .eq("staff_id", input.staffId)
        .eq("service_id", input.serviceId)
        .maybeSingle(),
    ]);

  if (!staff) return { ok: false, error: "找不到指定的美容師。" };
  if (!service) return { ok: false, error: "找不到指定的服務項目。" };

  const durationMinutes =
    override?.duration_minutes ?? service.duration_minutes;
  if (
    !durationMinutes ||
    durationMinutes <= 0 ||
    durationMinutes % 30 !== 0
  ) {
    return { ok: false, error: "服務時長設定不正確。" };
  }

  const startsAt = taipeiLocalToIso(input.date, input.startTime);
  const endsAt = new Date(
    new Date(startsAt).getTime() + durationMinutes * 60_000,
  ).toISOString();

  // 衝突檢查：同美容師既有預約 + 同美容師或全店卡時段
  const [{ data: conflictAppointments }, { data: conflictBlocks }] =
    await Promise.all([
      supabase
        .from("appointments")
        .select("customer_name, service_name, starts_at, ends_at")
        .eq("shop_id", shopId)
        .eq("staff_id", input.staffId)
        .neq("status", "cancelled")
        .lt("starts_at", endsAt)
        .gt("ends_at", startsAt),
      supabase
        .from("schedule_blocks")
        .select("title, staff_id, starts_at, ends_at")
        .eq("shop_id", shopId)
        .or(`staff_id.eq.${input.staffId},staff_id.is.null`)
        .lt("starts_at", endsAt)
        .gt("ends_at", startsAt),
    ]);

  const conflicts: string[] = [
    ...(conflictAppointments ?? []).map(
      (item) =>
        `${conflictTimeRange(item.starts_at, item.ends_at)} 已有預約：${item.customer_name}（${item.service_name}）`,
    ),
    ...(conflictBlocks ?? []).map(
      (item) =>
        `${conflictTimeRange(item.starts_at, item.ends_at)} 已卡時段：${item.title}${item.staff_id === null ? "（全店）" : ""}`,
    ),
  ];

  if (conflicts.length > 0) {
    return { ok: false, error: "此時段與既有占用衝突。", conflicts };
  }

  const priceSnapshot =
    service.price ?? service.trial_price ?? null;

  const { error } = await supabase.from("appointments").insert({
    shop_id: shopId,
    staff_id: input.staffId,
    customer_id: null,
    service_id: input.serviceId,
    customer_name: customerName,
    customer_phone: input.customerPhone.trim() || null,
    service_name: service.name,
    price_snapshot: priceSnapshot,
    duration_minutes: durationMinutes,
    starts_at: startsAt,
    ends_at: endsAt,
    status: "confirmed",
    source: "manual",
    note: input.note.trim() || null,
    deposit_amount: 0,
    deposit_status: "waived",
  });

  if (error) {
    return { ok: false, error: "新增預約失敗，請稍後再試。" };
  }

  revalidatePath("/admin/calendar");
  return { ok: true };
}

export async function cancelAppointmentAction(input: {
  appointmentId: string;
}): Promise<CalendarActionResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getCurrentShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const { data: appointment } = await supabase
    .from("appointments")
    .select(
      "id, status, customer_id, customer_phone, staff_id, service_name, starts_at, ends_at, deposit_amount, deposit_status",
    )
    .eq("id", input.appointmentId)
    .eq("shop_id", shopId)
    .maybeSingle();

  if (!appointment) return { ok: false, error: "找不到這筆預約。" };
  if (appointment.status !== "confirmed") {
    return { ok: false, error: "只有已確認的預約可以取消。" };
  }

  const depositUpdate = await computeCancelDepositUpdate(supabase, {
    id: appointment.id,
    shop_id: shopId,
    customer_id: appointment.customer_id,
    starts_at: (appointment as { starts_at?: string }).starts_at ?? new Date().toISOString(),
    deposit_amount: (appointment as { deposit_amount?: number | null }).deposit_amount ?? 0,
    deposit_status: (appointment as { deposit_status?: string | null }).deposit_status ?? "none",
  });

  const { error } = await supabase
    .from("appointments")
    .update({
      status: "cancelled",
      ...depositUpdate,
      updated_at: new Date().toISOString(),
    })
    .eq("id", appointment.id)
    .eq("shop_id", shopId);

  if (error) {
    return { ok: false, error: "取消預約失敗，請稍後再試。" };
  }

  try {
    await handleAppointmentCancelled(supabase, {
      shopId,
      appointmentId: appointment.id,
      customerId: (appointment as { customer_id: string | null }).customer_id,
    });
  } catch {
    // 通知錯誤不影響取消結果
  }

  const cancelledRow = appointment as {
    customer_id?: string | null;
    customer_phone?: string | null;
    service_name?: string | null;
    starts_at?: string;
    ends_at?: string;
    staff_id?: string | null;
  };
  await enqueueAppointmentCancelledLineNotification(supabase, {
    shopId,
    appointmentId: appointment.id,
    customerId: cancelledRow.customer_id ?? null,
    customerPhone: cancelledRow.customer_phone ?? null,
    serviceName: cancelledRow.service_name ?? "預約服務",
    startsAt: cancelledRow.starts_at ?? new Date().toISOString(),
  });
  if (cancelledRow.starts_at && cancelledRow.ends_at && cancelledRow.staff_id) {
    await offerNextWaitlistForReleasedSlot(supabase, {
      shopId,
      startsAtIso: cancelledRow.starts_at,
      endsAtIso: cancelledRow.ends_at,
      staffId: cancelledRow.staff_id,
    });
  }

  revalidatePath("/admin/calendar");
  revalidatePath("/admin/deposits");
  revalidatePath("/admin/waitlist");
  revalidatePath("/admin/notifications");
  return { ok: true };
}

// 店家臨時改期：更新預約時間、寄既有改期通知，並建立 LINE 待核准佇列
export async function rescheduleAppointmentAction(input: {
  appointmentId: string;
  date: string;
  startTime: string;
}): Promise<CalendarActionResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getCurrentShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  if (!parseDateString(input.date)) {
    return { ok: false, error: "日期格式不正確。" };
  }
  const startMinutes = timeToMinutes(input.startTime);
  if (startMinutes === null || startMinutes % 30 !== 0) {
    return { ok: false, error: "時間格式不正確。" };
  }
  if (isPastSlot(input.date, startMinutes)) {
    return { ok: false, error: "此時段已過，請選擇其他時間。" };
  }

  const { data: appointment } = await supabase
    .from("appointments")
    .select(
      "id, status, customer_id, customer_phone, staff_id, service_name, starts_at, ends_at, duration_minutes",
    )
    .eq("id", input.appointmentId)
    .eq("shop_id", shopId)
    .maybeSingle();

  if (!appointment) return { ok: false, error: "找不到這筆預約。" };
  if (appointment.status !== "confirmed") {
    return { ok: false, error: "只有已確認的預約可以改期。" };
  }
  const row = appointment as {
    id: string;
    status: string;
    customer_id: string | null;
    customer_phone: string | null;
    staff_id: string | null;
    service_name: string | null;
    starts_at: string;
    ends_at: string;
    duration_minutes: number | null;
  };
  if (!row.staff_id) {
    return { ok: false, error: "此預約沒有可改期的美容師資料。" };
  }

  const startsAt = taipeiLocalToIso(input.date, input.startTime);
  const startMs = new Date(startsAt).getTime();
  const fallbackDuration =
    Math.round(
      (new Date(row.ends_at).getTime() - new Date(row.starts_at).getTime()) /
        60_000,
    ) || 60;
  const durationMinutes = Number(row.duration_minutes ?? fallbackDuration) || 60;
  const endsAt = new Date(startMs + durationMinutes * 60_000).toISOString();

  const [{ data: conflictAppointments }, { data: conflictBlocks }] =
    await Promise.all([
      supabase
        .from("appointments")
        .select("customer_name, service_name, starts_at, ends_at")
        .eq("shop_id", shopId)
        .eq("staff_id", row.staff_id)
        .neq("id", row.id)
        .neq("status", "cancelled")
        .lt("starts_at", endsAt)
        .gt("ends_at", startsAt),
      supabase
        .from("schedule_blocks")
        .select("title, staff_id, starts_at, ends_at")
        .eq("shop_id", shopId)
        .or(`staff_id.eq.${row.staff_id},staff_id.is.null`)
        .lt("starts_at", endsAt)
        .gt("ends_at", startsAt),
    ]);

  const conflicts = [
    ...((conflictAppointments ?? []) as {
      customer_name: string;
      service_name: string;
      starts_at: string;
      ends_at: string;
    }[]).map(
      (item) =>
        `${conflictTimeRange(item.starts_at, item.ends_at)} 已有預約：${item.customer_name}（${item.service_name}）`,
    ),
    ...((conflictBlocks ?? []) as {
      title: string;
      staff_id: string | null;
      starts_at: string;
      ends_at: string;
    }[]).map(
      (item) =>
        `${conflictTimeRange(item.starts_at, item.ends_at)} 已卡時段：${item.title}${item.staff_id === null ? "（全店）" : ""}`,
    ),
  ];
  if (conflicts.length > 0) {
    return { ok: false, error: "此時段與既有占用衝突。", conflicts };
  }

  const { error } = await supabase
    .from("appointments")
    .update({
      starts_at: startsAt,
      ends_at: endsAt,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id)
    .eq("shop_id", shopId)
    .eq("status", "confirmed");
  if (error) return { ok: false, error: "改期失敗，請稍後再試。" };

  try {
    await handleAppointmentRescheduled(supabase, {
      shopId,
      appointmentId: row.id,
      customerId: row.customer_id,
      oldStartsAt: row.starts_at,
      newStartsAt: startsAt,
    });
  } catch {
    // 通知錯誤不影響改期結果
  }
  await enqueueAppointmentRescheduledLineNotification(supabase, {
    shopId,
    appointmentId: row.id,
    customerId: row.customer_id,
    customerPhone: row.customer_phone,
    serviceName: row.service_name ?? "預約服務",
    oldStartsAt: row.starts_at,
    newStartsAt: startsAt,
  });

  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  revalidatePath("/admin/notifications");
  return { ok: true };
}

export async function waiveAppointmentDepositAction(input: {
  appointmentId: string;
}): Promise<CalendarActionResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getCurrentShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const appointmentId =
    typeof input.appointmentId === "string" ? input.appointmentId.trim() : "";
  if (!appointmentId) return { ok: false, error: "缺少預約編號。" };

  const result = await waiveAppointmentDeposit(supabase, {
    shopId,
    appointmentId,
    operator: "admin",
  });
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/admin/calendar");
  revalidatePath("/admin/deposits");
  revalidatePath("/my-bookings");
  return { ok: true };
}

export async function createBlockAction(input: {
  staffId: string | null;
  date: string;
  title: string;
  startTime: string;
  endTime: string;
}): Promise<CalendarActionResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getCurrentShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  if (!parseDateString(input.date)) {
    return { ok: false, error: "日期格式不正確。" };
  }
  const title = input.title.trim();
  if (!title) return { ok: false, error: "請填寫時段標題。" };

  const startMinutes = timeToMinutes(input.startTime);
  const endMinutes = timeToMinutes(input.endTime);
  if (startMinutes === null || endMinutes === null) {
    return { ok: false, error: "時間格式不正確。" };
  }
  if (endMinutes <= startMinutes) {
    return { ok: false, error: "結束時間需晚於開始時間。" };
  }
  if (isPastSlot(input.date, startMinutes)) {
    return { ok: false, error: "此時段已過，請選擇其他時間。" };
  }

  if (input.staffId) {
    const { data: staff } = await supabase
      .from("staff_members")
      .select("id")
      .eq("id", input.staffId)
      .eq("shop_id", shopId)
      .maybeSingle();
    if (!staff) return { ok: false, error: "找不到指定的美容師。" };
  }

  const startsAt = taipeiLocalToIso(input.date, input.startTime);
  const endsAt = taipeiLocalToIso(input.date, input.endTime);

  let appointmentQuery = supabase
    .from("appointments")
    .select("customer_name, service_name, starts_at, ends_at")
    .eq("shop_id", shopId)
    .neq("status", "cancelled")
    .lt("starts_at", endsAt)
    .gt("ends_at", startsAt);

  let blockQuery = supabase
    .from("schedule_blocks")
    .select("title, staff_id, starts_at, ends_at")
    .eq("shop_id", shopId)
    .lt("starts_at", endsAt)
    .gt("ends_at", startsAt);

  if (input.staffId) {
    appointmentQuery = appointmentQuery.eq("staff_id", input.staffId);
    blockQuery = blockQuery.or(
      `staff_id.eq.${input.staffId},staff_id.is.null`,
    );
  }

  const [{ data: conflictAppointments }, { data: conflictBlocks }] =
    await Promise.all([appointmentQuery, blockQuery]);

  const conflicts: string[] = [
    ...(conflictAppointments ?? []).map(
      (item) =>
        `${conflictTimeRange(item.starts_at, item.ends_at)} 已有預約：${item.customer_name}（${item.service_name}）`,
    ),
    ...(conflictBlocks ?? []).map(
      (item) =>
        `${conflictTimeRange(item.starts_at, item.ends_at)} 已卡時段：${item.title}${item.staff_id === null ? "（全店）" : ""}`,
    ),
  ];

  if (conflicts.length > 0) {
    return { ok: false, error: "此時段與既有占用衝突。", conflicts };
  }

  const { error } = await supabase.from("schedule_blocks").insert({
    shop_id: shopId,
    staff_id: input.staffId || null,
    title,
    starts_at: startsAt,
    ends_at: endsAt,
  });

  if (error) {
    return { ok: false, error: "新增卡時段失敗，請稍後再試。" };
  }

  revalidatePath("/admin/calendar");
  return { ok: true };
}

export async function deleteBlockAction(input: {
  blockId: string;
}): Promise<CalendarActionResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getCurrentShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const { data: block } = await supabase
    .from("schedule_blocks")
    .select("id, staff_id, starts_at, ends_at")
    .eq("id", input.blockId)
    .eq("shop_id", shopId)
    .maybeSingle();

  if (!block) return { ok: false, error: "找不到這個卡時段。" };

  const { error } = await supabase
    .from("schedule_blocks")
    .delete()
    .eq("id", block.id)
    .eq("shop_id", shopId);

  if (error) {
    return { ok: false, error: "刪除卡時段失敗，請稍後再試。" };
  }

  const deletedBlock = block as {
    staff_id: string | null;
    starts_at: string;
    ends_at: string;
  };
  await offerNextWaitlistForReleasedSlot(supabase, {
    shopId,
    startsAtIso: deletedBlock.starts_at,
    endsAtIso: deletedBlock.ends_at,
    staffId: deletedBlock.staff_id,
  });

  revalidatePath("/admin/calendar");
  revalidatePath("/admin/waitlist");
  return { ok: true };
}
