"use server";

import { revalidatePath } from "next/cache";
import {
  addDays,
  parseDateString,
  taipeiLocalToIso,
  timeToMinutes,
  todayInTaipei,
} from "@/lib/calendar";
import { isPeakDate, normalizeDepositStatus } from "@/lib/deposit";
import { reserveWalletDeposit } from "@/lib/deposit-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { scheduleBookingCreatedNotifications } from "@/lib/notifications";

export type CreateBookingResult =
  | {
      ok: true;
      appointmentId: string;
      depositRequired?: boolean;
      depositStatus?: string;
    }
  | {
      ok: false;
      error: string;
      code?: "conflict" | "slot_unavailable" | "system_error";
    };

const CONFLICT_MESSAGE = "剛剛被預約了，請選其他時間";

export async function createBookingAction(input: {
  serviceId: string;
  staffId: string | null;
  date: string;
  startTime: string;
  customerName: string;
  phone: string;
  email: string;
  note: string;
  // 候補認領時傳入自己的候補 id，衝突檢查排除自己的保留占用
  excludeWaitlistEntryId?: string | null;
}): Promise<CreateBookingResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "系統尚未完成設定，請稍後再試。" };
  }

  const customerName = input.customerName.trim();
  if (!customerName) return { ok: false, error: "請填寫姓名。" };
  const phone = input.phone.replace(/[\s-]/g, "");
  if (!/^09\d{8}$/.test(phone)) {
    return { ok: false, error: "手機格式不正確，請輸入例如 0912345678。" };
  }
  const email = String(input.email ?? "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "Email 格式不正確。" };
  }

  if (!parseDateString(input.date)) {
    return { ok: false, error: "日期格式不正確。" };
  }
  const today = todayInTaipei();
  if (input.date < today || input.date >= addDays(today, 30)) {
    return { ok: false, error: "僅開放預約未來 30 天內的時段。" };
  }
  const startMinutes = timeToMinutes(input.startTime);
  if (startMinutes === null || startMinutes % 30 !== 0) {
    return { ok: false, error: "時間格式不正確。" };
  }

  const { data: shop } = await supabase
    .from("shops")
    .select("id, open_time, close_time, closed_weekdays")
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!shop) return { ok: false, error: "找不到店家資料。" };

  const parsedDate = parseDateString(input.date);
  if (!parsedDate) return { ok: false, error: "日期格式不正確。" };
  const closedWeekdays: number[] = Array.isArray(shop.closed_weekdays)
    ? shop.closed_weekdays.map(Number)
    : [];
  if (closedWeekdays.includes(parsedDate.weekday)) {
    return { ok: false, error: "當天為公休日，請選擇其他日期。" };
  }

  const { data: service } = await supabase
    .from("services")
    .select(
      "id, name, price, trial_price, duration_minutes, is_active, is_displayed, is_bookable",
    )
    .eq("id", input.serviceId)
    .eq("shop_id", shop.id)
    .eq("is_active", true)
    .eq("is_displayed", true)
    .eq("is_bookable", true)
    .maybeSingle();
  if (!service) {
    return { ok: false, error: "此服務目前不開放線上預約。" };
  }

  const { data: linkRows } = await supabase
    .from("staff_services")
    .select("staff_id, duration_minutes")
    .eq("shop_id", shop.id)
    .eq("service_id", service.id);
  const links = (linkRows ?? []) as {
    staff_id: string;
    duration_minutes: number | null;
  }[];
  if (links.length === 0) {
    return { ok: false, error: "此服務目前尚無可預約的美容師。" };
  }

  const { data: memberRows } = await supabase
    .from("staff_members")
    .select("id, display_name, created_at")
    .eq("shop_id", shop.id)
    .eq("is_active", true)
    .eq("is_service_provider", true)
    .in(
      "id",
      links.map((row) => row.staff_id),
    )
    .order("created_at", { ascending: true });
  const linkByStaff = new Map(
    links.map((row) => [row.staff_id, row.duration_minutes]),
  );

  let candidates = ((memberRows ?? []) as {
    id: string;
    display_name: string;
    created_at: string;
  }[])
    .map((member) => ({
      id: member.id,
      name: member.display_name,
      durationMinutes:
        linkByStaff.get(member.id) ?? service.duration_minutes,
    }))
    .filter(
      (member) =>
        member.durationMinutes > 0 && member.durationMinutes % 30 === 0,
    );

  if (input.staffId) {
    candidates = candidates.filter((member) => member.id === input.staffId);
    if (candidates.length === 0) {
      return { ok: false, error: "所選美容師目前無法預約此服務。" };
    }
  }
  if (candidates.length === 0) {
    return { ok: false, error: "此服務目前尚無可預約的美容師。" };
  }

  const startsAt = taipeiLocalToIso(input.date, input.startTime);
  const startMs = new Date(startsAt).getTime();
  if (startMs <= Date.now()) {
    return { ok: false, error: "此時段已無法預約，請選其他時間。" };
  }

  const shopOpenMinutes = timeToMinutes(
    String(shop.open_time ?? "10:00").slice(0, 5),
  );
  const shopCloseMinutes = timeToMinutes(
    String(shop.close_time ?? "19:00").slice(0, 5),
  );
  if (
    shopOpenMinutes !== null &&
    startMinutes < shopOpenMinutes
  ) {
    return { ok: false, error: "此時段已無法預約，請選其他時間。" };
  }
  const shopCloseMs =
    shopCloseMinutes !== null
      ? new Date(taipeiLocalToIso(input.date, formatTime(shopCloseMinutes))).getTime()
      : null;

  const { data: hourRows } = await supabase
    .from("staff_working_hours")
    .select("staff_id, weekday, start_time, end_time, is_working")
    .eq("shop_id", shop.id)
    .eq("weekday", parsedDate.weekday)
    .in(
      "staff_id",
      candidates.map((member) => member.id),
    );

  type HourRow = {
    staff_id: string;
    start_time: string;
    end_time: string;
    is_working: boolean;
  };
  const hoursByStaff = new Map<string, HourRow>();
  for (const row of (hourRows ?? []) as HourRow[]) {
    hoursByStaff.set(row.staff_id, row);
  }

  let chosen: (typeof candidates)[number] | null = null;
  let chosenEndsAt: string | null = null;
  let sawOccupiedConflict = false;
  let sawScheduleRejection = false;

  // 候補認領中（offered）的時段視為占用（認領時排除自己的候補）
  let offeredEntries: {
    id: string;
    offered_start: string | null;
    offered_ends_at: string | null;
    offered_staff_id: string | null;
    service_id: string;
  }[] = [];
  const offeredDurationById = new Map<string, number>();
  try {
    let offeredQuery = supabase
      .from("waitlist_entries")
      .select(
        "id, offered_start, offered_ends_at, offered_staff_id, service_id",
      )
      .eq("shop_id", shop.id)
      .eq("date", input.date)
      .eq("status", "offered")
      .not("offered_start", "is", null);
    if (input.excludeWaitlistEntryId) {
      offeredQuery = offeredQuery.neq("id", input.excludeWaitlistEntryId);
    }
    const [offeredResult, durationResult] = await Promise.all([
      offeredQuery,
      supabase
        .from("services")
        .select("id, duration_minutes")
        .eq("shop_id", shop.id),
    ]);
    if (!offeredResult.error) {
      offeredEntries = (offeredResult.data ?? []) as typeof offeredEntries;
    } else if (
      offeredResult.error.code !== "42P01" &&
      offeredResult.error.code !== "PGRST204"
    ) {
      console.error("[create-booking] 查詢候補保留占用失敗", {
        date: input.date,
        message: offeredResult.error.message,
      });
    }
    for (const row of (durationResult.data ?? []) as {
      id: string;
      duration_minutes: number | null;
    }[]) {
      offeredDurationById.set(row.id, Number(row.duration_minutes ?? 60));
    }
  } catch {
    // 舊資料庫沒有 waitlist_entries 時忽略
  }

  for (const candidate of candidates) {
    const hourRow = hoursByStaff.get(candidate.id);
    if (!hourRow || !hourRow.is_working) {
      sawScheduleRejection = true;
      continue;
    }
    const shiftStartMinutes = timeToMinutes(
      String(hourRow.start_time).slice(0, 5),
    );
    const shiftEndMinutes = timeToMinutes(
      String(hourRow.end_time).slice(0, 5),
    );
    if (shiftStartMinutes === null || shiftEndMinutes === null) {
      sawScheduleRejection = true;
      continue;
    }
    if (shiftEndMinutes <= shiftStartMinutes) {
      sawScheduleRejection = true;
      continue;
    }

    const shiftStartMs = new Date(
      taipeiLocalToIso(input.date, formatTime(shiftStartMinutes)),
    ).getTime();
    const shiftEndMs = new Date(
      taipeiLocalToIso(input.date, formatTime(shiftEndMinutes)),
    ).getTime();
    const endsAtMs = startMs + candidate.durationMinutes * 60_000;

    if (startMs < shiftStartMs || endsAtMs > shiftEndMs) {
      sawScheduleRejection = true;
      continue;
    }
    if (shopCloseMs !== null && endsAtMs > shopCloseMs) {
      sawScheduleRejection = true;
      continue;
    }

    const candidateEndsIso = new Date(endsAtMs).toISOString();

    const [appointmentsResult, blocksResult] = await Promise.all([
      supabase
        .from("appointments")
        .select("id")
        .eq("shop_id", shop.id)
        .eq("staff_id", candidate.id)
        .neq("status", "cancelled")
        .lt("starts_at", candidateEndsIso)
        .gt("ends_at", startsAt)
        .limit(1),
      supabase
        .from("schedule_blocks")
        .select("id")
        .eq("shop_id", shop.id)
        .or(`staff_id.eq.${candidate.id},staff_id.is.null`)
        .lt("starts_at", candidateEndsIso)
        .gt("ends_at", startsAt)
        .limit(1),
    ]);
    if (appointmentsResult.error || blocksResult.error) {
      console.error("[create-booking] 檢查時段衝突失敗", {
        date: input.date,
        startTime: input.startTime,
        staffId: candidate.id,
        appointmentsError: appointmentsResult.error?.message,
        blocksError: blocksResult.error?.message,
      });
      return {
        ok: false,
        code: "system_error",
        error: "檢查時段時發生錯誤，請稍後再試。",
      };
    }

    if (
      (appointmentsResult.data ?? []).length > 0 ||
      (blocksResult.data ?? []).length > 0
    ) {
      sawOccupiedConflict = true;
      continue;
    }

    const offeredConflict = offeredEntries.some((entry) => {
      if (!entry.offered_start) return false;
      if (
        input.excludeWaitlistEntryId &&
        entry.id === input.excludeWaitlistEntryId
      ) {
        return false;
      }
      if (
        entry.offered_staff_id &&
        entry.offered_staff_id !== candidate.id
      ) {
        return false;
      }
      const oStart = new Date(entry.offered_start).getTime();
      const oEnd = entry.offered_ends_at
        ? new Date(entry.offered_ends_at).getTime()
        : oStart +
          (offeredDurationById.get(entry.service_id) ?? 60) * 60_000;
      return startMs < oEnd && endsAtMs > oStart;
    });
    if (offeredConflict) {
      sawOccupiedConflict = true;
      continue;
    }

    chosen = candidate;
    chosenEndsAt = candidateEndsIso;
    break;
  }

  if (!chosen || !chosenEndsAt) {
    if (sawOccupiedConflict) {
      return { ok: false, code: "conflict", error: CONFLICT_MESSAGE };
    }
    console.error("[create-booking] 無可預約時段（非占用衝突）", {
      date: input.date,
      startTime: input.startTime,
      serviceId: input.serviceId,
      staffId: input.staffId,
      sawScheduleRejection,
    });
    return {
      ok: false,
      code: "slot_unavailable",
      error: "此時段目前無法預約，請選其他時間。",
    };
  }

  // 以同店＋手機比對，更新或建立客人檔案
  const nowIso = new Date().toISOString();
  const { data: existingCustomer, error: customerLookupError } = await supabase
    .from("customers")
    .select("id, email")
    .eq("shop_id", shop.id)
    .eq("phone", phone)
    .maybeSingle();
  if (customerLookupError) {
    return { ok: false, error: "預約建立失敗，請稍後再試。" };
  }

  let customerId: string | null = null;
  if (existingCustomer) {
    customerId = existingCustomer.id as string;
    const { error: customerUpdateError } = await supabase
      .from("customers")
      .update({
        name: customerName,
        email: email || existingCustomer.email || null,
        updated_at: nowIso,
      })
      .eq("id", customerId)
      .eq("shop_id", shop.id);
    if (customerUpdateError) {
      return { ok: false, error: "預約建立失敗，請稍後再試。" };
    }
  } else {
    const { data: newCustomer, error: customerInsertError } = await supabase
      .from("customers")
      .insert({
        shop_id: shop.id,
        name: customerName,
        phone,
        email: email || null,
      })
      .select("id")
      .maybeSingle();
    if (customerInsertError || !newCustomer) {
      // 同時送出造成唯一鍵衝突時，重新查詢既有客人
      const { data: retryCustomer } = await supabase
        .from("customers")
        .select("id")
        .eq("shop_id", shop.id)
        .eq("phone", phone)
        .maybeSingle();
      if (!retryCustomer) {
        return { ok: false, error: "預約建立失敗，請稍後再試。" };
      }
      customerId = retryCustomer.id as string;
    } else {
      customerId = newCustomer.id as string;
    }
  }

  const trimmedNote = String(input.note ?? "").trim();

  // 旺季設定（獨立查詢，舊資料庫缺少欄位時不影響既有預約流程）
  let peakConfig = {
    peakMode: false,
    peakStartDate: "",
    peakEndDate: "",
    depositAmount: 300,
    dueHours: 2,
    waiveMembers: true,
  };
  try {
    const { data: peakRow, error: peakError } = await supabase
      .from("shops")
      .select(
        "peak_mode, peak_start_date, peak_end_date, peak_deposit_amount, peak_deposit_due_hours, peak_deposit_waive_members",
      )
      .eq("id", shop.id)
      .maybeSingle();
    if (!peakError && peakRow) {
      const row = peakRow as {
        peak_mode?: boolean | null;
        peak_start_date?: string | null;
        peak_end_date?: string | null;
        peak_deposit_amount?: number | null;
        peak_deposit_due_hours?: number | null;
        peak_deposit_waive_members?: boolean | null;
      };
      peakConfig = {
        peakMode: row.peak_mode === true,
        peakStartDate: String(row.peak_start_date ?? "").slice(0, 10),
        peakEndDate: String(row.peak_end_date ?? "").slice(0, 10),
        depositAmount:
          Number.isInteger(Number(row.peak_deposit_amount)) &&
          Number(row.peak_deposit_amount) > 0
            ? Number(row.peak_deposit_amount)
            : 300,
        dueHours:
          Number.isInteger(Number(row.peak_deposit_due_hours)) &&
          Number(row.peak_deposit_due_hours) > 0
            ? Number(row.peak_deposit_due_hours)
            : 2,
        waiveMembers: row.peak_deposit_waive_members !== false,
      };
    }
  } catch {
    // 舊資料庫：維持非旺季
  }

  const peakApplies = isPeakDate(
    {
      peakMode: peakConfig.peakMode,
      peakStartDate: peakConfig.peakStartDate,
      peakEndDate: peakConfig.peakEndDate,
    },
    input.date,
  );
  const depositAmount = peakApplies ? peakConfig.depositAmount : 0;
  const depositDueAt = peakApplies
    ? new Date(Date.now() + peakConfig.dueHours * 3_600_000).toISOString()
    : null;

  const { data: inserted, error: insertError } = await supabase
    .from("appointments")
    .insert({
      shop_id: shop.id,
      staff_id: chosen.id,
      customer_id: customerId,
      service_id: service.id,
      customer_name: customerName,
      customer_phone: phone,
      service_name: service.name,
      price_snapshot: service.price ?? service.trial_price ?? null,
      duration_minutes: chosen.durationMinutes,
      starts_at: startsAt,
      ends_at: chosenEndsAt,
      status: "confirmed",
      source: "customer",
      note: trimmedNote || null,
      deposit_amount: depositAmount,
      deposit_status: peakApplies ? "pending" : "none",
      deposit_due_at: depositDueAt,
    })
    .select("id")
    .maybeSingle();

  if (insertError || !inserted) {
    console.error("[create-booking] 建立預約失敗", {
      date: input.date,
      startTime: input.startTime,
      serviceId: input.serviceId,
      staffId: chosen.id,
      message: insertError?.message,
      code: insertError?.code,
    });
    return {
      ok: false,
      code: "system_error",
      error: "預約建立失敗，請稍後再試。",
    };
  }

  let depositStatus: string = peakApplies ? "pending" : "none";

  // 儲值會員自動圈存訂金：餘額足夠且店家開啟免匯款時直接確認
  if (
    peakApplies &&
    peakConfig.waiveMembers &&
    customerId &&
    depositAmount > 0
  ) {
    const reserved = await reserveWalletDeposit(supabase, {
      shopId: shop.id,
      customerId,
      appointmentId: inserted.id as string,
      amount: depositAmount,
    });
    if (reserved) {
      const { error: updateError } = await supabase
        .from("appointments")
        .update({
          deposit_status: "confirmed",
          deposit_due_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", inserted.id)
        .eq("shop_id", shop.id);
      if (!updateError) depositStatus = normalizeDepositStatus("confirmed");
    }
  }

  // 通知排程與寄信失敗不影響預約結果
  try {
    await scheduleBookingCreatedNotifications(supabase, {
      shopId: shop.id,
      customerId,
      appointmentId: inserted.id as string,
      startsAt,
    });
  } catch {
    // 忽略通知錯誤
  }

  revalidatePath("/admin/calendar");
  return {
    ok: true,
    appointmentId: inserted.id as string,
    depositRequired: peakApplies,
    depositStatus,
  };
}

function formatTime(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(normalized / 60)).padStart(2, "0")}:${String(normalized % 60).padStart(2, "0")}`;
}
