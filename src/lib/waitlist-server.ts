import { randomBytes } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatMinutes,
  isoToTaipeiParts,
  parseDateString,
  taipeiDayRange,
  taipeiLocalToIso,
  timeToMinutes,
  todayInTaipei,
} from "./calendar";
import { getAppUrl, isEmailConfigured, sendEmail } from "./email";
import { renderWaitlistOfferEmail } from "./email-templates";
import { loadShopSettings } from "./shop-settings";

export type WaitlistEntryRow = {
  id: string;
  shop_id: string;
  customer_id: string;
  service_id: string;
  staff_id: string | null;
  date: string;
  earliest_start: string;
  latest_start: string;
  status: string;
  offered_start: string | null;
  offered_ends_at: string | null;
  offered_staff_id: string | null;
  claim_deadline: string | null;
  claim_token: string | null;
  created_at: string;
};

export function generateClaimToken(): string {
  return randomBytes(24).toString("hex");
}

export function timeMinutesFromPg(value: string): number {
  return timeToMinutes(String(value).slice(0, 5)) ?? 0;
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
    const shop = await loadShopSettings(supabase);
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
        .eq("id", input.staffId)
        .maybeSingle();
      staffName = String(
        (staff as { display_name?: string | null } | null)?.display_name ?? "",
      );
    }

    const claimUrl = `${getAppUrl()}/waitlist/claim/${input.claimToken}`;
    const payload = {
      serviceName,
      offeredStart: input.offeredStart,
      staffName,
      claimDeadline: input.claimDeadline,
      claimUrl,
    };
    const nowIso = new Date().toISOString();

    // 防重複寄送：同一候補項目只寄一封 waitlist_offer
    const { data: existing } = await supabase
      .from("notifications")
      .select("id")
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

    if (!isEmailConfigured()) return;

    const content = renderWaitlistOfferEmail(shop, {
      customerName,
      serviceName,
      offeredStart: input.offeredStart,
      staffName: staffName || "未指定",
      claimDeadline: input.claimDeadline,
      claimUrl,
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
        .eq("id", notificationId);
    } else if (result.status === "failed") {
      await supabase
        .from("notifications")
        .update({
          status: "failed",
          error: result.error.slice(0, 500),
          attempts: 1,
          updated_at: new Date().toISOString(),
        })
        .eq("id", notificationId);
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
    const releaseMinutes = timeToMinutes(parts.time);
    if (releaseMinutes === null) return null;

    const claimHours = await getClaimHours(supabase, input.shopId);
    const nowMs = Date.now();

    const { data: entries, error } = await supabase
      .from("waitlist_entries")
      .select(
        "id, shop_id, customer_id, service_id, staff_id, date, earliest_start, latest_start, status, offered_start, offered_ends_at, offered_staff_id, claim_deadline, claim_token, created_at",
      )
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

      // 釋出開始時間需落在可接受範圍
      const earliest = timeMinutesFromPg(raw.earliest_start);
      const latest = timeMinutesFromPg(raw.latest_start);
      if (releaseMinutes < earliest || releaseMinutes > latest) continue;

      // 服務時長需放得進釋出區間
      const durationMinutes = await getServiceDurationMinutes(
        supabase,
        input.shopId,
        raw.service_id,
        offeredStaffId,
      );
      if (durationMinutes * 60_000 > releasedEndMs - releasedStartMs) continue;

      // 認領期限：現在 + 店家設定小時，但不得晚於開始前 30 分鐘；已不足 30 分鐘標 expired 跳過
      const latestAllowedMs = releasedStartMs - 30 * 60_000;
      const deadlineMs = Math.min(
        nowMs + claimHours * 3_600_000,
        latestAllowedMs,
      );
      if (deadlineMs <= nowMs) {
        await supabase
          .from("waitlist_entries")
          .update({ status: "expired", updated_at: new Date().toISOString() })
          .eq("id", raw.id)
          .eq("status", "waiting");
        continue;
      }

      const offeredStartIso = new Date(releasedStartMs).toISOString();
      // 保留完整釋出區間，認領期間視為占用；放棄/逾時後下一位可用同一區間
      const offeredEndIso = new Date(releasedEndMs).toISOString();
      const deadlineIso = new Date(deadlineMs).toISOString();
      const token = generateClaimToken();

      const { data: updated, error: updateError } = await supabase
        .from("waitlist_entries")
        .update({
          status: "offered",
          offered_start: offeredStartIso,
          offered_ends_at: offeredEndIso,
          offered_staff_id: offeredStaffId,
          claim_deadline: deadlineIso,
          claim_token: token,
          updated_at: new Date().toISOString(),
        })
        .eq("id", raw.id)
        .eq("status", "waiting")
        .select("id");
      if (updateError || !updated || updated.length === 0) continue;

      await sendWaitlistOfferEmail(supabase, {
        entryId: raw.id,
        shopId: raw.shop_id,
        customerId: raw.customer_id,
        serviceId: raw.service_id,
        staffId: offeredStaffId,
        offeredStart: offeredStartIso,
        claimDeadline: deadlineIso,
        claimToken: token,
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
    | "offered_staff_id"
  >,
): Promise<string | null> {
  if (!entry.offered_start) return null;
  let endsAt = entry.offered_ends_at;
  if (!endsAt) {
    const duration = await getServiceDurationMinutes(
      supabase,
      entry.shop_id,
      entry.service_id,
      entry.offered_staff_id ?? entry.staff_id,
    );
    endsAt = new Date(
      new Date(entry.offered_start).getTime() + duration * 60_000,
    ).toISOString();
  }
  return offerNextWaitlistForReleasedSlot(supabase, {
    shopId: entry.shop_id,
    startsAtIso: entry.offered_start,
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
    .eq("status", "offered")
    .select("id");
  if (error || !updated || updated.length === 0) {
    return { closed: false, nextEntryId: null };
  }
  const nextEntryId = await offerNextAfterEntry(supabase, entry);
  return { closed: true, nextEntryId };
}

// 手動通知／檢查有無符合空位：找 entry 日期可接受範圍內最早可用時段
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
    const earliest = Math.max(
      timeMinutesFromPg(entry.earliest_start),
      openMinutes,
    );
    const latest = Math.min(timeMinutesFromPg(entry.latest_start), closeMinutes);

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
        .select("offered_staff_id, offered_start, offered_ends_at, service_id")
        .eq("shop_id", shop.id)
        .eq("date", entry.date)
        .eq("status", "offered")
        .not("offered_start", "is", null),
    ]);

    const nowMs = Date.now();
    for (const staffId of candidateStaffIds) {
      const { data: workingRows } = await supabase
        .from("staff_working_hours")
        .select("start_time, end_time, is_working")
        .eq("staff_id", staffId)
        .eq("weekday", parsedDate.weekday);
      const working = (workingRows ?? []) as {
        start_time: string;
        end_time: string;
        is_working: boolean;
      }[];
      const activeHours = working.find((row) => row.is_working);
      if (!activeHours) continue;
      const shiftStart = timeToMinutes(activeHours.start_time.slice(0, 5));
      const shiftEnd = timeToMinutes(activeHours.end_time.slice(0, 5));
      if (shiftStart === null || shiftEnd === null) continue;

      const durationMinutes = await getServiceDurationMinutes(
        supabase,
        shop.id,
        entry.service_id,
        staffId,
      );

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
        service_id: string;
      }[]) {
        if (row.offered_staff_id && row.offered_staff_id !== staffId) continue;
        const startMs = new Date(row.offered_start).getTime();
        const endMs = row.offered_ends_at
          ? new Date(row.offered_ends_at).getTime()
          : startMs + 60 * 60_000;
        busy.push({ startMs, endMs, staffId: row.offered_staff_id });
      }

      const startFrom = Math.ceil(earliest / 30) * 30;
      for (let minute = startFrom; minute <= latest; minute += 30) {
        if (minute < shiftStart || minute + durationMinutes > shiftEnd) {
          continue;
        }
        const startIso = taipeiLocalToIso(entry.date, formatMinutes(minute));
        const startMs = new Date(startIso).getTime();
        const endMs = startMs + durationMinutes * 60_000;
        // 需至少距開始 30 分鐘以上，認領期限才來得及
        if (startMs - 30 * 60_000 <= nowMs) continue;
        const conflict = busy.some(
          (item) => startMs < item.endMs && endMs > item.startMs,
        );
        if (conflict) continue;
        return {
          startIso,
          endIso: new Date(endMs).toISOString(),
          staffId,
        };
      }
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
      offered_staff_id: slot.staffId,
      claim_deadline: deadlineIso,
      claim_token: token,
      updated_at: new Date().toISOString(),
    })
    .eq("id", entry.id)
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
      .select(
        "id, shop_id, customer_id, service_id, staff_id, date, earliest_start, latest_start, status, offered_start, offered_ends_at, offered_staff_id, claim_deadline, claim_token, created_at",
      )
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
