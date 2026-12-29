"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import {
  addDays,
  formatMinutes,
  isPastSlot,
  parseDateString,
  taipeiLocalToIso,
  timeToMinutes,
  todayInTaipei,
  withDefaultWorkingHours,
} from "@/lib/calendar";
import {
  isSlotAvailableForStaff,
  toBusyRanges,
  type AvailabilityHour,
  type BusyItem,
} from "@/lib/availability";
import {
  getCurrentCustomer,
  type CurrentCustomer,
} from "@/lib/customer-session";
import { computeCancelDepositUpdate } from "@/lib/deposit-server";
import { normalizeDepositStatus } from "@/lib/deposit";
import { getShopSettingsCached } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  handleAppointmentCancelled,
  handleAppointmentRescheduled,
} from "@/lib/notifications";
import {
  WAITLIST_ENTRY_SELECT,
  offerNextAfterEntry,
  offerNextWaitlistForReleasedSlot,
  type WaitlistEntryRow,
} from "@/lib/waitlist-server";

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

export type MyWaitlistItem = {
  id: string;
  serviceName: string;
  staffName: string;
  date: string;
  desiredStart: string;
  desiredEnd: string;
  durationMinutes: number;
  status: "waiting" | "offered";
  rank: number | null;
  claimDeadline: string | null;
  claimToken: string | null;
  offeredStart: string | null;
};

export type LookupBookingsResult =
  | {
      ok: true;
      phone: string;
      bookings: MyBookingItem[];
      waitlist: MyWaitlistItem[];
    }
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

function minutesBetween(start: string, end: string): number {
  const s = timeToMinutes(start);
  const e = timeToMinutes(end);
  return s !== null && e !== null && e > s ? e - s : 0;
}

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

type OwnershipScope = {
  phone: string | null;
  customerIds: string[];
  session: boolean;
};

async function findCustomerIdsByPhone(
  supabase: SupabaseClient,
  shopId: string,
  phone: string,
): Promise<string[]> {
  const phonePattern = `${phone.split("").join("%")}%`;
  const { data: customerRows } = await supabase
    .from("customers")
    .select("id, phone")
    .eq("shop_id", shopId)
    .ilike("phone", phonePattern)
    .limit(20);
  return ((customerRows ?? []) as { id: string; phone: string | null }[])
    .filter((row) => normalizePhone(String(row.phone ?? "")) === phone)
    .map((row) => row.id);
}

// 登入後一律以 session 客人為準，忽略前端傳入的手機；未登入才走原本手機查詢流程
async function resolveOwnershipScope(
  supabase: SupabaseClient,
  shopId: string,
  phoneInput: string,
): Promise<{ ok: true; scope: OwnershipScope } | { ok: false; error: string }> {
  const customer = await getCurrentCustomer();
  if (customer) {
    if (customer.shopId !== shopId) {
      return { ok: false, error: "登入資料與店家不符，請重新登入。" };
    }
    return {
      ok: true,
      scope: {
        phone: customer.phone ? normalizePhone(customer.phone) : null,
        customerIds: [customer.id],
        session: true,
      },
    };
  }
  const phone = normalizePhone(String(phoneInput ?? ""));
  if (!/^09\d{8}$/.test(phone)) {
    return { ok: false, error: "手機格式不正確。" };
  }
  return {
    ok: true,
    scope: {
      phone,
      customerIds: await findCustomerIdsByPhone(supabase, shopId, phone),
      session: false,
    },
  };
}

async function findOwnedAppointment(
  supabase: SupabaseClient,
  shopId: string,
  appointmentId: string,
  scope: OwnershipScope,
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
  const ownedByCustomer =
    Boolean(data.customer_id) &&
    scope.customerIds.includes(String(data.customer_id));
  const ownedByPhone =
    Boolean(scope.phone) &&
    normalizePhone(String(data.customer_phone ?? "")) === scope.phone;
  if (!ownedByCustomer && !ownedByPhone) return null;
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

type BookingRow = {
  id: string;
  service_name: string;
  staff_id: string | null;
  starts_at: string;
  ends_at: string;
  price_snapshot: number | null;
  status: string;
  customer_id?: string | null;
  customer_phone: string | null;
  deposit_amount?: number | null;
  deposit_status?: string | null;
  deposit_due_at?: string | null;
  transfer_last5?: string | null;
};

async function lookupBookingsInternal(
  phoneInput: string,
  sessionCustomer: CurrentCustomer | null,
): Promise<LookupBookingsResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "系統尚未完成設定，請稍後再試。" };

  const rawPhone = sessionCustomer
    ? normalizePhone(String(sessionCustomer.phone ?? ""))
    : normalizePhone(phoneInput);
  const phone = /^09\d{8}$/.test(rawPhone) ? rawPhone : "";
  if (!sessionCustomer && !phone) {
    return { ok: false, error: "請輸入手機號碼，例如 0912345678。" };
  }

  const cachedShop = await getShopSettingsCached();
  const shop = cachedShop ? { id: cachedShop.id } : await getShop(supabase);
  if (!shop) return { ok: false, error: "找不到店家資料。" };
  if (sessionCustomer && sessionCustomer.shopId !== shop.id) {
    return { ok: false, error: "登入資料與店家不符，請重新登入。" };
  }

  const customerIds = sessionCustomer
    ? [sessionCustomer.id]
    : phone
      ? await findCustomerIdsByPhone(supabase, shop.id, phone)
      : [];

  // 以數位間隔比對，可涵蓋含空格或連字號的舊格式手機
  const phonePattern = phone ? `${phone.split("").join("%")}%` : "";
  const appointmentSelect =
    "id, service_name, staff_id, starts_at, ends_at, price_snapshot, status, customer_id, customer_phone, deposit_amount, deposit_status, deposit_due_at, transfer_last5";
  const waitlistPromise =
    customerIds.length > 0
      ? supabase
          .from("waitlist_entries")
          .select(WAITLIST_ENTRY_SELECT)
          .eq("shop_id", shop.id)
          .in("customer_id", customerIds)
          .in("status", ["waiting", "offered"])
          .order("created_at", { ascending: true })
          .limit(50)
      : Promise.resolve({ data: [], error: null });
  const [byCustomerRes, byPhoneRes, waitlistRes] = await Promise.all([
    customerIds.length > 0
      ? supabase
          .from("appointments")
          .select(appointmentSelect)
          .eq("shop_id", shop.id)
          .in("customer_id", customerIds)
          .order("starts_at", { ascending: true })
          .limit(100)
      : Promise.resolve({ data: [], error: null }),
    phone
      ? supabase
          .from("appointments")
          .select(appointmentSelect)
          .eq("shop_id", shop.id)
          .ilike("customer_phone", phonePattern)
          .order("starts_at", { ascending: true })
          .limit(100)
      : Promise.resolve({ data: [], error: null }),
    waitlistPromise,
  ]);

  if (byCustomerRes.error && byPhoneRes.error) {
    return { ok: false, error: "查詢預約失敗，請稍後再試。" };
  }

  const merged = new Map<string, BookingRow>();
  for (const row of (byCustomerRes.data ?? []) as BookingRow[]) {
    merged.set(row.id, row);
  }
  for (const row of (byPhoneRes.data ?? []) as BookingRow[]) {
    if (phone && normalizePhone(String(row.customer_phone ?? "")) !== phone) {
      continue;
    }
    merged.set(row.id, row);
  }
  const matched = Array.from(merged.values()).sort(
    (a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
  );

  const waitlistRows = waitlistRes.error
    ? []
    : ((waitlistRes.data ?? []) as (WaitlistEntryRow & {
        offered_staff_id: string | null;
      })[]);
  const waitlistStaffIds = waitlistRows
    .map((row) => row.offered_staff_id ?? row.staff_id)
    .filter((id): id is string => Boolean(id));
  const appointmentStaffIds = matched
    .map((row) => row.staff_id)
    .filter((id): id is string => Boolean(id));
  const allStaffIds = Array.from(
    new Set([...appointmentStaffIds, ...waitlistStaffIds]),
  );
  const serviceIds = Array.from(
    new Set(waitlistRows.map((row) => row.service_id)),
  );

  const rankRequests = new Map<
    string,
    { date: string; serviceId: string; createdAt: string }
  >();
  for (const row of waitlistRows) {
    if (row.status !== "waiting") continue;
    const rankKey = `${row.date}:${row.service_id}`;
    if (!rankRequests.has(rankKey)) {
      rankRequests.set(rankKey, {
        date: row.date,
        serviceId: row.service_id,
        createdAt: row.created_at,
      });
    }
  }
  const rankKeys = Array.from(rankRequests.keys());
  const rankPromise: Promise<[string, number][]> = Promise.all(
    rankKeys.map(async (key) => {
      const request = rankRequests.get(key);
      if (!request) return [key, 0] as [string, number];
      const { count } = await supabase
        .from("waitlist_entries")
        .select("id", { count: "exact", head: true })
        .eq("shop_id", shop.id)
        .eq("date", request.date)
        .eq("service_id", request.serviceId)
        .eq("status", "waiting")
        .lte("created_at", request.createdAt);
      return [key, count ?? 0] as [string, number];
    }),
  );

  const [staffRes, serviceRes, rankEntries] = await Promise.all([
    allStaffIds.length > 0
      ? supabase
          .from("staff_members")
          .select("id, display_name")
          .in("id", allStaffIds)
      : Promise.resolve({ data: [], error: null }),
    serviceIds.length > 0
      ? supabase
          .from("services")
          .select("id, name, duration_minutes")
          .in("id", serviceIds)
      : Promise.resolve({ data: [], error: null }),
    rankPromise,
  ]);

  const staffNameById = new Map<string, string>();
  for (const row of (staffRes.data ?? []) as {
    id: string;
    display_name: string;
  }[]) {
    staffNameById.set(row.id, row.display_name);
  }
  const serviceMap = new Map(
    ((serviceRes.data ?? []) as {
      id: string;
      name: string;
      duration_minutes: number | null;
    }[]).map((row) => [row.id, row]),
  );
  const rankCache = new Map<string, number>(rankEntries);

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

  // 我的候補：登入以 session 客人 id、未登入以手機對應客人檔案
  const waitlist: MyWaitlistItem[] = [];
  for (const row of waitlistRows) {
    const serviceRow = serviceMap.get(row.service_id);
    const serviceName = serviceRow?.name ?? "服務";
    const staffId = row.offered_staff_id ?? row.staff_id;
    const rank =
      row.status === "waiting"
        ? (rankCache.get(`${row.date}:${row.service_id}`) ?? 1)
        : null;
    const desiredStartRaw = String(
      row.desired_start ?? row.earliest_start ?? "",
    ).slice(0, 5);
    const fallbackDuration = Number(serviceRow?.duration_minutes ?? 60) || 60;
    let durationMinutes = row.desired_end
      ? minutesBetween(desiredStartRaw, String(row.desired_end).slice(0, 5))
      : 0;
    if (durationMinutes <= 0) durationMinutes = fallbackDuration;
    const startMin = timeToMinutes(desiredStartRaw);
    const desiredEndRaw =
      row.desired_end && durationMinutes
        ? String(row.desired_end).slice(0, 5)
        : startMin !== null
          ? formatMinutes(startMin + durationMinutes)
          : "";
    waitlist.push({
      id: row.id,
      serviceName,
      staffName: staffId ? staffNameById.get(staffId) ?? "未指定" : "未指定",
      date: row.date,
      desiredStart: desiredStartRaw,
      desiredEnd: desiredEndRaw,
      durationMinutes,
      status: row.status === "offered" ? "offered" : "waiting",
      rank,
      claimDeadline: row.claim_deadline,
      claimToken: row.claim_token,
      offeredStart: row.offered_start,
    });
  }

  return { ok: true, phone, bookings, waitlist };
}

export async function lookupMyBookingsAction(
  phoneInput: string,
): Promise<LookupBookingsResult> {
  // 已登入者一律查自己，不可用參數查看別人資料
  const sessionCustomer = await getCurrentCustomer();
  if (sessionCustomer) {
    return lookupBookingsInternal("", sessionCustomer);
  }
  return lookupBookingsInternal(phoneInput, null);
}

export async function lookupMyBookingsForSessionAction(): Promise<LookupBookingsResult> {
  const sessionCustomer = await getCurrentCustomer();
  if (!sessionCustomer) {
    return { ok: false, error: "請先使用 LINE 登入。" };
  }
  return lookupBookingsInternal("", sessionCustomer);
}

export async function cancelMyWaitlistEntryAction(input: {
  phone: string;
  entryId: string;
}): Promise<SimpleActionResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "系統尚未完成設定，請稍後再試。" };
  const shop = await getShop(supabase);
  if (!shop) return { ok: false, error: "找不到店家資料。" };
  const scopeResult = await resolveOwnershipScope(
    supabase,
    shop.id,
    String(input.phone ?? ""),
  );
  if (!scopeResult.ok) return scopeResult;
  const { customerIds } = scopeResult.scope;
  if (customerIds.length === 0) {
    return { ok: false, error: "找不到這筆候補資料。" };
  }

  const { data: entryData } = await supabase
    .from("waitlist_entries")
    .select(WAITLIST_ENTRY_SELECT)
    .eq("id", input.entryId)
    .eq("shop_id", shop.id)
    .in("customer_id", customerIds)
    .maybeSingle();
  if (!entryData) return { ok: false, error: "找不到這筆候補資料。" };
  const entry = entryData as WaitlistEntryRow;
  if (!["waiting", "offered"].includes(entry.status)) {
    return { ok: false, error: "這筆候補目前無法取消。" };
  }

  const { data: updated, error } = await supabase
    .from("waitlist_entries")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", entry.id)
    .eq("shop_id", shop.id)
    .in("status", ["waiting", "offered"])
    .select("id");
  if (error || !updated || updated.length === 0) {
    return { ok: false, error: "取消候補失敗，請稍後再試。" };
  }

  if (entry.status === "offered") {
    await offerNextAfterEntry(supabase, entry);
  }

  revalidatePath("/admin/waitlist");
  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  return { ok: true };
}

export async function cancelMyBookingAction(input: {
  phone: string;
  appointmentId: string;
}): Promise<SimpleActionResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "系統尚未完成設定，請稍後再試。" };
  const shop = await getShop(supabase);
  if (!shop) return { ok: false, error: "找不到店家資料。" };
  const scopeResult = await resolveOwnershipScope(
    supabase,
    shop.id,
    String(input.phone ?? ""),
  );
  if (!scopeResult.ok) return scopeResult;

  const appointment = await findOwnedAppointment(
    supabase,
    shop.id,
    input.appointmentId,
    scopeResult.scope,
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

  if (appointment.staff_id && appointment.ends_at) {
    await offerNextWaitlistForReleasedSlot(supabase, {
      shopId: shop.id,
      startsAtIso: appointment.starts_at,
      endsAtIso: appointment.ends_at,
      staffId: appointment.staff_id,
    });
  }

  revalidatePath("/admin/calendar");
  revalidatePath("/admin/deposits");
  revalidatePath("/admin/waitlist");
  revalidatePath("/my-bookings");
  return { ok: true };
}

export async function getRescheduleOptionsAction(input: {
  phone: string;
  appointmentId: string;
}): Promise<RescheduleOptionsResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "系統尚未完成設定，請稍後再試。" };
  const shop = await getShop(supabase);
  if (!shop) return { ok: false, error: "找不到店家資料。" };
  const scopeResult = await resolveOwnershipScope(
    supabase,
    shop.id,
    String(input.phone ?? ""),
  );
  if (!scopeResult.ok) return scopeResult;

  const appointment = await findOwnedAppointment(
    supabase,
    shop.id,
    input.appointmentId,
    scopeResult.scope,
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

  const rawHours: AvailabilityHour[] = ((hoursResult.data ?? []) as {
    staff_id: string;
    weekday: number;
    start_time: string;
    end_time: string;
    is_working: boolean;
  }[]).map((row) => ({
    staffId: row.staff_id,
    weekday: Number(row.weekday),
    start: String(row.start_time).slice(0, 5),
    end: String(row.end_time).slice(0, 5),
    isWorking: row.is_working,
  }));
  const { hours, filledStaffIds } = withDefaultWorkingHours(
    rawHours,
    [appointment.staff_id],
    String(shop.open_time ?? "10:00"),
    String(shop.close_time ?? "19:00"),
  );
  if (filledStaffIds.length > 0) {
    console.info(
      "[reschedule-options-hours-fallback]",
      JSON.stringify({
        shopId: shop.id,
        appointmentId: appointment.id,
        filledStaffIds,
      }),
    );
  }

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
  const scopeResult = await resolveOwnershipScope(
    supabase,
    shop.id,
    String(input.phone ?? ""),
  );
  if (!scopeResult.ok) return scopeResult;

  const appointment = await findOwnedAppointment(
    supabase,
    shop.id,
    input.appointmentId,
    scopeResult.scope,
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
  if (isPastSlot(input.date, startMinutes)) {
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

  const rawHours: AvailabilityHour[] = ((hoursResult.data ?? []) as {
    staff_id: string;
    weekday: number;
    start_time: string;
    end_time: string;
    is_working: boolean;
  }[]).map((row) => ({
    staffId: row.staff_id,
    weekday: Number(row.weekday),
    start: String(row.start_time).slice(0, 5),
    end: String(row.end_time).slice(0, 5),
    isWorking: row.is_working,
  }));
  const { hours, filledStaffIds } = withDefaultWorkingHours(
    rawHours,
    [appointment.staff_id],
    String(shop.open_time ?? "10:00"),
    String(shop.close_time ?? "19:00"),
  );
  if (filledStaffIds.length > 0) {
    console.info(
      "[reschedule-hours-fallback]",
      JSON.stringify({
        shopId: shop.id,
        date: input.date,
        weekday: parsedDate.weekday,
        filledStaffIds,
      }),
    );
  }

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
