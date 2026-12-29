import { randomBytes } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatMinutes,
  isoToTaipeiParts,
  parseDateString,
  resolveShopWorkingRange,
  taipeiDayRange,
  taipeiLocalToIso,
  timeToMinutes,
  todayInTaipei,
} from "./calendar";
import { isEmailConfigured, sendEmail } from "./email";
import { resolveAppBaseUrl } from "./email-links";
import { renderWaitlistOfferEmail } from "./email-templates";
import { enqueueWaitlistClaimLineNotification } from "./line-queue";
import { loadShopSettingsById } from "./shop-settings";

export type WaitlistEntryRow = {
  id: string;
  shop_id: string;
  customer_id: string;
  service_id: string;
  staff_id: string | null;
  date: string;
  earliest_start: string;
  latest_start: string;
  desired_start?: string | null;
  desired_end?: string | null;
  status: string;
  offered_start: string | null;
  offered_ends_at: string | null;
  offered_released_start?: string | null;
  offered_released_end?: string | null;
  offered_staff_id: string | null;
  claim_deadline: string | null;
  claim_token: string | null;
  claimed_appointment_id?: string | null;
  created_at: string;
};

export const WAITLIST_ENTRY_SELECT =
  "id, shop_id, customer_id, service_id, staff_id, date, earliest_start, latest_start, desired_start, desired_end, status, offered_start, offered_ends_at, offered_released_start, offered_released_end, offered_staff_id, claim_deadline, claim_token, claimed_appointment_id, created_at";

// 候補的固定時段（開始～結束分鐘）；舊資料沒有 desired_* 時以 earliest_start + 服務時長回退
async function resolveDesiredWindow(
  supabase: SupabaseClient,
  entry: Pick<
    WaitlistEntryRow,
    | "shop_id"
    | "service_id"
    | "staff_id"
    | "earliest_start"
    | "desired_start"
    | "desired_end"
  >,
  staffId: string | null,
): Promise<{ startMinutes: number; endMinutes: number } | null> {
  const startRaw = String(
    entry.desired_start ?? entry.earliest_start ?? "",
  ).slice(0, 5);
  const startMinutes = timeToMinutes(startRaw);
  if (startMinutes === null) return null;
  let endMinutes: number | null = null;
  if (entry.desired_end) {
    endMinutes = timeToMinutes(String(entry.desired_end).slice(0, 5));
  }
  if (endMinutes === null) {
    const duration = await getServiceDurationMinutes(
      supabase,
      entry.shop_id,
      entry.service_id,
      staffId ?? entry.staff_id,
    );
    endMinutes = startMinutes + duration;
  }
  if (endMinutes <= startMinutes || endMinutes >= 1440) return null;
  return { startMinutes, endMinutes };
}

export function generateClaimToken(): string {
  return randomBytes(24).toString("hex");
}

export function timeMinutesFromPg(value: string): number {
  return timeToMinutes(String(value).slice(0, 5)) ?? 0;
}

export type WaitlistSlotConflictCheck =
  | { ok: true; conflict: boolean; reason: string | null }
  | { ok: false; error: string };

// 認領前檢查時段是否被「其他」預約、卡時段或其他候補保留占用（排除本筆候補自己）
// 查詢失敗會回傳 ok:false，呼叫端不可把系統錯誤當成時段被占用
export async function hasWaitlistSlotConflict(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    date: string;
    startIso: string;
    endIso: string;
    staffId: string;
    excludeWaitlistEntryId?: string | null;
  },
): Promise<WaitlistSlotConflictCheck> {
  try {
    const [appointmentsRes, blocksRes, offeredRes] = await Promise.all([
      supabase
        .from("appointments")
        .select("id")
        .eq("shop_id", input.shopId)
        .eq("staff_id", input.staffId)
        .neq("status", "cancelled")
        .lt("starts_at", input.endIso)
        .gt("ends_at", input.startIso)
        .limit(1),
      supabase
        .from("schedule_blocks")
        .select("id")
        .eq("shop_id", input.shopId)
        .or(`staff_id.eq.${input.staffId},staff_id.is.null`)
        .lt("starts_at", input.endIso)
        .gt("ends_at", input.startIso)
        .limit(1),
      supabase
        .from("waitlist_entries")
        .select(
          "id, offered_start, offered_ends_at, offered_staff_id, service_id",
        )
        .eq("shop_id", input.shopId)
        .eq("date", input.date)
        .eq("status", "offered")
        .not("offered_start", "is", null),
    ]);
    if (appointmentsRes.error) {
      return {
        ok: false,
        error: `appointments 查詢失敗：${appointmentsRes.error.message}`,
      };
    }
    if (blocksRes.error) {
      return {
        ok: false,
        error: `schedule_blocks 查詢失敗：${blocksRes.error.message}`,
      };
    }
    if (offeredRes.error) {
      return {
        ok: false,
        error: `waitlist_entries 查詢失敗：${offeredRes.error.message}`,
      };
    }

    const appointmentRows = (appointmentsRes.data ?? []) as { id: string }[];
    if (appointmentRows.length > 0) {
      return {
        ok: true,
        conflict: true,
        reason: `appointment:${appointmentRows[0].id}`,
      };
    }
    const blockRows = (blocksRes.data ?? []) as { id: string }[];
    if (blockRows.length > 0) {
      return {
        ok: true,
        conflict: true,
        reason: `schedule_block:${blockRows[0].id}`,
      };
    }

    const startMs = new Date(input.startIso).getTime();
    const endMs = new Date(input.endIso).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      return { ok: false, error: "候補時段時間格式不正確，無法檢查衝突。" };
    }

    const offeredRows = (offeredRes.data ?? []) as {
      id: string;
      offered_start: string;
      offered_ends_at: string | null;
      offered_staff_id: string | null;
      service_id: string;
    }[];
    for (const row of offeredRows) {
      if (
        input.excludeWaitlistEntryId &&
        row.id === input.excludeWaitlistEntryId
      ) {
        continue;
      }
      if (row.offered_staff_id && row.offered_staff_id !== input.staffId) {
        continue;
      }
      const oStart = new Date(row.offered_start).getTime();
      if (!Number.isFinite(oStart)) continue;
      let oEnd: number;
      if (row.offered_ends_at) {
        oEnd = new Date(row.offered_ends_at).getTime();
      } else {
        const duration = await getServiceDurationMinutes(
          supabase,
          input.shopId,
          row.service_id,
          row.offered_staff_id,
        );
        oEnd = oStart + duration * 60_000;
      }
      if (startMs < oEnd && endMs > oStart) {
        return {
          ok: true,
          conflict: true,
          reason: `waitlist_hold:${row.id}`,
        };
      }
    }
    return { ok: true, conflict: false, reason: null };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function getClaimHours(
  supabase: SupabaseClient,
  shopId: string,
): Promise<number> {
  try {
    const { data } = await supabase
      .from("shops")
      .select("waitlist_claim_hours")
      .eq("id", shopId)
      .maybeSingle();
    const value = Number(
      (data as { waitlist_claim_hours?: number | null } | null)
        ?.waitlist_claim_hours,
    );
    return Number.isInteger(value) && value > 0 ? value : 2;
  } catch {
    return 2;
  }
}

async function getServiceDurationMinutes(
  supabase: SupabaseClient,
  shopId: string,
  serviceId: string,
  staffId: string | null,
): Promise<number> {
  try {
    const { data: service } = await supabase
      .from("services")
      .select("duration_minutes")
      .eq("id", serviceId)
      .eq("shop_id", shopId)
      .maybeSingle();
    let duration = Number(
      (service as { duration_minutes?: number | null } | null)
        ?.duration_minutes ?? 60,
    );
    if (!Number.isFinite(duration) || duration <= 0) duration = 60;
    if (staffId) {
      const { data: staffService } = await supabase
        .from("staff_services")
        .select("duration_minutes")
        .eq("shop_id", shopId)
        .eq("staff_id", staffId)
        .eq("service_id", serviceId)
        .maybeSingle();
      const override = Number(
        (staffService as { duration_minutes?: number | null } | null)
          ?.duration_minutes,
      );
      if (Number.isFinite(override) && override > 0) duration = override;
    }
    return duration;
  } catch {
    return 60;
  }
}

async function sendWaitlistOfferEmail(
  supabase: SupabaseClient,
  input: {
    entryId: string;
    shopId: string;
    customerId: string;
    serviceId: string;
    staffId: string | null;
    offeredStart: string;
    claimDeadline: string;
    claimToken: string;
  },
): Promise<void> {
  try {
    const shop = await loadShopSettingsById(supabase, input.shopId);
    if (!shop || shop.id !== input.shopId) return;

    const { data: customer } = await supabase
      .from("customers")
      .select("name, email")
      .eq("id", input.customerId)
      .eq("shop_id", input.shopId)
      .maybeSingle();
    const email = String(
      (customer as { email?: string | null } | null)?.email ?? "",
    ).trim();
    if (!email) return;
    const customerName =
      String((customer as { name?: string | null } | null)?.name ?? "") ||
      "您好";

    const { data: service } = await supabase
      .from("services")
      .select("name")
      .eq("shop_id", input.shopId)
      .eq("id", input.serviceId)
      .maybeSingle();
    const serviceName =
      String((service as { name?: string | null } | null)?.name ?? "") ||
      "預約服務";

    let staffName = "";
    if (input.staffId) {
      const { data: staff } = await supabase
        .from("staff_members")
        .select("display_name")
        .eq("shop_id", input.shopId)
        .eq("id", input.staffId)
        .maybeSingle();
      staffName = String(
        (staff as { display_name?: string | null } | null)?.display_name ?? "",
      );
    }

    // 只存 token，不預先組 claimUrl；實際連結在寄送當下用共用函式與正式網址組裝
    const payload = {
      serviceName,
      offeredStart: input.offeredStart,
      staffName,
      claimDeadline: input.claimDeadline,
      claimToken: input.claimToken,
    };
    const nowIso = new Date().toISOString();

    // 防重複寄送：同一候補項目只寄一封 waitlist_offer
    const { data: existing } = await supabase
      .from("notifications")
      .select("id")
      .eq("shop_id", input.shopId)
      .eq("waitlist_entry_id", input.entryId)
      .eq("kind", "waitlist_offer")
      .maybeSingle();
    if (existing) return;

    const { data: notification, error: insertError } = await supabase
      .from("notifications")
      .insert({
        shop_id: input.shopId,
        customer_id: input.customerId,
        appointment_id: null,
        waitlist_entry_id: input.entryId,
        kind: "waitlist_offer",
        scheduled_at: nowIso,
        status: "pending",
        payload,
      })
      .select("id")
      .maybeSingle();
    if (insertError || !notification) return;
    const notificationId = (notification as { id: string }).id;

    const appUrl = resolveAppBaseUrl();
    if (!appUrl.ok) {
      await supabase
        .from("notifications")
        .update({
          error: appUrl.error.slice(0, 500),
          updated_at: new Date().toISOString(),
        })
        .eq("id", notificationId)
        .eq("shop_id", input.shopId);
      console.error("[waitlist] 未寄出候補通知，保留 pending 待網站網址設定修正", {
        notificationId,
        error: appUrl.error,
      });
      return;
    }

    if (!isEmailConfigured()) return;

    const content = renderWaitlistOfferEmail(shop, {
      customerName,
      serviceName,
      offeredStart: input.offeredStart,
      staffName: staffName || "未指定",
      claimDeadline: input.claimDeadline,
      claimToken: input.claimToken,
    });
    const result = await sendEmail({
      to: email,
      subject: content.subject,
      html: content.html,
      text: content.text,
      fromName: shop.name,
      replyTo: shop.contactEmail || undefined,
    });
    if (result.status === "sent") {
      await supabase
        .from("notifications")
        .update({
          status: "sent",
          sent_at: new Date().toISOString(),
          error: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", notificationId)
        .eq("shop_id", input.shopId);
    } else if (result.status === "failed") {
      await supabase
        .from("notifications")
        .update({
          status: "failed",
          error: result.error.slice(0, 500),
          attempts: 1,
          updated_at: new Date().toISOString(),
        })
        .eq("id", notificationId)
        .eq("shop_id", input.shopId);
    }
  } catch {
    // 寄信失敗不影響候補狀態
  }
}

// 釋出時段後，依登記順序取第一位符合的 waiting 候補並強制 offered + 寄信
export async function offerNextWaitlistForReleasedSlot(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    startsAtIso: string;
    endsAtIso: string;
    staffId: string | null;
  },
): Promise<string | null> {
  try {
    const releasedStartMs = new Date(input.startsAtIso).getTime();
    const releasedEndMs = new Date(input.endsAtIso).getTime();
    if (!Number.isFinite(releasedStartMs) || releasedEndMs <= releasedStartMs) {
      return null;
    }
    const parts = isoToTaipeiParts(input.startsAtIso);
    const releaseDate = parts.date;
    if (!parseDateString(releaseDate)) return null;

    const claimHours = await getClaimHours(supabase, input.shopId);
    const nowMs = Date.now();

    const { data: entries, error } = await supabase
      .from("waitlist_entries")
      .select(WAITLIST_ENTRY_SELECT)
      .eq("shop_id", input.shopId)
      .eq("date", releaseDate)
      .eq("status", "waiting")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(100);
    if (error || !entries?.length) return null;

    for (const raw of entries as WaitlistEntryRow[]) {
      // 美容師符合：候補不指定或相同
      let offeredStaffId: string | null = null;
      if (input.staffId) {
        if (raw.staff_id && raw.staff_id !== input.staffId) continue;
        offeredStaffId = input.staffId;
      } else {
        if (!raw.staff_id) continue;
        offeredStaffId = raw.staff_id;
      }

      // 固定時段：釋出空檔必須完整涵蓋 desired_start–desired_end，只涵蓋一部分不通知
      const window = await resolveDesiredWindow(supabase, raw, offeredStaffId);
      if (!window) continue;
      const desiredStartIso = taipeiLocalToIso(
        releaseDate,
        formatMinutes(window.startMinutes),
      );
      const desiredEndIso = taipeiLocalToIso(
        releaseDate,
        formatMinutes(window.endMinutes),
      );
      const desiredStartMs = new Date(desiredStartIso).getTime();
      const desiredEndMs = new Date(desiredEndIso).getTime();
      if (
        !Number.isFinite(desiredStartMs) ||
        !Number.isFinite(desiredEndMs) ||
        desiredStartMs < releasedStartMs ||
        desiredEndMs > releasedEndMs
      ) {
        continue;
      }

      // 通知前再次確認該固定時段確實沒有其他有效預約／卡時段／候補保留占用
      const conflictCheck = await hasWaitlistSlotConflict(supabase, {
        shopId: input.shopId,
        date: releaseDate,
        startIso: desiredStartIso,
        endIso: desiredEndIso,
        staffId: offeredStaffId,
        excludeWaitlistEntryId: raw.id,
      });
      if (!conflictCheck.ok) {
        console.error("[waitlist-offer] 衝突檢查失敗，略過此候補", {
          entryId: raw.id,
          error: conflictCheck.error,
        });
        continue;
      }
      if (conflictCheck.conflict) {
        console.warn("[waitlist-offer] 候補固定時段仍被占用，略過通知", {
          entryId: raw.id,
          reason: conflictCheck.reason,
        });
        continue;
      }

      // 認領期限：現在 + 店家設定小時，但不得晚於候補時段開始前 30 分鐘；已不足 30 分鐘標 expired 跳過
      const latestAllowedMs = desiredStartMs - 30 * 60_000;
      const deadlineMs = Math.min(
        nowMs + claimHours * 3_600_000,
        latestAllowedMs,
      );
      if (deadlineMs <= nowMs) {
        await supabase
          .from("waitlist_entries")
          .update({ status: "expired", updated_at: new Date().toISOString() })
          .eq("id", raw.id)
          .eq("shop_id", input.shopId)
          .eq("status", "waiting");
        continue;
      }

      // offered_start–offered_ends_at 為客人認領的固定時段（占用範圍）
      // offered_released_* 保留原始釋出空檔，放棄/逾時後下一位可用同一空檔比對
      const deadlineIso = new Date(deadlineMs).toISOString();
      const token = generateClaimToken();

      const { data: updated, error: updateError } = await supabase
        .from("waitlist_entries")
        .update({
          status: "offered",
          offered_start: desiredStartIso,
          offered_ends_at: desiredEndIso,
          offered_released_start: new Date(releasedStartMs).toISOString(),
          offered_released_end: new Date(releasedEndMs).toISOString(),
          offered_staff_id: offeredStaffId,
          claim_deadline: deadlineIso,
          claim_token: token,
          updated_at: new Date().toISOString(),
        })
        .eq("id", raw.id)
        .eq("shop_id", input.shopId)
        .eq("status", "waiting")
        .select("id");
      if (updateError || !updated || updated.length === 0) continue;

      await sendWaitlistOfferEmail(supabase, {
        entryId: raw.id,
        shopId: raw.shop_id,
        customerId: raw.customer_id,
        serviceId: raw.service_id,
        staffId: offeredStaffId,
        offeredStart: desiredStartIso,
        claimDeadline: deadlineIso,
        claimToken: token,
      });
      await enqueueWaitlistClaimLineNotification(supabase, {
        entryId: raw.id,
        shopId: raw.shop_id,
        customerId: raw.customer_id,
        serviceId: raw.service_id,
        offeredStart: desiredStartIso,
        claimDeadline: deadlineIso,
      });
      return raw.id;
    }
  } catch {
    // 候補通知失敗不影響取消流程
  }
  return null;
}

// 已 offered 的候補被放棄或逾時後，用同一釋出區間通知下一位
export async function offerNextAfterEntry(
  supabase: SupabaseClient,
  entry: Pick<
    WaitlistEntryRow,
    | "shop_id"
    | "service_id"
    | "staff_id"
    | "offered_start"
    | "offered_ends_at"
    | "offered_released_start"
    | "offered_released_end"
    | "offered_staff_id"
  >,
): Promise<string | null> {
  const startsAt = entry.offered_released_start ?? entry.offered_start;
  if (!startsAt) return null;
  let endsAt = entry.offered_released_end ?? entry.offered_ends_at;
  if (!endsAt) {
    const duration = await getServiceDurationMinutes(
      supabase,
      entry.shop_id,
      entry.service_id,
      entry.offered_staff_id ?? entry.staff_id,
    );
    endsAt = new Date(
      new Date(startsAt).getTime() + duration * 60_000,
    ).toISOString();
  }
  return offerNextWaitlistForReleasedSlot(supabase, {
    shopId: entry.shop_id,
    startsAtIso: startsAt,
    endsAtIso: endsAt,
    staffId: entry.offered_staff_id ?? entry.staff_id,
  });
}

// 原子更新 offered -> declined/expired，成功才釋出下一位
export async function closeOfferedWaitlistEntry(
  supabase: SupabaseClient,
  entry: WaitlistEntryRow,
  nextStatus: "declined" | "expired",
): Promise<{ closed: boolean; nextEntryId: string | null }> {
  const { data: updated, error } = await supabase
    .from("waitlist_entries")
    .update({ status: nextStatus, updated_at: new Date().toISOString() })
    .eq("id", entry.id)
    .eq("shop_id", entry.shop_id)
    .eq("status", "offered")
    .select("id");
  if (error || !updated || updated.length === 0) {
    return { closed: false, nextEntryId: null };
  }
  const nextEntryId = await offerNextAfterEntry(supabase, entry);
  return { closed: true, nextEntryId };
}

// 手動通知／檢查有無符合空位：檢查候補的固定時段（desired_start–desired_end）是否有空
export async function findFreeSlotForWaitlistEntry(
  supabase: SupabaseClient,
  entry: WaitlistEntryRow,
  shop: {
    id: string;
    openTime: string;
    closeTime: string;
    closedWeekdays: number[];
  },
): Promise<{ startIso: string; endIso: string; staffId: string } | null> {
  try {
    const parsedDate = parseDateString(entry.date);
    if (!parsedDate) return null;
    if (shop.closedWeekdays.includes(parsedDate.weekday)) return null;
    if (entry.date < todayInTaipei()) return null;

    const openMinutes = timeToMinutes(shop.openTime) ?? 10 * 60;
    const closeMinutes = timeToMinutes(shop.closeTime) ?? 19 * 60;
    const startMinutes = timeToMinutes(
      String(entry.desired_start ?? entry.earliest_start ?? "").slice(0, 5),
    );
    if (startMinutes === null) return null;
    if (startMinutes < openMinutes || startMinutes >= closeMinutes) return null;

    const candidateStaffIds: string[] = [];
    if (entry.staff_id) {
      candidateStaffIds.push(entry.staff_id);
    } else {
      const [staffRes, assignmentRes] = await Promise.all([
        supabase
          .from("staff_members")
          .select("id")
          .eq("shop_id", shop.id)
          .eq("is_active", true),
        supabase
          .from("staff_services")
          .select("staff_id")
          .eq("shop_id", shop.id)
          .eq("service_id", entry.service_id),
      ]);
      const activeIds = new Set(
        ((staffRes.data ?? []) as { id: string }[]).map((row) => row.id),
      );
      const assignedIds = new Set(
        ((assignmentRes.data ?? []) as { staff_id: string }[])
          .map((row) => row.staff_id)
          .filter((id) => activeIds.has(id)),
      );
      const pool =
        assignedIds.size > 0 ? Array.from(assignedIds) : Array.from(activeIds);
      for (const id of pool) candidateStaffIds.push(id);
    }
    if (candidateStaffIds.length === 0) return null;

    const dayRange = taipeiDayRange(entry.date);
    const [appointmentsRes, blocksRes, offeredRes] = await Promise.all([
      supabase
        .from("appointments")
        .select("staff_id, starts_at, ends_at")
        .eq("shop_id", shop.id)
        .neq("status", "cancelled")
        .gte("starts_at", dayRange.startIso)
        .lt("starts_at", dayRange.endIso),
      supabase
        .from("schedule_blocks")
        .select("staff_id, starts_at, ends_at")
        .eq("shop_id", shop.id)
        .lt("starts_at", dayRange.endIso)
        .gt("ends_at", dayRange.startIso),
      supabase
        .from("waitlist_entries")
        .select("offered_staff_id, offered_start, offered_ends_at")
        .eq("shop_id", shop.id)
        .eq("date", entry.date)
        .eq("status", "offered")
        .not("offered_start", "is", null),
    ]);

    const nowMs = Date.now();
    for (const staffId of candidateStaffIds) {
      let endMinutes = entry.desired_end
        ? timeToMinutes(String(entry.desired_end).slice(0, 5))
        : null;
      if (endMinutes === null) {
        const durationMinutes = await getServiceDurationMinutes(
          supabase,
          shop.id,
          entry.service_id,
          staffId,
        );
        endMinutes = startMinutes + durationMinutes;
      }
      if (endMinutes <= startMinutes || endMinutes >= 1440) continue;
      if (endMinutes > closeMinutes) continue;

      const { data: workingRows } = await supabase
        .from("staff_working_hours")
        .select("weekday, start_time, end_time, is_working")
        .eq("shop_id", shop.id)
        .eq("staff_id", staffId);
      const working = (workingRows ?? []) as {
        weekday: number;
        start_time: string;
        end_time: string;
        is_working: boolean;
      }[];
      let activeHours =
        working.find(
          (row) =>
            Number(row.weekday) === parsedDate.weekday && row.is_working,
        ) ?? null;
      if (!activeHours && working.length === 0) {
        const defaultShift = resolveShopWorkingRange(
          shop.openTime,
          shop.closeTime,
        );
        activeHours = {
          weekday: parsedDate.weekday,
          start_time: defaultShift.start,
          end_time: defaultShift.end,
          is_working: true,
        };
      }
      if (!activeHours) continue;
      const shiftStart = timeToMinutes(activeHours.start_time.slice(0, 5));
      const shiftEnd = timeToMinutes(activeHours.end_time.slice(0, 5));
      if (shiftStart === null || shiftEnd === null) continue;
      if (startMinutes < shiftStart || endMinutes > shiftEnd) continue;

      const startIso = taipeiLocalToIso(
        entry.date,
        formatMinutes(startMinutes),
      );
      const endIso = taipeiLocalToIso(entry.date, formatMinutes(endMinutes));
      const startMs = new Date(startIso).getTime();
      const endMs = new Date(endIso).getTime();
      // 需至少距開始 30 分鐘以上，認領期限才來得及
      if (startMs - 30 * 60_000 <= nowMs) continue;

      const busy: { startMs: number; endMs: number; staffId: string | null }[] =
        [];
      for (const row of (appointmentsRes.data ?? []) as {
        staff_id: string | null;
        starts_at: string;
        ends_at: string;
      }[]) {
        if (row.staff_id !== staffId) continue;
        busy.push({
          startMs: new Date(row.starts_at).getTime(),
          endMs: new Date(row.ends_at).getTime(),
          staffId,
        });
      }
      for (const row of (blocksRes.data ?? []) as {
        staff_id: string | null;
        starts_at: string;
        ends_at: string;
      }[]) {
        if (row.staff_id && row.staff_id !== staffId) continue;
        busy.push({
          startMs: new Date(row.starts_at).getTime(),
          endMs: new Date(row.ends_at).getTime(),
          staffId: row.staff_id,
        });
      }
      for (const row of (offeredRes.data ?? []) as {
        offered_staff_id: string | null;
        offered_start: string;
        offered_ends_at: string | null;
      }[]) {
        if (row.offered_staff_id && row.offered_staff_id !== staffId) continue;
        const offeredStartMs = new Date(row.offered_start).getTime();
        const offeredEndMs = row.offered_ends_at
          ? new Date(row.offered_ends_at).getTime()
          : offeredStartMs + 60 * 60_000;
        busy.push({
          startMs: offeredStartMs,
          endMs: offeredEndMs,
          staffId: row.offered_staff_id,
        });
      }

      const conflict = busy.some(
        (item) => startMs < item.endMs && endMs > item.startMs,
      );
      if (conflict) continue;
      return { startIso, endIso, staffId };
    }
  } catch {
    // ignore
  }
  return null;
}

export async function manualOfferWaitlistEntry(
  supabase: SupabaseClient,
  entry: WaitlistEntryRow,
  shop: {
    id: string;
    openTime: string;
    closeTime: string;
    closedWeekdays: number[];
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (entry.status !== "waiting") {
    return { ok: false, error: "這筆候補目前不是候補中狀態。" };
  }
  const slot = await findFreeSlotForWaitlistEntry(supabase, entry, shop);
  if (!slot) {
    return { ok: false, error: "目前沒有符合的空位，無法手動通知。" };
  }
  const claimHours = await getClaimHours(supabase, entry.shop_id);
  const nowMs = Date.now();
  const deadlineMs = Math.min(
    nowMs + claimHours * 3_600_000,
    new Date(slot.startIso).getTime() - 30 * 60_000,
  );
  if (deadlineMs <= nowMs) {
    return { ok: false, error: "空位時間太近，無法提供認領期限。" };
  }
  const deadlineIso = new Date(deadlineMs).toISOString();
  const token = generateClaimToken();
  const { data: updated, error } = await supabase
    .from("waitlist_entries")
    .update({
      status: "offered",
      offered_start: slot.startIso,
      offered_ends_at: slot.endIso,
      offered_released_start: slot.startIso,
      offered_released_end: slot.endIso,
      offered_staff_id: slot.staffId,
      claim_deadline: deadlineIso,
      claim_token: token,
      updated_at: new Date().toISOString(),
    })
    .eq("id", entry.id)
    .eq("shop_id", entry.shop_id)
    .eq("status", "waiting")
    .select("id");
  if (error || !updated || updated.length === 0) {
    return { ok: false, error: "候補狀態已變更，請重新整理。" };
  }
  await sendWaitlistOfferEmail(supabase, {
    entryId: entry.id,
    shopId: entry.shop_id,
    customerId: entry.customer_id,
    serviceId: entry.service_id,
    staffId: slot.staffId,
    offeredStart: slot.startIso,
    claimDeadline: deadlineIso,
    claimToken: token,
  });
  await enqueueWaitlistClaimLineNotification(supabase, {
    entryId: entry.id,
    shopId: entry.shop_id,
    customerId: entry.customer_id,
    serviceId: entry.service_id,
    offeredStart: slot.startIso,
    claimDeadline: deadlineIso,
  });
  return { ok: true };
}

// Cron：offered 逾 claim_deadline -> expired 並釋出下一位；waiting 日期已過 -> expired
export async function expireOverdueWaitlistEntries(
  supabase: SupabaseClient,
): Promise<{
  expiredWaiting: number;
  expiredOffers: number;
  offeredNext: number;
}> {
  let expiredWaiting = 0;
  let expiredOffers = 0;
  let offeredNext = 0;
  try {
    const nowIso = new Date().toISOString();
    const today = todayInTaipei();

    const { data: overdue } = await supabase
      .from("waitlist_entries")
      .select(WAITLIST_ENTRY_SELECT)
      .eq("status", "offered")
      .not("claim_deadline", "is", null)
      .lt("claim_deadline", nowIso)
      .limit(100);

    for (const entry of (overdue ?? []) as WaitlistEntryRow[]) {
      const result = await closeOfferedWaitlistEntry(supabase, entry, "expired");
      if (!result.closed) continue;
      expiredOffers += 1;
      if (result.nextEntryId) offeredNext += 1;
    }

    const { data: expiredWaitingRows } = await supabase
      .from("waitlist_entries")
      .update({ status: "expired", updated_at: nowIso })
      .eq("status", "waiting")
      .lt("date", today)
      .select("id");
    expiredWaiting = expiredWaitingRows?.length ?? 0;
  } catch {
    // 掃描失敗不影響其他 Cron 工作
  }
  return { expiredWaiting, expiredOffers, offeredNext };
}
