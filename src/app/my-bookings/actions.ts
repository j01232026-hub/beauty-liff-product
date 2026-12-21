"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import {
  addDays,
  parseDateString,
  taipeiLocalToIso,
  timeToMinutes,
  todayInTaipei,
} from "@/lib/calendar";
import {
  isSlotAvailableForStaff,
  toBusyRanges,
  type AvailabilityHour,
  type BusyItem,
} from "@/lib/availability";
import { computeCancelDepositUpdate } from "@/lib/deposit-server";
import { normalizeDepositStatus } from "@/lib/deposit";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  handleAppointmentCancelled,
  handleAppointmentRescheduled,
} from "@/lib/notifications";

export type MyBookingItem = {
  id: string;
  serviceName: string;
  staffName: string;
  startsAt: string;
  endsAt: string;
  priceSnapshot: number | null;
  status: string;
  canModify: boolean;
  depositAmount: number;
  depositStatus: string;
  depositDueAt: string | null;
  transferLast5: string | null;
};

export type LookupBookingsResult =
  | { ok: true; phone: string; bookings: MyBookingItem[] }
  | { ok: false; error: string };

export type SimpleActionResult = { ok: true } | { ok: false; error: string };

export type RescheduleOptions = {
  appointmentId: string;
  serviceName: string;
  staffId: string;
  staffName: string;
  durationMinutes: number;
  today: string;
  shop: {
    openTime: string;
    closeTime: string;
    closedWeekdays: number[];
  };
  hours: AvailabilityHour[];
  busy: BusyItem[];
};

export type RescheduleOptionsResult =
  | { ok: true; data: RescheduleOptions }
  | { ok: false; error: string };

function normalizePhone(value: string): string {
  return value.replace(/[\s-]/g, "");
}

async function getShop(supabase: SupabaseClient) {
  const { data } = await supabase
    .from("shops")
    .select("id, open_time, close_time, closed_weekdays")
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return data as {
    id: string;
    open_time: string | null;
    close_time: string | null;
    closed_weekdays: number[] | null;
  } | null;
}

async function findOwnedAppointment(
  supabase: SupabaseClient,
  shopId: string,
  appointmentId: string,
  phone: string,
) {
  const { data } = await supabase
    .from("appointments")
    .select(
      "id, shop_id, staff_id, customer_id, customer_phone, service_name, duration_minutes, price_snapshot, starts_at, ends_at, status, deposit_amount, deposit_status, deposit_due_at",
    )
    .eq("id", appointmentId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (!data) return null;
  if (normalizePhone(String(data.customer_phone ?? "")) !== phone) return null;
  return data as {
    id: string;
    shop_id: string;
    staff_id: string | null;
    customer_id: string | null;
    customer_phone: string | null;
    service_name: string;
    duration_minutes: number;
    price_snapshot: number | null;
    starts_at: string;
    ends_at: string;
    status: string;
    deposit_amount: number | null;
    deposit_status: string | null;
    deposit_due_at: string | null;
  };
}

export async function lookupMyBookingsAction(
  phoneInput: string,
): Promise<LookupBookingsResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "系統尚未完成設定，請稍後再試。" };

  const phone = normalizePhone(phoneInput);
  if (!/^09\d{8}$/.test(phone)) {
    return { ok: false, error: "請輸入手機號碼，例如 0912345678。" };
  }

  const shop = await getShop(supabase);
  if (!shop) return { ok: false, error: "找不到店家資料。" };

  // 以數位間隔比對，可涵蓋含空格或連字號的舊格式手機
  const phonePattern = `${phone.split("").join("%")}%`;
  const { data: rows, error } = await supabase
    .from("appointments")
    .select(
      "id, service_name, staff_id, starts_at, ends_at, price_snapshot, status, customer_phone, deposit_amount, deposit_status, deposit_due_at, transfer_last5",
    )
    .eq("shop_id", shop.id)
    .ilike("customer_phone", phonePattern)
    .order("starts_at", { ascending: true })
    .limit(100);

  if (error) return { ok: false, error: "查詢預約失敗，請稍後再試。" };

  const matched = ((rows ?? []) as {
    id: string;
    service_name: string;
    staff_id: string | null;
    starts_at: string;
    ends_at: string;
    price_snapshot: number | null;
    status: string;
    customer_phone: string | null;
    deposit_amount?: number | null;
    deposit_status?: string | null;
    deposit_due_at?: string | null;
    transfer_last5?: string | null;
  }[]).filter(
    (row) => normalizePhone(String(row.customer_phone ?? "")) === phone,
  );

  const staffIds = Array.from(
    new Set(
      matched
        .map((row) => row.staff_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const staffNameById = new Map<string, string>();
  if (staffIds.length > 0) {
    const { data: staffRows } = await supabase
      .from("staff_members")
      .select("id, display_name")
      .in("id", staffIds);
    for (const row of (staffRows ?? []) as {
      id: string;
      display_name: string;
    }[]) {
      staffNameById.set(row.id, row.display_name);
    }
  }

  const nowMs = Date.now();
  const bookings: MyBookingItem[] = matched.map((row) => ({
    id: row.id,
    serviceName: row.service_name,
    staffName:
      (row.staff_id && staffNameById.get(row.staff_id)) || "未指定",
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    priceSnapshot: row.price_snapshot,
    status: row.status,
    canModify:
      row.status === "confirmed" &&
      new Date(row.starts_at).getTime() > nowMs,
    depositAmount: Number(row.deposit_amount ?? 0),
    depositStatus: normalizeDepositStatus(row.deposit_status),
    depositDueAt: row.deposit_due_at ?? null,
    transferLast5: row.transfer_last5 ?? null,
  }));

  return { ok: true, phone, bookings };
}

export async function cancelMyBookingAction(input: {
  phone: string;
  appointmentId: string;
}): Promise<SimpleActionResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "系統尚未完成設定，請稍後再試。" };

  const phone = normalizePhone(input.phone);
  if (!/^09\d{8}$/.test(phone)) {
    return { ok: false, error: "手機格式不正確。" };
  }
  const shop = await getShop(supabase);
  if (!shop) return { ok: false, error: "找不到店家資料。" };

  const appointment = await findOwnedAppointment(
    supabase,
    shop.id,
    input.appointmentId,
    phone,
  );
  if (!appointment) return { ok: false, error: "找不到這筆預約。" };
  if (appointment.status !== "confirmed") {
    return { ok: false, error: "此預約目前無法取消。" };
  }
  if (new Date(appointment.starts_at).getTime() <= Date.now()) {
    return { ok: false, error: "已開始或已結束的預約無法取消。" };
  }

  const depositUpdate = await computeCancelDepositUpdate(supabase, {
    id: appointment.id,
    shop_id: appointment.shop_id,
    customer_id: appointment.customer_id,
    starts_at: appointment.starts_at,
    deposit_amount: appointment.deposit_amount,
    deposit_status: appointment.deposit_status,
  });

  const { error } = await supabase
    .from("appointments")
    .update({
      status: "cancelled",
      ...depositUpdate,
      updated_at: new Date().toISOString(),
    })
    .eq("id", appointment.id)
    .eq("shop_id", shop.id)
    .eq("status", "confirmed");
  if (error) return { ok: false, error: "取消預約失敗，請稍後再試。" };

  try {
    await handleAppointmentCancelled(supabase, {
      shopId: shop.id,
      appointmentId: appointment.id,
      customerId: appointment.customer_id,
    });
  } catch {
    // 通知錯誤不影響取消結果
  }

  revalidatePath("/admin/calendar");
  revalidatePath("/admin/deposits");
  revalidatePath("/my-bookings");
  return { ok: true };
}

export async function getRescheduleOptionsAction(input: {
  phone: string;
  appointmentId: string;
}): Promise<RescheduleOptionsResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "系統尚未完成設定，請稍後再試。" };

  const phone = normalizePhone(input.phone);
  if (!/^09\d{8}$/.test(phone)) {
    return { ok: false, error: "手機格式不正確。" };
  }
  const shop = await getShop(supabase);
  if (!shop) return { ok: false, error: "找不到店家資料。" };

  const appointment = await findOwnedAppointment(
    supabase,
    shop.id,
    input.appointmentId,
    phone,
  );
  if (!appointment) return { ok: false, error: "找不到這筆預約。" };
  if (
    appointment.status !== "confirmed" ||
    new Date(appointment.starts_at).getTime() <= Date.now()
  ) {
    return { ok: false, error: "此預約目前無法改期。" };
  }
  if (!appointment.staff_id) {
    return { ok: false, error: "此預約沒有可改期的美容師資料。" };
  }

  const [staffResult, hoursResult] = await Promise.all([
    supabase
      .from("staff_members")
      .select("id, display_name")
      .eq("id", appointment.staff_id)
      .eq("shop_id", shop.id)
      .maybeSingle(),
    supabase
      .from("staff_working_hours")
      .select("staff_id, weekday, start_time, end_time, is_working")
      .eq("shop_id", shop.id)
      .eq("staff_id", appointment.staff_id),
  ]);

  if (!staffResult.data || hoursResult.error) {
    return { ok: false, error: "讀取可改期時段失敗，請稍後再試。" };
  }

  const today = todayInTaipei();
  const rangeStartIso = taipeiLocalToIso(today, "00:00");
  const rangeEndIso = taipeiLocalToIso(addDays(today, 30), "00:00");

  const [appointmentsResult, blocksResult] = await Promise.all([
    supabase
      .from("appointments")
      .select("staff_id, starts_at, ends_at")
      .eq("shop_id", shop.id)
      .eq("staff_id", appointment.staff_id)
      .neq("id", appointment.id)
      .neq("status", "cancelled")
      .lt("starts_at", rangeEndIso)
      .gt("ends_at", rangeStartIso),
    supabase
      .from("schedule_blocks")
      .select("staff_id, starts_at, ends_at")
      .eq("shop_id", shop.id)
      .or(
        `staff_id.eq.${appointment.staff_id},staff_id.is.null`,
      )
      .lt("starts_at", rangeEndIso)
      .gt("ends_at", rangeStartIso),
  ]);

  if (appointmentsResult.error || blocksResult.error) {
    return { ok: false, error: "讀取可改期時段失敗，請稍後再試。" };
  }

  const hours: AvailabilityHour[] = ((hoursResult.data ?? []) as {
    staff_id: string;
    weekday: number;
    start_time: string;
    end_time: string;
    is_working: boolean;
  }[]).map((row) => ({
    staffId: row.staff_id,
    weekday: row.weekday,
    start: String(row.start_time).slice(0, 5),
    end: String(row.end_time).slice(0, 5),
    isWorking: row.is_working,
  }));

  const busy: BusyItem[] = [
    ...((appointmentsResult.data ?? []) as {
      staff_id: string;
      starts_at: string;
      ends_at: string;
    }[]).map((row) => ({
      staffId: row.staff_id,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
    })),
    ...((blocksResult.data ?? []) as {
      staff_id: string | null;
      starts_at: string;
      ends_at: string;
    }[]).map((row) => ({
      staffId: row.staff_id,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
    })),
  ];

  return {
    ok: true,
    data: {
      appointmentId: appointment.id,
      serviceName: appointment.service_name,
      staffId: appointment.staff_id,
      staffName:
        (staffResult.data as { display_name: string }).display_name,
      durationMinutes: appointment.duration_minutes,
      today,
      shop: {
        openTime: String(shop.open_time ?? "10:00").slice(0, 5),
        closeTime: String(shop.close_time ?? "19:00").slice(0, 5),
        closedWeekdays: Array.isArray(shop.closed_weekdays)
          ? shop.closed_weekdays.map(Number)
          : [],
      },
      hours,
      busy,
    },
  };
}

export async function rescheduleMyBookingAction(input: {
  phone: string;
  appointmentId: string;
  date: string;
  startTime: string;
}): Promise<SimpleActionResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "系統尚未完成設定，請稍後再試。" };

  const phone = normalizePhone(input.phone);
  if (!/^09\d{8}$/.test(phone)) {
    return { ok: false, error: "手機格式不正確。" };
  }
  const parsedDate = parseDateString(input.date);
  if (!parsedDate) return { ok: false, error: "日期格式不正確。" };
  const today = todayInTaipei();
  if (input.date < today || input.date >= addDays(today, 30)) {
    return { ok: false, error: "僅開放改期至未來 30 天內的時段。" };
  }
  const startMinutes = timeToMinutes(input.startTime);
  if (startMinutes === null || startMinutes % 30 !== 0) {
    return { ok: false, error: "時間格式不正確。" };
  }

  const shop = await getShop(supabase);
  if (!shop) return { ok: false, error: "找不到店家資料。" };

  const appointment = await findOwnedAppointment(
    supabase,
    shop.id,
    input.appointmentId,
    phone,
  );
  if (!appointment) return { ok: false, error: "找不到這筆預約。" };
  if (appointment.status !== "confirmed") {
    return { ok: false, error: "此預約目前無法改期。" };
  }
  if (!appointment.staff_id) {
    return { ok: false, error: "此預約沒有可改期的美容師資料。" };
  }

  const closedWeekdays = Array.isArray(shop.closed_weekdays)
    ? shop.closed_weekdays.map(Number)
    : [];
  if (closedWeekdays.includes(parsedDate.weekday)) {
    return { ok: false, error: "當天為公休日，請選擇其他日期。" };
  }

  const shopOpenMinutes = timeToMinutes(
    String(shop.open_time ?? "10:00").slice(0, 5),
  );
  const shopCloseMinutes = timeToMinutes(
    String(shop.close_time ?? "19:00").slice(0, 5),
  );
  if (shopOpenMinutes === null || shopCloseMinutes === null) {
    return { ok: false, error: "店家營業時間設定不完整。" };
  }
  if (startMinutes < shopOpenMinutes || startMinutes >= shopCloseMinutes) {
    return { ok: false, error: "此時段無法預約，請選擇其他時間。" };
  }

  const startsAt = taipeiLocalToIso(input.date, input.startTime);
  const startMs = new Date(startsAt).getTime();
  if (startMs <= Date.now()) {
    return { ok: false, error: "此時段無法預約，請選擇其他時間。" };
  }
  const endsAt = new Date(
    startMs + appointment.duration_minutes * 60_000,
  ).toISOString();

  const [hoursResult, appointmentsResult, blocksResult] = await Promise.all([
    supabase
      .from("staff_working_hours")
      .select("staff_id, weekday, start_time, end_time, is_working")
      .eq("shop_id", shop.id)
      .eq("staff_id", appointment.staff_id),
    supabase
      .from("appointments")
      .select("staff_id, starts_at, ends_at")
      .eq("shop_id", shop.id)
      .eq("staff_id", appointment.staff_id)
      .neq("id", appointment.id)
      .neq("status", "cancelled")
      .lt("starts_at", endsAt)
      .gt("ends_at", startsAt),
    supabase
      .from("schedule_blocks")
      .select("staff_id, starts_at, ends_at")
      .eq("shop_id", shop.id)
      .or(
        `staff_id.eq.${appointment.staff_id},staff_id.is.null`,
      )
      .lt("starts_at", endsAt)
      .gt("ends_at", startsAt),
  ]);

  if (hoursResult.error || appointmentsResult.error || blocksResult.error) {
    return { ok: false, error: "改期失敗，請稍後再試。" };
  }

  const hours: AvailabilityHour[] = ((hoursResult.data ?? []) as {
    staff_id: string;
    weekday: number;
    start_time: string;
    end_time: string;
    is_working: boolean;
  }[]).map((row) => ({
    staffId: row.staff_id,
    weekday: row.weekday,
    start: String(row.start_time).slice(0, 5),
    end: String(row.end_time).slice(0, 5),
    isWorking: row.is_working,
  }));

  const busyItems: BusyItem[] = [
    ...((appointmentsResult.data ?? []) as {
      staff_id: string;
      starts_at: string;
      ends_at: string;
    }[]).map((row) => ({
      staffId: row.staff_id,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
    })),
    ...((blocksResult.data ?? []) as {
      staff_id: string | null;
      starts_at: string;
      ends_at: string;
    }[]).map((row) => ({
      staffId: row.staff_id,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
    })),
  ];
  const busyRanges = toBusyRanges(busyItems);

  const available = isSlotAvailableForStaff({
    dateStr: input.date,
    weekday: parsedDate.weekday,
    startMinutes,
    durationMinutes: appointment.duration_minutes,
    staffId: appointment.staff_id,
    hours,
    busyRanges,
    closedWeekdays,
    shopCloseMinutes,
    nowMs: Date.now(),
  });

  if (!available) {
    const conflict = busyRanges.some(
      (busy) =>
        (busy.staffId === appointment.staff_id || busy.staffId === null) &&
        busy.start < new Date(endsAt).getTime() &&
        busy.end > startMs,
    );
    return {
      ok: false,
      error: conflict
        ? "剛剛被預約了，請選其他時間。"
        : "此時段無法預約，請選擇其他時間。",
    };
  }

  const { error } = await supabase
    .from("appointments")
    .update({
      starts_at: startsAt,
      ends_at: endsAt,
      updated_at: new Date().toISOString(),
    })
    .eq("id", appointment.id)
    .eq("shop_id", shop.id)
    .eq("status", "confirmed");
  if (error) return { ok: false, error: "改期失敗，請稍後再試。" };

  try {
    await handleAppointmentRescheduled(supabase, {
      shopId: shop.id,
      appointmentId: appointment.id,
      customerId: appointment.customer_id,
      oldStartsAt: appointment.starts_at,
      newStartsAt: startsAt,
    });
  } catch {
    // 通知錯誤不影響改期結果
  }

  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  return { ok: true };
}
