import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addDays,
  isoToTaipeiParts,
  taipeiLocalToIso,
  todayInTaipei,
} from "./calendar";
import { isEmailConfigured, sendEmail } from "./email";
import {
  extractWaitlistClaimToken,
  resolveAppBaseUrl,
} from "./email-links";
import {
  renderAftercareEmail,
  renderBookingConfirmationEmail,
  renderCancellationEmail,
  renderCheckoutEmail,
  renderDepositConfirmedEmail,
  renderDepositExpiredEmail,
  renderDepositRejectedEmail,
  renderDepositWaivedEmail,
  renderEntitlementExpiryEmail,
  renderReminderEmail,
  renderRescheduleEmail,
  renderReturnReminderEmail,
  renderWaitlistOfferEmail,
  renderWalletEmail,
  type AppointmentEmailData,
  type EmailContent,
  type WalletChangePayload,
} from "./email-templates";
import {
  ENTITLEMENT_REMINDER_DAYS,
  ENTITLEMENT_SHORT_LABELS,
  daysBetween,
} from "./return-list";
import { normalizeNotifyPrefs, type NotifyPrefKey, type NotifyPrefs } from "./notify-prefs";
import { loadShopSettingsById } from "./shop-settings";
import {
  expireOverdueWaitlistEntries,
  offerNextWaitlistForReleasedSlot,
} from "./waitlist-server";
import {
  WALLET_ACCOUNTS,
  type EntitlementKind,
  type WalletAccount,
} from "./wallet";

export type NotificationKind =
  | "booking_confirmation"
  | "reminder_day_before"
  | "reminder_2h"
  | "booking_cancelled"
  | "booking_rescheduled"
  | "aftercare"
  | "checkout_summary"
  | "wallet_change"
  | "return_reminder"
  | "entitlement_expiry"
  | "deposit_confirmed"
  | "deposit_rejected"
  | "deposit_expired"
  | "deposit_waived"
  | "waitlist_offer";

const REMINDER_KINDS: NotificationKind[] = [
  "reminder_day_before",
  "reminder_2h",
];

// 非緊急通知：21:30–08:00 不寄，延到隔天（或當天）早上 8 點
const NON_URGENT_KINDS: NotificationKind[] = [
  "reminder_day_before",
  "reminder_2h",
  "aftercare",
  "checkout_summary",
  "entitlement_expiry",
];

// 只有提醒／通知類別受客人偏好控制；訂金、候補、結帳與錢包異動等重要通知一律寄送
const NOTIFICATION_PREF_BY_KIND: Partial<
  Record<NotificationKind, NotifyPrefKey>
> = {
  booking_confirmation: "booking",
  booking_cancelled: "booking",
  booking_rescheduled: "booking",
  reminder_day_before: "visit",
  reminder_2h: "visit",
  aftercare: "promo",
  return_reminder: "promo",
  entitlement_expiry: "promo",
};

const MAX_SEND_ATTEMPTS = 3;

type NotificationRow = {
  id: string;
  shop_id: string;
  customer_id: string | null;
  appointment_id: string | null;
  entitlement_id?: string | null;
  kind: NotificationKind;
  scheduled_at: string;
  sent_at: string | null;
  status: string;
  attempts: number | null;
  payload: Record<string, unknown> | null;
};

type InsertNotification = {
  shop_id: string;
  customer_id: string | null;
  appointment_id: string | null;
  entitlement_id?: string | null;
  kind: NotificationKind;
  scheduled_at: string;
  status: "pending" | "skipped";
  error?: string | null;
  payload: Record<string, unknown>;
};

const NOTIFICATION_SELECT =
  "id, shop_id, customer_id, appointment_id, entitlement_id, kind, scheduled_at, sent_at, status, attempts, payload";

type DispatchOutcome =
  | "sent"
  | "failed"
  | "skipped"
  | "postponed"
  | "scheduled"
  | "cancelled"
  | "ignored";

export function isQuietHours(iso: string): boolean {
  const { minutes } = isoToTaipeiParts(iso);
  return minutes >= 21 * 60 + 30 || minutes < 8 * 60;
}

// 若時間落在 21:30–08:00 之間，回傳下一個可寄送時間（早上 8 點）
export function nextAllowedSendTime(iso: string): string {
  if (!isQuietHours(iso)) return iso;
  const parts = isoToTaipeiParts(iso);
  if (parts.minutes >= 21 * 60 + 30) {
    return taipeiLocalToIso(addDays(parts.date, 1), "08:00");
  }
  return taipeiLocalToIso(parts.date, "08:00");
}

export function normalizeScheduledAt(
  kind: NotificationKind,
  iso: string,
): string {
  return NON_URGENT_KINDS.includes(kind) ? nextAllowedSendTime(iso) : iso;
}

type CustomerContact = {
  name: string;
  email: string;
  notifyPrefs: NotifyPrefs;
};

async function loadCustomerContact(
  supabase: SupabaseClient,
  shopId: string,
  customerId: string,
): Promise<CustomerContact | null> {
  const extended = await supabase
    .from("customers")
    .select("name, email, notify_prefs")
    .eq("id", customerId)
    .eq("shop_id", shopId)
    .maybeSingle();
  let row: Record<string, unknown> | null = null;
  if (!extended.error) {
    row = extended.data as Record<string, unknown> | null;
  } else {
    // migration 尚未套用時退回舊欄位，偏好以預設開啟處理
    const fallback = await supabase
      .from("customers")
      .select("name, email")
      .eq("id", customerId)
      .eq("shop_id", shopId)
      .maybeSingle();
    if (fallback.error || !fallback.data) return null;
    row = fallback.data as Record<string, unknown>;
  }
  if (!row) return null;
  const email = String(row.email ?? "").trim();
  if (!email) return null;
  return {
    name: String(row.name ?? "").trim() || "您好",
    email,
    notifyPrefs: normalizeNotifyPrefs(row.notify_prefs),
  };
}

async function markCancelled(
  supabase: SupabaseClient,
  id: string,
  reason: string,
): Promise<void> {
  await supabase
    .from("notifications")
    .update({
      status: "cancelled",
      error: reason,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "sending");
}

// 設定缺漏（例如正式環境沒有 NEXT_PUBLIC_APP_URL）時不寄出壞連結，
// 也不計入失敗次數，保留 pending 並記錄原因讓 Cron 之後重試。
async function markRetryPending(
  supabase: SupabaseClient,
  id: string,
  reason: string,
): Promise<void> {
  await supabase
    .from("notifications")
    .update({
      status: "pending",
      error: reason.slice(0, 500),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "sending");
}

async function markFailed(
  supabase: SupabaseClient,
  id: string,
  reason: string,
  attempts: number,
): Promise<void> {
  await supabase
    .from("notifications")
    .update({
      status: "failed",
      attempts,
      error: reason.slice(0, 500),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "sending");
}

async function markSkipped(
  supabase: SupabaseClient,
  id: string,
  reason: string,
): Promise<void> {
  await supabase
    .from("notifications")
    .update({
      status: "skipped",
      error: reason.slice(0, 500),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "sending");
}

async function markSent(supabase: SupabaseClient, id: string): Promise<void> {
  const nowIso = new Date().toISOString();
  await supabase
    .from("notifications")
    .update({
      status: "sent",
      sent_at: nowIso,
      error: null,
      updated_at: nowIso,
    })
    .eq("id", id)
    .eq("status", "sending");
}

type AppointmentContext = {
  id: string;
  serviceName: string;
  serviceId: string | null;
  staffName: string;
  startsAt: string;
  endsAt: string;
  status: string;
};

async function loadAppointmentContext(
  supabase: SupabaseClient,
  shopId: string,
  appointmentId: string,
): Promise<AppointmentContext | null> {
  const { data, error } = await supabase
    .from("appointments")
    .select("id, service_name, service_id, staff_id, starts_at, ends_at, status")
    .eq("id", appointmentId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as {
    id: string;
    service_name: string;
    service_id: string | null;
    staff_id: string | null;
    starts_at: string;
    ends_at: string;
    status: string;
  };

  let staffName = "未指定";
  if (row.staff_id) {
    const { data: staff } = await supabase
      .from("staff_members")
      .select("display_name")
      .eq("id", row.staff_id)
      .eq("shop_id", shopId)
      .maybeSingle();
    if (staff) {
      staffName = String((staff as { display_name?: string }).display_name ?? "");
    }
  }

  return {
    id: row.id,
    serviceName: row.service_name,
    serviceId: row.service_id,
    staffName,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    status: row.status,
  };
}

function parseWalletChanges(value: unknown): WalletChangePayload[] {
  if (!Array.isArray(value)) return [];
  const changes: WalletChangePayload[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const account = String(row.account ?? "") as WalletAccount;
    if (!WALLET_ACCOUNTS.includes(account)) continue;
    const changeAmount = Number(row.changeAmount);
    const balanceAfter = Number(row.balanceAfter);
    if (
      !Number.isFinite(changeAmount) ||
      changeAmount === 0 ||
      !Number.isFinite(balanceAfter)
    ) {
      continue;
    }
    changes.push({ account, changeAmount, balanceAfter });
  }
  return changes;
}

async function dispatchNotificationRow(
  supabase: SupabaseClient,
  row: NotificationRow,
): Promise<DispatchOutcome> {
  const kind = row.kind;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const currentAttempts = row.attempts ?? 0;

  if (NON_URGENT_KINDS.includes(kind)) {
    if (new Date(row.scheduled_at).getTime() > nowMs + 1000) {
      // 尚未到排定時間：釋放回 pending 交給 Cron 處理
      await supabase
        .from("notifications")
        .update({ status: "pending", updated_at: nowIso })
        .eq("id", row.id)
        .eq("status", "sending");
      return "scheduled";
    }

    if (REMINDER_KINDS.includes(kind)) {
      const reminderAppointment = row.appointment_id
        ? await loadAppointmentContext(supabase, row.shop_id, row.appointment_id)
        : null;
      if (!reminderAppointment) {
        await markCancelled(supabase, row.id, "找不到預約資料");
        return "cancelled";
      }
      if (reminderAppointment.status !== "confirmed") {
        await markCancelled(supabase, row.id, "預約狀態已變更，不再寄送提醒");
        return "cancelled";
      }
      const startsMs = new Date(reminderAppointment.startsAt).getTime();
      if (nowMs >= startsMs) {
        await markSkipped(supabase, row.id, "已超過預約開始時間");
        return "skipped";
      }
      if (isQuietHours(nowIso)) {
        const next = nextAllowedSendTime(nowIso);
        if (new Date(next).getTime() >= startsMs) {
          await markSkipped(
            supabase,
            row.id,
            "安靜時段延後後已超過預約開始時間",
          );
          return "skipped";
        }
        await supabase
          .from("notifications")
          .update({ status: "pending", scheduled_at: next, updated_at: nowIso })
          .eq("id", row.id)
          .eq("status", "sending");
        return "postponed";
      }
    } else if (isQuietHours(nowIso)) {
      const next = nextAllowedSendTime(nowIso);
      await supabase
        .from("notifications")
        .update({ status: "pending", scheduled_at: next, updated_at: nowIso })
        .eq("id", row.id)
        .eq("status", "sending");
      return "postponed";
    }
  }

  const [shop, customer] = await Promise.all([
    loadShopSettingsById(supabase, row.shop_id),
    row.customer_id
      ? loadCustomerContact(supabase, row.shop_id, row.customer_id)
      : Promise.resolve(null),
  ]);

  if (!shop || shop.id !== row.shop_id) {
    await markFailed(
      supabase,
      row.id,
      "找不到店家資料",
      currentAttempts + 1,
    );
    return "failed";
  }

  if (kind === "booking_confirmation" && !shop.notificationConfirm) {
    await markCancelled(supabase, row.id, "店家已關閉預約確認信");
    return "cancelled";
  }
  if (REMINDER_KINDS.includes(kind) && !shop.notificationReminder) {
    await markCancelled(supabase, row.id, "店家已關閉預約提醒信");
    return "cancelled";
  }
  if (kind === "aftercare" && !shop.notificationAftercare) {
    await markCancelled(supabase, row.id, "店家已關閉售後照護信");
    return "cancelled";
  }

  if (!customer) {
    await markCancelled(supabase, row.id, "客人沒有填寫 Email");
    return "cancelled";
  }

  const prefKey = NOTIFICATION_PREF_BY_KIND[kind];
  if (prefKey && !customer.notifyPrefs[prefKey]) {
    await markSkipped(supabase, row.id, "客人已關閉對應通知偏好");
    return "skipped";
  }

  const appUrl = resolveAppBaseUrl();
  if (!appUrl.ok) {
    await markRetryPending(supabase, row.id, appUrl.error);
    console.error("[notifications] 未寄出通知，保留 pending 待網站網址設定修正", {
      notificationId: row.id,
      kind,
      error: appUrl.error,
    });
    return "postponed";
  }

  const payload = (row.payload ?? {}) as Record<string, unknown>;
  let content: EmailContent | null = null;

  if (
    kind === "booking_confirmation" ||
    kind === "reminder_day_before" ||
    kind === "reminder_2h" ||
    kind === "booking_cancelled" ||
    kind === "booking_rescheduled"
  ) {
    if (!row.appointment_id) {
      await markCancelled(supabase, row.id, "缺少預約資料");
      return "cancelled";
    }
    const appointment = await loadAppointmentContext(
      supabase,
      row.shop_id,
      row.appointment_id,
    );
    if (!appointment) {
      await markCancelled(supabase, row.id, "找不到預約資料");
      return "cancelled";
    }
    if (REMINDER_KINDS.includes(kind) && appointment.status !== "confirmed") {
      await markCancelled(supabase, row.id, "預約狀態已變更，不再寄送提醒");
      return "cancelled";
    }
    const data: AppointmentEmailData = {
      id: appointment.id,
      serviceName: appointment.serviceName,
      staffName: appointment.staffName,
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      customerName: customer.name,
    };
    if (kind === "booking_confirmation") {
      content = renderBookingConfirmationEmail(shop, data);
    } else if (kind === "reminder_day_before") {
      content = renderReminderEmail(shop, data, "day_before");
    } else if (kind === "reminder_2h") {
      content = renderReminderEmail(shop, data, "2h");
    } else if (kind === "booking_cancelled") {
      content = renderCancellationEmail(shop, data);
    } else {
      const oldStartsAt =
        typeof payload.oldStartsAt === "string" ? payload.oldStartsAt : null;
      content = renderRescheduleEmail(shop, data, oldStartsAt);
    }
  } else if (kind === "aftercare") {
    const aftercareText = String(payload.aftercareText ?? "").trim();
    if (!aftercareText) {
      await markCancelled(supabase, row.id, "服務沒有售後照護說明");
      return "cancelled";
    }
    content = renderAftercareEmail(shop, {
      customerName: customer.name,
      serviceName: String(payload.serviceName ?? "本次服務"),
      aftercareText,
      aftercareDays:
        typeof payload.aftercareDays === "number" &&
        Number.isFinite(payload.aftercareDays)
          ? payload.aftercareDays
          : null,
    });
  } else if (kind === "checkout_summary") {
    const aftercareText = shop.notificationAftercare
      ? String(payload.aftercareText ?? "").trim()
      : "";
    const walletChanges = parseWalletChanges(payload.walletChanges);
    const aftercare = aftercareText
      ? {
          serviceName: String(payload.serviceName ?? "本次服務"),
          aftercareText,
          aftercareDays:
            typeof payload.aftercareDays === "number" &&
            Number.isFinite(payload.aftercareDays)
              ? payload.aftercareDays
              : null,
        }
      : null;
    content = renderCheckoutEmail(shop, {
      customerName: customer.name,
      aftercare,
      walletChanges,
      note: typeof payload.note === "string" ? payload.note : "",
    });
    if (!content) {
      await markCancelled(supabase, row.id, "沒有可寄送的結帳內容");
      return "cancelled";
    }
  } else if (kind === "wallet_change") {
    const changes = parseWalletChanges(payload.changes);
    if (changes.length === 0) {
      await markCancelled(supabase, row.id, "沒有錢包異動資料");
      return "cancelled";
    }
    content = renderWalletEmail(shop, {
      customerName: customer.name,
      changes,
      note: typeof payload.note === "string" ? payload.note : "",
    });
  } else if (kind === "return_reminder") {
    const summaryLines = Array.isArray(payload.summaryLines)
      ? payload.summaryLines
          .filter((line): line is string => typeof line === "string")
          .map((line) => line.trim())
          .filter(Boolean)
      : [];
    const entitlementTitle =
      typeof payload.entitlementTitle === "string" &&
      payload.entitlementTitle.trim()
        ? payload.entitlementTitle.trim()
        : null;
    const entitlementExpiresAt =
      typeof payload.entitlementExpiresAt === "string" &&
      payload.entitlementExpiresAt.trim()
        ? payload.entitlementExpiresAt.trim()
        : null;
    content = renderReturnReminderEmail(shop, {
      customerName: customer.name,
      summaryLines,
      entitlement:
        entitlementTitle && entitlementExpiresAt
          ? { title: entitlementTitle, expiresAt: entitlementExpiresAt }
          : null,
    });
  } else if (kind === "entitlement_expiry") {
    const entitlementTitle = String(payload.entitlementTitle ?? "").trim();
    const expiresAt = String(payload.expiresAt ?? "").trim();
    const kindKey = String(payload.entitlementKind ?? "") as EntitlementKind;
    if (!entitlementTitle || !expiresAt) {
      await markCancelled(supabase, row.id, "缺少權益到期資料");
      return "cancelled";
    }
    content = renderEntitlementExpiryEmail(shop, {
      customerName: customer.name,
      entitlementTitle,
      entitlementKindLabel: ENTITLEMENT_SHORT_LABELS[kindKey] ?? "售後權益",
      expiresAt,
    });
  } else if (
    kind === "deposit_confirmed" ||
    kind === "deposit_rejected" ||
    kind === "deposit_expired" ||
    kind === "deposit_waived"
  ) {
    const serviceName = String(payload.serviceName ?? "預約服務");
    const startsAt = String(payload.startsAt ?? "");
    const depositAmount = Number(payload.depositAmount ?? 0);
    if (!startsAt) {
      await markCancelled(supabase, row.id, "缺少預約資料");
      return "cancelled";
    }
    if (kind === "deposit_confirmed") {
      content = renderDepositConfirmedEmail(shop, {
        customerName: customer.name,
        serviceName,
        startsAt,
        depositAmount,
      });
    } else if (kind === "deposit_waived") {
      content = renderDepositWaivedEmail(shop, {
        customerName: customer.name,
        serviceName,
        startsAt,
        depositAmount,
      });
    } else if (kind === "deposit_rejected") {
      const newDueAt = String(payload.newDueAt ?? new Date().toISOString());
      const appointmentId = String(
        row.appointment_id ?? payload.appointmentId ?? "",
      );
      content = renderDepositRejectedEmail(shop, {
        customerName: customer.name,
        serviceName,
        startsAt,
        newDueAt,
        appointmentId,
      });
    } else {
      content = renderDepositExpiredEmail(shop, {
        customerName: customer.name,
        serviceName,
        startsAt,
        depositAmount,
      });
    }
  } else if (kind === "waitlist_offer") {
    const serviceName = String(payload.serviceName ?? "預約服務");
    const offeredStart = String(payload.offeredStart ?? "");
    const claimDeadline = String(payload.claimDeadline ?? "");
    const claimToken =
      String(payload.claimToken ?? "").trim() ||
      extractWaitlistClaimToken(String(payload.claimUrl ?? ""));
    if (!offeredStart || !claimDeadline || !claimToken) {
      await markCancelled(supabase, row.id, "缺少候補認領資料");
      return "cancelled";
    }
    content = renderWaitlistOfferEmail(shop, {
      customerName: customer.name,
      serviceName,
      offeredStart,
      staffName: String(payload.staffName ?? "") || "未指定",
      claimDeadline,
      claimToken,
    });
  }

  if (!content) {
    await markCancelled(supabase, row.id, "沒有可寄送的信件內容");
    return "cancelled";
  }

  const result = await sendEmail({
    to: customer.email,
    subject: content.subject,
    html: content.html,
    text: content.text,
    fromName: shop.name,
    replyTo: shop.contactEmail || undefined,
  });

  if (result.status === "sent") {
    await markSent(supabase, row.id);
    return "sent";
  }
  if (result.status === "skipped") {
    // 未設定 RESEND_API_KEY / EMAIL_FROM：不報錯，釋放回 pending 待寄
    await supabase
      .from("notifications")
      .update({ status: "pending", updated_at: nowIso })
      .eq("id", row.id)
      .eq("status", "sending");
    return "skipped";
  }
  await markFailed(supabase, row.id, result.error, currentAttempts + 1);
  return "failed";
}

// 原子鎖定：只有把 status 從 pending 更新成 sending 成功的那一次才會寄出
async function claimPendingNotification(
  supabase: SupabaseClient,
  id: string,
): Promise<NotificationRow | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("notifications")
    .update({ status: "sending", updated_at: nowIso })
    .eq("id", id)
    .eq("status", "pending")
    .select(NOTIFICATION_SELECT)
    .maybeSingle();
  if (error || !data) return null;
  return data as NotificationRow;
}

async function claimNotificationRow(
  supabase: SupabaseClient,
  row: NotificationRow,
): Promise<NotificationRow | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("notifications")
    .update({ status: "sending", updated_at: nowIso })
    .eq("id", row.id)
    .eq("status", row.status)
    .eq("attempts", row.attempts ?? 0)
    .select(NOTIFICATION_SELECT)
    .maybeSingle();
  if (error || !data) return null;
  return data as NotificationRow;
}

async function dispatchNotificationById(
  supabase: SupabaseClient,
  id: string,
): Promise<DispatchOutcome> {
  try {
    const claimed = await claimPendingNotification(supabase, id);
    if (!claimed) return "ignored";
    return await dispatchNotificationRow(supabase, claimed);
  } catch (error) {
    console.error("[notifications] 寄送通知發生未預期錯誤", {
      notificationId: id,
      error: error instanceof Error ? error.message : String(error),
    });
    await markFailed(
      supabase,
      id,
      error instanceof Error ? error.message : "寄送通知發生未預期錯誤",
      1,
    ).catch(() => {});
    return "failed";
  }
}

async function insertNotificationRows(
  supabase: SupabaseClient,
  rows: InsertNotification[],
): Promise<{ id: string; kind: NotificationKind }[]> {
  if (rows.length === 0) return [];
  try {
    // 依 unique (appointment_id, kind, scheduled_at) 忽略重複排程
    const { data, error } = await supabase
      .from("notifications")
      .upsert(rows, {
        onConflict: "appointment_id,kind,scheduled_at",
        ignoreDuplicates: true,
      })
      .select("id, kind");
    if (error || !data) return [];
    return data as { id: string; kind: NotificationKind }[];
  } catch {
    return [];
  }
}

function buildReminderRows(input: {
  shopId: string;
  customerId: string;
  appointmentId: string;
  startsAt: string;
  nowMs: number;
}): InsertNotification[] {
  const startMs = new Date(input.startsAt).getTime();
  const rows: InsertNotification[] = [];
  if (!Number.isFinite(startMs) || startMs <= input.nowMs) return rows;

  // 預約在 24 小時內建立：不排前一天提醒，只排前 2 小時提醒（還來得及才排）
  const leadMs = startMs - input.nowMs;
  if (leadMs > 24 * 60 * 60 * 1000) {
    const dayBefore = normalizeScheduledAt(
      "reminder_day_before",
      new Date(startMs - 24 * 60 * 60 * 1000).toISOString(),
    );
    const dayBeforeMs = new Date(dayBefore).getTime();
    if (dayBeforeMs > input.nowMs && dayBeforeMs < startMs) {
      rows.push({
        shop_id: input.shopId,
        customer_id: input.customerId,
        appointment_id: input.appointmentId,
        kind: "reminder_day_before",
        scheduled_at: dayBefore,
        status: "pending",
        payload: {},
      });
    }
  }

  const twoHours = normalizeScheduledAt(
    "reminder_2h",
    new Date(startMs - 2 * 60 * 60 * 1000).toISOString(),
  );
  const twoHoursMs = new Date(twoHours).getTime();
  if (twoHoursMs > input.nowMs && twoHoursMs < startMs) {
    rows.push({
      shop_id: input.shopId,
      customer_id: input.customerId,
      appointment_id: input.appointmentId,
      kind: "reminder_2h",
      scheduled_at: twoHours,
      status: "pending",
      payload: {},
    });
  } else if (twoHoursMs >= startMs) {
    // 安靜時段延後後已超過預約開始時間：直接標記 skipped，不寄送
    rows.push({
      shop_id: input.shopId,
      customer_id: input.customerId,
      appointment_id: input.appointmentId,
      kind: "reminder_2h",
      scheduled_at: twoHours,
      status: "skipped",
      error: "安靜時段延後後已超過預約開始時間",
      payload: {},
    });
  }
  return rows;
}

// 預約建立：同步只寫入通知佇列（不寄信），回傳確認信通知 id 供背景寄送
export async function enqueueBookingCreatedNotifications(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    customerId: string | null;
    appointmentId: string;
    startsAt: string;
    notificationConfirm: boolean;
    notificationReminder: boolean;
    hasEmail: boolean;
  },
): Promise<{ confirmationNotificationId: string | null }> {
  try {
    if (!input.customerId || !input.hasEmail) {
      return { confirmationNotificationId: null };
    }
    const nowMs = Date.now();
    const rows: InsertNotification[] = [];
    if (input.notificationConfirm) {
      rows.push({
        shop_id: input.shopId,
        customer_id: input.customerId,
        appointment_id: input.appointmentId,
        kind: "booking_confirmation",
        scheduled_at: new Date(nowMs).toISOString(),
        status: "pending",
        payload: {},
      });
    }
    if (input.notificationReminder) {
      rows.push(
        ...buildReminderRows({
          shopId: input.shopId,
          customerId: input.customerId,
          appointmentId: input.appointmentId,
          startsAt: input.startsAt,
          nowMs,
        }),
      );
    }
    if (rows.length === 0) return { confirmationNotificationId: null };
    const inserted = await insertNotificationRows(supabase, rows);
    const confirmation = inserted.find(
      (row) => row.kind === "booking_confirmation",
    );
    return { confirmationNotificationId: confirmation?.id ?? null };
  } catch (error) {
    console.error("[notifications] 預約通知寫入佇列失敗", {
      appointmentId: input.appointmentId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { confirmationNotificationId: null };
  }
}

// 背景寄送預約確認信（after() 呼叫；失敗保留 failed 讓 Cron 重試）
export async function dispatchBookingConfirmationNotification(
  supabase: SupabaseClient,
  notificationId: string,
): Promise<void> {
  try {
    const outcome = await dispatchNotificationById(supabase, notificationId);
    if (outcome === "failed") {
      console.error("[notifications] 預約確認信寄送失敗，已保留待重試", {
        notificationId,
      });
    }
  } catch (error) {
    console.error("[notifications] 背景寄送預約確認信發生錯誤", {
      notificationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

// 預約建立：排入確認信（立即寄）與前一天、前 2 小時提醒；寄信失敗不影響預約結果
export async function scheduleBookingCreatedNotifications(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    customerId: string | null;
    appointmentId: string;
    startsAt: string;
  },
): Promise<void> {
  try {
    if (!input.customerId) return;
    const [shop, customer] = await Promise.all([
      loadShopSettingsById(supabase, input.shopId),
      loadCustomerContact(supabase, input.shopId, input.customerId),
    ]);
    if (!shop || shop.id !== input.shopId || !customer) return;
    const { confirmationNotificationId } =
      await enqueueBookingCreatedNotifications(supabase, {
        shopId: input.shopId,
        customerId: input.customerId,
        appointmentId: input.appointmentId,
        startsAt: input.startsAt,
        notificationConfirm: shop.notificationConfirm,
        notificationReminder: shop.notificationReminder,
        hasEmail: Boolean(customer.email),
      });
    if (confirmationNotificationId) {
      await dispatchBookingConfirmationNotification(
        supabase,
        confirmationNotificationId,
      );
    }
  } catch {
    // 通知排程失敗不影響預約
  }
}

// 取消預約：作廢未寄提醒，寄出取消通知
export async function handleAppointmentCancelled(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    appointmentId: string;
    customerId: string | null;
  },
): Promise<void> {
  try {
    const nowIso = new Date().toISOString();
    await supabase
      .from("notifications")
      .update({
        status: "cancelled",
        error: "預約已取消，提醒不再寄送",
        updated_at: nowIso,
      })
      .eq("shop_id", input.shopId)
      .eq("appointment_id", input.appointmentId)
      .in("status", ["pending", "failed"])
      .in("kind", REMINDER_KINDS);

    if (!input.customerId) return;
    const customer = await loadCustomerContact(supabase, input.shopId, input.customerId);
    if (!customer) return;

    const inserted = await insertNotificationRows(supabase, [
      {
        shop_id: input.shopId,
        customer_id: input.customerId,
        appointment_id: input.appointmentId,
        kind: "booking_cancelled",
        scheduled_at: nowIso,
        status: "pending",
        payload: {},
      },
    ]);
    for (const row of inserted) {
      await dispatchNotificationById(supabase, row.id);
    }
  } catch {
    // 通知失敗不影響取消結果
  }
}

// 改期：作廢舊提醒、依新時段重排提醒，並寄出改期通知
export async function handleAppointmentRescheduled(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    appointmentId: string;
    customerId: string | null;
    oldStartsAt: string;
    newStartsAt: string;
  },
): Promise<void> {
  try {
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    await supabase
      .from("notifications")
      .update({
        status: "cancelled",
        error: "預約已改期，提醒重新排程",
        updated_at: nowIso,
      })
      .eq("shop_id", input.shopId)
      .eq("appointment_id", input.appointmentId)
      .in("status", ["pending", "failed"])
      .in("kind", REMINDER_KINDS);

    if (!input.customerId) return;
    const [shop, customer] = await Promise.all([
      loadShopSettingsById(supabase, input.shopId),
      loadCustomerContact(supabase, input.shopId, input.customerId),
    ]);
    if (!shop || shop.id !== input.shopId || !customer) return;

    const rows: InsertNotification[] = [
      {
        shop_id: input.shopId,
        customer_id: input.customerId,
        appointment_id: input.appointmentId,
        kind: "booking_rescheduled",
        scheduled_at: nowIso,
        status: "pending",
        payload: { oldStartsAt: input.oldStartsAt },
      },
    ];
    if (shop.notificationReminder) {
      rows.push(
        ...buildReminderRows({
          shopId: input.shopId,
          customerId: input.customerId,
          appointmentId: input.appointmentId,
          startsAt: input.newStartsAt,
          nowMs,
        }),
      );
    }

    const inserted = await insertNotificationRows(supabase, rows);
    for (const row of inserted) {
      if (row.kind === "booking_rescheduled") {
        await dispatchNotificationById(supabase, row.id);
      }
    }
  } catch {
    // 通知失敗不影響改期結果
  }
}

// 結帳完成只寄一封：售後照護與錢包異動合併在同一封（checkout_summary）
export async function scheduleCheckoutNotifications(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    customerId: string | null;
    appointmentId: string | null;
    serviceId: string | null;
    walletChanges: WalletChangePayload[];
    note?: string;
  },
): Promise<void> {
  try {
    if (!input.customerId) return;
    const [shop, customer] = await Promise.all([
      loadShopSettingsById(supabase, input.shopId),
      loadCustomerContact(supabase, input.shopId, input.customerId),
    ]);
    if (!shop || shop.id !== input.shopId || !customer) return;

    const nowIso = new Date().toISOString();
    let serviceName = "本次服務";
    let aftercareText = "";
    let aftercareDays: number | null = null;

    if (shop.notificationAftercare && input.serviceId) {
      const { data: service, error: serviceError } = await supabase
        .from("services")
        .select("name, aftercare_text, aftercare_days")
        .eq("id", input.serviceId)
        .eq("shop_id", input.shopId)
        .maybeSingle();
      if (!serviceError && service) {
        const row = service as {
          name: string;
          aftercare_text: string | null;
          aftercare_days: number | null;
        };
        serviceName = row.name;
        aftercareText = String(row.aftercare_text ?? "").trim();
        aftercareDays = row.aftercare_days ?? null;
      }
    }

    const walletChanges = input.walletChanges;
    if (!aftercareText && walletChanges.length === 0) return;

    const inserted = await insertNotificationRows(supabase, [
      {
        shop_id: input.shopId,
        customer_id: input.customerId,
        appointment_id: input.appointmentId,
        kind: "checkout_summary",
        scheduled_at: normalizeScheduledAt("checkout_summary", nowIso),
        status: "pending",
        payload: {
          serviceName,
          aftercareText,
          aftercareDays,
          walletChanges,
          note: input.note ?? "結帳完成",
        },
      },
    ]);
    for (const row of inserted) {
      await dispatchNotificationById(supabase, row.id);
    }
  } catch {
    // 通知失敗不影響結帳結果
  }
}

// 錢包餘額異動（儲值、購課、期初、作廢沖回等）
export async function scheduleWalletChangeNotification(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    customerId: string | null;
    changes: WalletChangePayload[];
    note?: string;
  },
): Promise<void> {
  try {
    if (!input.customerId || input.changes.length === 0) return;
    const customer = await loadCustomerContact(supabase, input.shopId, input.customerId);
    if (!customer) return;

    const inserted = await insertNotificationRows(supabase, [
      {
        shop_id: input.shopId,
        customer_id: input.customerId,
        appointment_id: null,
        kind: "wallet_change",
        scheduled_at: new Date().toISOString(),
        status: "pending",
        payload: {
          changes: input.changes,
          note: input.note ?? "錢包餘額異動",
        },
      },
    ]);
    for (const row of inserted) {
      await dispatchNotificationById(supabase, row.id);
    }
  } catch {
    // 通知失敗不影響錢包異動結果
  }
}

function addDaysToDateString(dateString: string, days: number): string {
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

// 回客清單手動寄信：寫入 notifications 後立即嘗試寄出（未設定寄信時保留 pending）
export async function scheduleReturnReminderNotification(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    customerId: string;
    summaryLines: string[];
    entitlement: { title: string; expiresAt: string } | null;
  },
): Promise<"sent" | "pending" | "failed"> {
  try {
    const inserted = await insertNotificationRows(supabase, [
      {
        shop_id: input.shopId,
        customer_id: input.customerId,
        appointment_id: null,
        kind: "return_reminder",
        scheduled_at: new Date().toISOString(),
        status: "pending",
        payload: {
          summaryLines: input.summaryLines,
          entitlementTitle: input.entitlement?.title ?? null,
          entitlementExpiresAt: input.entitlement?.expiresAt ?? null,
        },
      },
    ]);
    if (inserted.length === 0) return "failed";
    const outcome = await dispatchNotificationById(supabase, inserted[0].id);
    if (outcome === "sent") return "sent";
    if (
      outcome === "skipped" ||
      outcome === "scheduled" ||
      outcome === "postponed"
    ) {
      return "pending";
    }
    return "failed";
  } catch {
    return "failed";
  }
}

// 權益到期前自動排入提醒信：免費補 14 天、補睫半價 7 天、免費修補 2 天；同一權益只寄一次
export async function scheduleEntitlementExpiryNotifications(
  supabase: SupabaseClient,
): Promise<number> {
  let created = 0;
  try {
    const today = todayInTaipei();
    const maxExpiry = addDaysToDateString(today, 14);
    const { data: shops, error: shopsError } = await supabase
      .from("shops")
      .select("id, notification_entitlement_expiry")
      .eq("is_active", true);
    if (shopsError || !shops?.length) return 0;

    for (const rawShop of shops as {
      id: string;
      notification_entitlement_expiry?: boolean | null;
    }[]) {
      if (rawShop.notification_entitlement_expiry === false) continue;

      const { data: entitlements, error: entitlementError } = await supabase
        .from("entitlements")
        .select("id, customer_id, title, kind, expires_at")
        .eq("shop_id", rawShop.id)
        .eq("status", "active")
        .gte("expires_at", today)
        .lte("expires_at", maxExpiry);
      if (entitlementError || !entitlements?.length) continue;

      const rows = entitlements as {
        id: string;
        customer_id: string;
        title: string;
        kind: EntitlementKind;
        expires_at: string;
      }[];
      const customerIds = Array.from(
        new Set(rows.map((row) => row.customer_id)),
      );
      const { data: customers, error: customersError } = await supabase
        .from("customers")
        .select("id, email")
        .eq("shop_id", rawShop.id)
        .in("id", customerIds);
      if (customersError || !customers) continue;

      const emailById = new Set<string>();
      for (const customer of customers as {
        id: string;
        email: string | null;
      }[]) {
        if (String(customer.email ?? "").trim()) emailById.add(customer.id);
      }

      for (const entitlement of rows) {
        // 無 Email 跳過不報錯
        if (!emailById.has(entitlement.customer_id)) continue;
        const threshold = ENTITLEMENT_REMINDER_DAYS[entitlement.kind];
        if (threshold === undefined) continue;
        const daysLeft = daysBetween(today, entitlement.expires_at);
        if (daysLeft < 0 || daysLeft > threshold) continue;

        const { data: existing } = await supabase
          .from("notifications")
          .select("id")
          .eq("shop_id", rawShop.id)
          .eq("entitlement_id", entitlement.id)
          .eq("kind", "entitlement_expiry")
          .maybeSingle();
        if (existing) continue;

        const scheduledAt = normalizeScheduledAt(
          "entitlement_expiry",
          new Date().toISOString(),
        );
        const { error: insertError } = await supabase
          .from("notifications")
          .insert({
            shop_id: rawShop.id,
            customer_id: entitlement.customer_id,
            appointment_id: null,
            entitlement_id: entitlement.id,
            kind: "entitlement_expiry",
            scheduled_at: scheduledAt,
            status: "pending",
            payload: {
              entitlementTitle: entitlement.title,
              entitlementKind: entitlement.kind,
              expiresAt: entitlement.expires_at,
            },
          });
        if (!insertError) created += 1;
      }
    }
  } catch {
    // 掃描失敗不影響其他通知
  }
  return created;
}

// 訂金狀態通知（已確認／查無此款／逾時取消）
export async function scheduleDepositNotification(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    customerId: string | null;
    appointmentId: string;
    kind:
      | "deposit_confirmed"
      | "deposit_rejected"
      | "deposit_expired"
      | "deposit_waived";
    payload: {
      serviceName: string;
      startsAt: string;
      depositAmount: number;
      newDueAt?: string;
      appointmentId?: string;
    };
  },
): Promise<void> {
  if (!input.customerId) return;
  try {
    const contact = await loadCustomerContact(supabase, input.shopId, input.customerId);
    if (!contact) return;
    const inserted = await insertNotificationRows(supabase, [
      {
        shop_id: input.shopId,
        customer_id: input.customerId,
        appointment_id: input.appointmentId,
        kind: input.kind,
        scheduled_at: new Date().toISOString(),
        status: "pending",
        payload: input.payload,
      },
    ]);
    for (const row of inserted) {
      await dispatchNotificationById(supabase, row.id);
    }
  } catch {
    // 通知失敗不影響主流程
  }
}

// 逾時未匯款的自動取消：只處理 pending（submitted 待核對不自動取消）
export async function processExpiredDeposits(
  supabase: SupabaseClient,
): Promise<number> {
  let expired = 0;
  try {
    const nowIso = new Date().toISOString();
    const { data: rows, error } = await supabase
      .from("appointments")
      .select(
        "id, shop_id, customer_id, staff_id, service_name, starts_at, ends_at, deposit_amount",
      )
      .eq("status", "confirmed")
      .eq("deposit_status", "pending")
      .not("deposit_due_at", "is", null)
      .lt("deposit_due_at", nowIso)
      .limit(100);
    if (error || !rows?.length) return 0;

    for (const raw of rows as {
      id: string;
      shop_id: string;
      customer_id: string | null;
      staff_id: string | null;
      service_name: string;
      starts_at: string;
      ends_at: string;
      deposit_amount: number | null;
    }[]) {
      const { data: updated, error: updateError } = await supabase
        .from("appointments")
        .update({
          status: "cancelled",
          deposit_status: "expired",
          updated_at: nowIso,
        })
        .eq("id", raw.id)
        .eq("shop_id", raw.shop_id)
        .eq("status", "confirmed")
        .eq("deposit_status", "pending")
        .select("id");
      if (updateError || !updated || updated.length === 0) continue;
      expired += 1;

      await supabase
        .from("notifications")
        .update({
          status: "cancelled",
          error: "訂金逾期，預約已自動取消",
          updated_at: nowIso,
        })
        .eq("shop_id", raw.shop_id)
        .eq("appointment_id", raw.id)
        .in("status", ["pending", "failed"])
        .in("kind", REMINDER_KINDS);

      await scheduleDepositNotification(supabase, {
        shopId: raw.shop_id,
        customerId: raw.customer_id,
        appointmentId: raw.id,
        kind: "deposit_expired",
        payload: {
          serviceName: raw.service_name,
          startsAt: raw.starts_at,
          depositAmount: Number(raw.deposit_amount ?? 0),
        },
      });

      // 訂金逾時自動取消後，也釋出給符合的候補
      await offerNextWaitlistForReleasedSlot(supabase, {
        shopId: raw.shop_id,
        startsAtIso: raw.starts_at,
        endsAtIso: raw.ends_at,
        staffId: raw.staff_id,
      });
    }
  } catch {
    // 掃描失敗不影響其他通知
  }
  return expired;
}

export type ProcessNotificationsResult =
  | {
      ok: true;
      emailConfigured: boolean;
      message?: string;
      entitlementScheduled: number;
      depositsExpired: number;
      waitlistExpired: number;
      waitlistOfferedNext: number;
      checked: number;
      sent: number;
      failed: number;
      skipped: number;
      postponed: number;
      cancelled: number;
    }
  | { ok: false; error: string };

// Cron 每 15 分鐘呼叫：寄出到期通知；未設定寄信時保留 pending，不標失敗
export async function processDueNotifications(
  supabase: SupabaseClient,
): Promise<ProcessNotificationsResult> {
  // 先處理逾時未匯款的旺季訂金（自動取消並釋放時段）
  const depositsExpired = await processExpiredDeposits(supabase);

  // 掃描逾時未認領的候補（expired 並釋出下一位）與日期已過的 waiting
  const waitlistScan = await expireOverdueWaitlistEntries(supabase);
  const waitlistExpired =
    waitlistScan.expiredOffers + waitlistScan.expiredWaiting;
  const waitlistOfferedNext = waitlistScan.offeredNext;

  // 先掃描即將到期的權益，排入 entitlement_expiry 提醒（同一權益只排一次）
  const entitlementScheduled =
    await scheduleEntitlementExpiryNotifications(supabase);

  if (!isEmailConfigured()) {
    return {
      ok: true,
      emailConfigured: false,
      message: "未設定寄信",
      entitlementScheduled,
      depositsExpired,
      waitlistExpired,
      waitlistOfferedNext,
      checked: 0,
      sent: 0,
      failed: 0,
      skipped: 0,
      postponed: 0,
      cancelled: 0,
    };
  }

  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("notifications")
    .select(NOTIFICATION_SELECT)
    .or(
      `status.eq.pending,and(status.eq.failed,attempts.lt.${MAX_SEND_ATTEMPTS})`,
    )
    .lte("scheduled_at", nowIso)
    .order("scheduled_at", { ascending: true })
    .limit(50);

  if (error) {
    return {
      ok: false,
      error: `讀取通知佇列失敗：${error.message ?? "未知錯誤"}`,
    };
  }

  const summary = {
    checked: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    postponed: 0,
    cancelled: 0,
  };

  for (const raw of (data ?? []) as NotificationRow[]) {
    // 原子鎖定：兩個 cron 同時跑時只有成功改成 sending 的那個會寄出
    let claimed: NotificationRow | null = null;
    try {
      claimed = await claimNotificationRow(supabase, raw);
    } catch {
      claimed = null;
    }
    if (!claimed) continue;

    summary.checked += 1;
    let outcome: DispatchOutcome = "ignored";
    try {
      outcome = await dispatchNotificationRow(supabase, claimed);
    } catch {
      outcome = "failed";
      await markFailed(
        supabase,
        claimed.id,
        "寄送過程發生未預期錯誤",
        (claimed.attempts ?? 0) + 1,
      ).catch(() => {});
    }
    if (outcome === "sent") summary.sent += 1;
    else if (outcome === "failed") summary.failed += 1;
    else if (outcome === "skipped") summary.skipped += 1;
    else if (outcome === "postponed" || outcome === "scheduled") {
      summary.postponed += 1;
    } else if (outcome === "cancelled") summary.cancelled += 1;
  }

  return {
    ok: true,
    emailConfigured: true,
    entitlementScheduled,
    depositsExpired,
    waitlistExpired,
    waitlistOfferedNext,
    ...summary,
  };
}
