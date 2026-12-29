"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import {
  addDays,
  isPastSlot,
  parseDateString,
  taipeiLocalToIso,
  timeToMinutes,
  todayInTaipei,
  withDefaultWorkingHours,
  type WorkingHourRow,
} from "@/lib/calendar";
import { isPeakDate, normalizeDepositStatus } from "@/lib/deposit";
import { reserveWalletDepositWithBalance } from "@/lib/deposit-server";
import { getShopSettingsCached } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  enqueueDepositDueReminderLineNotification,
  enqueuePeakAttendanceLineNotification,
} from "@/lib/line-queue";
import {
  dispatchBookingConfirmationNotification,
  enqueueBookingCreatedNotifications,
} from "@/lib/notifications";
import { getWalletBalances } from "@/lib/wallet";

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

// 已在前一層並行查過客人是否存在；這裡只做必要的更新/新增（多半 0～1 次查詢）
async function upsertCustomerAfterLookup(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  existing: { id: string; name: string | null; email: string | null } | null,
  input: {
    shopId: string;
    name: string;
    phone: string;
    email: string;
    nowIso: string;
  },
): Promise<{ ok: true; customerId: string } | { ok: false; error: string }> {
  if (existing) {
    const nextEmail = input.email || existing.email || null;
    if (existing.name === input.name && (existing.email ?? null) === nextEmail) {
      return { ok: true, customerId: existing.id };
    }
    const { error: updateError } = await supabase
      .from("customers")
      .update({
        name: input.name,
        email: nextEmail,
        updated_at: input.nowIso,
      })
      .eq("id", existing.id)
      .eq("shop_id", input.shopId);
    if (updateError) {
      console.error("[create-booking] 客人資料更新失敗", {
        customerId: existing.id,
        message: updateError.message,
        code: updateError.code,
      });
    }
    return { ok: true, customerId: existing.id };
  }

  const { data: inserted, error: insertError } = await supabase
    .from("customers")
    .insert({
      shop_id: input.shopId,
      name: input.name,
      phone: input.phone,
      email: input.email || null,
    })
    .select("id")
    .maybeSingle();
  if (!insertError && inserted && (inserted as { id?: string }).id) {
    return { ok: true, customerId: String((inserted as { id: string }).id) };
  }

  console.error("[create-booking] 客人建立失敗", {
    shopId: input.shopId,
    message: insertError?.message,
    code: insertError?.code,
  });
  // 同時送出造成唯一鍵衝突：改查已建立資料
  const { data: retryCustomer } = await supabase
    .from("customers")
    .select("id")
    .eq("shop_id", input.shopId)
    .eq("phone", input.phone)
    .maybeSingle();
  if (retryCustomer && (retryCustomer as { id?: string }).id) {
    return {
      ok: true,
      customerId: String((retryCustomer as { id: string }).id),
    };
  }
  return { ok: false, error: "預約建立失敗，請稍後再試。" };
}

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
  // 候補認領已取得客人檔案 id，可省去再次查詢/upsert
  knownCustomerId?: string | null;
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

  // 同一請求／跨請求共用已快取的店家設定（含旺季設定），不重複查 shops
  const shop = await getShopSettingsCached();
  if (!shop) return { ok: false, error: "找不到店家資料。" };
  const shopId = shop.id;

  const parsedDate = parseDateString(input.date);
  if (!parsedDate) return { ok: false, error: "日期格式不正確。" };
  if (shop.closedWeekdays.includes(parsedDate.weekday)) {
    return { ok: false, error: "當天為公休日，請選擇其他日期。" };
  }

  // 互相不依賴的查詢一次並行：服務、美容師關聯、美容師、班表、候補保留、客人是否存在
  const [
    serviceResult,
    linksResult,
    membersResult,
    hoursResult,
    customerLookupResult,
    offeredResult,
  ] = await Promise.all([
      supabase
        .from("services")
        .select(
          "id, name, price, trial_price, duration_minutes, is_active, is_displayed, is_bookable",
        )
        .eq("id", input.serviceId)
        .eq("shop_id", shopId)
        .eq("is_active", true)
        .eq("is_displayed", true)
        .eq("is_bookable", true)
        .maybeSingle(),
      supabase
        .from("staff_services")
        .select("staff_id, duration_minutes")
        .eq("shop_id", shopId)
        .eq("service_id", input.serviceId),
      supabase
        .from("staff_members")
        .select("id, display_name, created_at")
        .eq("shop_id", shopId)
        .eq("is_active", true)
        .eq("is_service_provider", true)
        .order("created_at", { ascending: true }),
      supabase
        .from("staff_working_hours")
        .select("staff_id, weekday, start_time, end_time, is_working")
        .eq("shop_id", shopId),
      input.knownCustomerId
        ? Promise.resolve({ data: null, error: null })
        : supabase
            .from("customers")
            .select("id, name, email")
            .eq("shop_id", shopId)
            .eq("phone", phone)
            .maybeSingle(),
      (async () => {
        try {
          let offeredQuery = supabase
            .from("waitlist_entries")
            .select(
              "id, offered_start, offered_ends_at, offered_staff_id, service_id",
            )
            .eq("shop_id", shopId)
            .eq("date", input.date)
            .eq("status", "offered")
            .not("offered_start", "is", null);
          if (input.excludeWaitlistEntryId) {
            offeredQuery = offeredQuery.neq(
              "id",
              input.excludeWaitlistEntryId,
            );
          }
          return await offeredQuery;
        } catch (error) {
          return {
            data: null,
            error: {
              code: "42P01",
              message: error instanceof Error ? error.message : String(error),
            },
          };
        }
      })(),
    ]);

  const service = serviceResult.data as {
    id: string;
    name: string;
    price: number | null;
    trial_price: number | null;
    duration_minutes: number | null;
  } | null;
  if (!service) {
    return { ok: false, error: "此服務目前不開放線上預約。" };
  }

  const links = (linksResult.data ?? []) as {
    staff_id: string;
    duration_minutes: number | null;
  }[];
  if (links.length === 0) {
    return { ok: false, error: "此服務目前尚無可預約的美容師。" };
  }
  const linkByStaff = new Map(
    links.map((row) => [row.staff_id, row.duration_minutes]),
  );

  let candidates = ((membersResult.data ?? []) as {
    id: string;
    display_name: string;
    created_at: string;
  }[])
    .filter((member) => linkByStaff.has(member.id))
    .map((member) => ({
      id: member.id,
      name: member.display_name,
      durationMinutes:
        linkByStaff.get(member.id) ?? Number(service.duration_minutes ?? 60),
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
  if (isPastSlot(input.date, startMinutes)) {
    return { ok: false, error: "此時段已無法預約，請選其他時間。" };
  }

  const shopOpenMinutes = timeToMinutes(shop.openTime || "10:00");
  const shopCloseMinutes = timeToMinutes(shop.closeTime || "19:00");
  if (shopOpenMinutes !== null && startMinutes < shopOpenMinutes) {
    return { ok: false, error: "此時段已無法預約，請選其他時間。" };
  }
  const shopCloseMs =
    shopCloseMinutes !== null
      ? new Date(
          taipeiLocalToIso(input.date, formatTime(shopCloseMinutes)),
        ).getTime()
      : null;

  const rawHours: WorkingHourRow[] = ((hoursResult.data ?? []) as {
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
  const { hours: effectiveHours, filledStaffIds } = withDefaultWorkingHours(
    rawHours,
    candidates.map((candidate) => candidate.id),
    shop.openTime,
    shop.closeTime,
  );
  if (filledStaffIds.length > 0) {
    console.info(
      "[create-booking-hours-fallback]",
      JSON.stringify({
        shopId,
        date: input.date,
        weekday: parsedDate.weekday,
        filledStaffIds,
        shopOpen: shop.openTime,
        shopClose: shop.closeTime,
      }),
    );
  }
  const hoursByStaff = new Map<string, WorkingHourRow>();
  for (const row of effectiveHours) {
    if (row.weekday !== parsedDate.weekday) continue;
    hoursByStaff.set(row.staffId, row);
  }

  type EligibleCandidate = (typeof candidates)[number] & {
    endsAtMs: number;
    endsAtIso: string;
  };
  const eligible: EligibleCandidate[] = [];
  let sawScheduleRejection = false;
  for (const candidate of candidates) {
    const hourRow = hoursByStaff.get(candidate.id);
    if (!hourRow || !hourRow.isWorking) {
      sawScheduleRejection = true;
      continue;
    }
    const shiftStartMinutes = timeToMinutes(hourRow.start);
    const shiftEndMinutes = timeToMinutes(hourRow.end);
    if (
      shiftStartMinutes === null ||
      shiftEndMinutes === null ||
      shiftEndMinutes <= shiftStartMinutes
    ) {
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
    eligible.push({
      ...candidate,
      endsAtMs,
      endsAtIso: new Date(endsAtMs).toISOString(),
    });
  }

  // 候補保留占用（只查當天 offered，結束時間缺漏才補查服務時長）
  const offeredEntries = (
    offeredResult.error ? [] : (offeredResult.data ?? [])
  ) as {
    id: string;
    offered_start: string | null;
    offered_ends_at: string | null;
    offered_staff_id: string | null;
    service_id: string;
  }[];
  if (
    offeredResult.error &&
    offeredResult.error.code !== "42P01" &&
    offeredResult.error.code !== "PGRST204"
  ) {
    console.error("[create-booking] 查詢候補保留占用失敗", {
      date: input.date,
      message: offeredResult.error.message,
    });
  }
  const offeredDurationById = new Map<string, number>([
    [service.id, Number(service.duration_minutes ?? 60) || 60],
  ]);
  const missingDurationIds = Array.from(
    new Set(
      offeredEntries
        .filter(
          (entry) =>
            !entry.offered_ends_at &&
            !offeredDurationById.has(entry.service_id),
        )
        .map((entry) => entry.service_id),
    ),
  );
  if (missingDurationIds.length > 0) {
    const { data: durationRows } = await supabase
      .from("services")
      .select("id, duration_minutes")
      .eq("shop_id", shopId)
      .in("id", missingDurationIds);
    for (const row of (durationRows ?? []) as {
      id: string;
      duration_minutes: number | null;
    }[]) {
      offeredDurationById.set(row.id, Number(row.duration_minutes ?? 60) || 60);
    }
  }

  // 衝突查詢與客人資料更新/新增互不依賴，一起並行
  const nowIso = new Date().toISOString();
  const existingCustomer = customerLookupResult.error
    ? null
    : ((customerLookupResult.data ?? null) as {
        id: string;
        name: string | null;
        email: string | null;
      } | null);
  const customerPromise = input.knownCustomerId
    ? (async () => {
        const knownCustomerId = String(input.knownCustomerId);
        const { data: knownCustomer } = await supabase
          .from("customers")
          .select("id")
          .eq("id", knownCustomerId)
          .eq("shop_id", shopId)
          .maybeSingle();
        if (!knownCustomer) {
          return { ok: false as const, error: "找不到對應的客人資料。" };
        }
        if (input.excludeWaitlistEntryId) {
          const { data: entry } = await supabase
            .from("waitlist_entries")
            .select("id")
            .eq("id", input.excludeWaitlistEntryId)
            .eq("shop_id", shopId)
            .eq("customer_id", knownCustomerId)
            .maybeSingle();
          if (!entry) {
            return { ok: false as const, error: "候補資料不符，請重新操作。" };
          }
        }
        return { ok: true as const, customerId: knownCustomerId };
      })()
    : upsertCustomerAfterLookup(supabase, existingCustomer, {
        shopId,
        name: customerName,
        phone,
        email,
        nowIso,
      });
  const [conflictChecks, customerResult] = await Promise.all([
    Promise.all(
      eligible.map(async (candidate) => {
        const [appointmentsResult, blocksResult] = await Promise.all([
          supabase
            .from("appointments")
            .select("id")
            .eq("shop_id", shopId)
            .eq("staff_id", candidate.id)
            .neq("status", "cancelled")
            .lt("starts_at", candidate.endsAtIso)
            .gt("ends_at", startsAt)
            .limit(1),
          supabase
            .from("schedule_blocks")
            .select("id")
            .eq("shop_id", shopId)
            .or(`staff_id.eq.${candidate.id},staff_id.is.null`)
            .lt("starts_at", candidate.endsAtIso)
            .gt("ends_at", startsAt)
            .limit(1),
        ]);
        return { candidate, appointmentsResult, blocksResult };
      }),
    ),
    customerPromise,
  ]);
  if (!customerResult.ok) return customerResult;
  const customerId = customerResult.customerId;

  let chosen: EligibleCandidate | null = null;
  let sawOccupiedConflict = false;
  for (const check of conflictChecks) {
    const { candidate, appointmentsResult, blocksResult } = check;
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
      return startMs < oEnd && candidate.endsAtMs > oStart;
    });
    if (offeredConflict) {
      sawOccupiedConflict = true;
      continue;
    }
    chosen = candidate;
    break;
  }

  if (!chosen) {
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
  const chosenEndsAt = chosen.endsAtIso;

  const peakConfig = {
    peakMode: shop.peakMode,
    peakStartDate: shop.peakStartDate,
    peakEndDate: shop.peakEndDate,
    depositAmount: shop.peakDepositAmount,
    dueHours: shop.peakDepositDueHours,
    waiveMembers: shop.peakDepositWaiveMembers,
    allowDepositHold: shop.peakAllowDepositHold,
  };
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

  // 建立預約同時並行讀取儲值餘額（若需圈存）
  const needWalletCheck = Boolean(
    peakApplies &&
      peakConfig.waiveMembers &&
      peakConfig.allowDepositHold &&
      customerId &&
      depositAmount > 0,
  );
  const walletBalancesPromise = needWalletCheck && customerId
    ? getWalletBalances(supabase, shopId, customerId)
    : Promise.resolve(null);
  const trimmedNote = String(input.note ?? "").trim();
  const [insertResult, walletBalances] = await Promise.all([
    supabase
      .from("appointments")
      .insert({
        shop_id: shopId,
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
      .maybeSingle(),
    walletBalancesPromise,
  ]);

  const inserted = insertResult.data;
  const insertError = insertResult.error;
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
  const appointmentId = String((inserted as { id: string }).id);
  let depositStatus: string = peakApplies ? "pending" : "none";

  // 儲值會員自動圈存訂金：餘額足夠且店家開啟免匯款時直接確認
  if (
    peakApplies &&
    peakConfig.waiveMembers &&
    peakConfig.allowDepositHold &&
    customerId &&
    depositAmount > 0 &&
    walletBalances?.ok &&
    walletBalances.balances.stored_value >= depositAmount
  ) {
    const reserved = await reserveWalletDepositWithBalance(supabase, {
      shopId,
      customerId,
      appointmentId,
      amount: depositAmount,
      balance: walletBalances.balances.stored_value,
    });
    if (reserved) {
      const { error: updateError } = await supabase
        .from("appointments")
        .update({
          deposit_status: "confirmed",
          deposit_due_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", appointmentId)
        .eq("shop_id", shopId);
      if (!updateError) depositStatus = normalizeDepositStatus("confirmed");
    }
  }

  // 通知佇列寫入與寄信都在回應送出後由 after() 背景執行；失敗由 Cron 重試
  after(async () => {
    try {
      const { confirmationNotificationId } =
        await enqueueBookingCreatedNotifications(supabase, {
          shopId,
          customerId,
          appointmentId,
          startsAt,
          notificationConfirm: shop.notificationConfirm,
          notificationReminder: shop.notificationReminder,
          hasEmail: Boolean(email),
        });
      if (confirmationNotificationId) {
        await dispatchBookingConfirmationNotification(
          supabase,
          confirmationNotificationId,
        );
      }
      if (peakApplies) {
        await enqueuePeakAttendanceLineNotification(supabase, {
          shopId,
          appointmentId,
          customerId,
          customerPhone: phone,
          serviceName: service.name,
          startsAt,
        });
      }
      if (peakApplies && depositDueAt && depositAmount > 0) {
        const dueMs = new Date(depositDueAt).getTime();
        if (dueMs > Date.now() && dueMs <= Date.now() + 2 * 3_600_000) {
          await enqueueDepositDueReminderLineNotification(supabase, {
            shopId,
            appointmentId,
            customerId,
            customerPhone: phone,
            serviceName: service.name,
            startsAt,
            depositAmount,
            depositDueAt,
          });
        }
      }
    } catch (error) {
      console.error("[create-booking] 背景通知排程失敗（不影響預約）", {
        appointmentId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  revalidatePath("/admin/calendar");
  return {
    ok: true,
    appointmentId,
    depositRequired: peakApplies,
    depositStatus,
  };
}

function formatTime(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(normalized / 60)).padStart(2, "0")}:${String(normalized % 60).padStart(2, "0")}`;
}
