import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, isoToTaipeiParts, taipeiLocalToIso } from "./calendar";
import { sendEmail } from "./email";
import {
  renderAftercareEmail,
  renderBookingConfirmationEmail,
  renderCancellationEmail,
  renderReminderEmail,
  renderRescheduleEmail,
  renderWalletEmail,
  type AppointmentEmailData,
  type EmailContent,
  type WalletChangePayload,
} from "./email-templates";
import { loadShopSettings } from "./shop-settings";
import { WALLET_ACCOUNTS, type WalletAccount } from "./wallet";

export type NotificationKind =
  | "booking_confirmation"
  | "reminder_day_before"
  | "reminder_2h"
  | "booking_cancelled"
  | "booking_rescheduled"
  | "aftercare"
  | "wallet_change";

const REMINDER_KINDS: NotificationKind[] = [
  "reminder_day_before",
  "reminder_2h",
];

// 非緊急通知：21:30–08:00 不寄，延到隔天（或當天）早上 8 點
const NON_URGENT_KINDS: NotificationKind[] = [
  "reminder_day_before",
  "reminder_2h",
  "aftercare",
];

type NotificationRow = {
  id: string;
  shop_id: string;
  customer_id: string | null;
  appointment_id: string | null;
  kind: NotificationKind;
  scheduled_at: string;
  sent_at: string | null;
  status: string;
  payload: Record<string, unknown> | null;
};

type InsertNotification = {
  shop_id: string;
  customer_id: string | null;
  appointment_id: string | null;
  kind: NotificationKind;
  scheduled_at: string;
  status: "pending";
  payload: Record<string, unknown>;
};

const NOTIFICATION_SELECT =
  "id, shop_id, customer_id, appointment_id, kind, scheduled_at, sent_at, status, payload";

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

type CustomerContact = { name: string; email: string };

async function loadCustomerContact(
  supabase: SupabaseClient,
  customerId: string,
): Promise<CustomerContact | null> {
  const { data, error } = await supabase
    .from("customers")
    .select("name, email")
    .eq("id", customerId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { name: string | null; email: string | null };
  const email = String(row.email ?? "").trim();
  if (!email) return null;
  return { name: String(row.name ?? "").trim() || "您好", email };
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
    .eq("status", "pending");
}

async function markFailed(
  supabase: SupabaseClient,
  id: string,
  reason: string,
): Promise<void> {
  await supabase
    .from("notifications")
    .update({
      status: "failed",
      error: reason.slice(0, 500),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "pending");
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
    .eq("status", "pending");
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
  appointmentId: string,
): Promise<AppointmentContext | null> {
  const { data, error } = await supabase
    .from("appointments")
    .select("id, service_name, service_id, staff_id, starts_at, ends_at, status")
    .eq("id", appointmentId)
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

  if (NON_URGENT_KINDS.includes(kind)) {
    if (new Date(row.scheduled_at).getTime() > nowMs + 1000) {
      return "scheduled";
    }
    if (isQuietHours(nowIso)) {
      const next = nextAllowedSendTime(nowIso);
      await supabase
        .from("notifications")
        .update({ scheduled_at: next, updated_at: nowIso })
        .eq("id", row.id)
        .eq("status", "pending");
      return "postponed";
    }
  }

  const [shop, customer] = await Promise.all([
    loadShopSettings(supabase),
    row.customer_id
      ? loadCustomerContact(supabase, row.customer_id)
      : Promise.resolve(null),
  ]);

  if (!shop || shop.id !== row.shop_id) {
    await markFailed(supabase, row.id, "找不到店家資料");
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
    const appointment = await loadAppointmentContext(supabase, row.appointment_id);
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
  });

  if (result.status === "sent") {
    await markSent(supabase, row.id);
    return "sent";
  }
  if (result.status === "skipped") {
    // 未設定 RESEND_API_KEY / EMAIL_FROM：不報錯，維持 pending 待寄
    return "skipped";
  }
  await markFailed(supabase, row.id, result.error);
  return "failed";
}

async function dispatchNotificationById(
  supabase: SupabaseClient,
  id: string,
): Promise<DispatchOutcome> {
  try {
    const { data, error } = await supabase
      .from("notifications")
      .select(NOTIFICATION_SELECT)
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return "ignored";
    const row = data as NotificationRow;
    if (row.status !== "pending") return "ignored";
    return await dispatchNotificationRow(supabase, row);
  } catch {
    return "failed";
  }
}

async function insertNotificationRows(
  supabase: SupabaseClient,
  rows: InsertNotification[],
): Promise<{ id: string; kind: NotificationKind }[]> {
  if (rows.length === 0) return [];
  try {
    const { data, error } = await supabase
      .from("notifications")
      .insert(rows)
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
  if (!Number.isFinite(startMs)) return rows;

  const dayBefore = normalizeScheduledAt(
    "reminder_day_before",
    new Date(startMs - 24 * 60 * 60 * 1000).toISOString(),
  );
  if (new Date(dayBefore).getTime() > input.nowMs) {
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

  const twoHours = normalizeScheduledAt(
    "reminder_2h",
    new Date(startMs - 2 * 60 * 60 * 1000).toISOString(),
  );
  if (new Date(twoHours).getTime() > input.nowMs) {
    rows.push({
      shop_id: input.shopId,
      customer_id: input.customerId,
      appointment_id: input.appointmentId,
      kind: "reminder_2h",
      scheduled_at: twoHours,
      status: "pending",
      payload: {},
    });
  }
  return rows;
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
      loadShopSettings(supabase),
      loadCustomerContact(supabase, input.customerId),
    ]);
    if (!shop || shop.id !== input.shopId || !customer) return;

    const nowMs = Date.now();
    const rows: InsertNotification[] = [];
    if (shop.notificationConfirm) {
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
    if (shop.notificationReminder) {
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

    const inserted = await insertNotificationRows(supabase, rows);
    for (const row of inserted) {
      if (row.kind === "booking_confirmation") {
        await dispatchNotificationById(supabase, row.id);
      }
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
      .eq("status", "pending")
      .in("kind", REMINDER_KINDS);

    if (!input.customerId) return;
    const customer = await loadCustomerContact(supabase, input.customerId);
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
      .eq("status", "pending")
      .in("kind", REMINDER_KINDS);

    if (!input.customerId) return;
    const [shop, customer] = await Promise.all([
      loadShopSettings(supabase),
      loadCustomerContact(supabase, input.customerId),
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

// 結帳完成：售後照護信（僅服務有 aftercare_text 時）與錢包扣抵異動信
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
      loadShopSettings(supabase),
      loadCustomerContact(supabase, input.customerId),
    ]);
    if (!shop || shop.id !== input.shopId || !customer) return;

    const nowIso = new Date().toISOString();
    const rows: InsertNotification[] = [];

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
        const aftercareText = String(row.aftercare_text ?? "").trim();
        if (aftercareText) {
          rows.push({
            shop_id: input.shopId,
            customer_id: input.customerId,
            appointment_id: input.appointmentId,
            kind: "aftercare",
            scheduled_at: normalizeScheduledAt("aftercare", nowIso),
            status: "pending",
            payload: {
              serviceName: row.name,
              aftercareText,
              aftercareDays: row.aftercare_days ?? null,
            },
          });
        }
      }
    }

    if (input.walletChanges.length > 0) {
      rows.push({
        shop_id: input.shopId,
        customer_id: input.customerId,
        appointment_id: input.appointmentId,
        kind: "wallet_change",
        scheduled_at: nowIso,
        status: "pending",
        payload: {
          changes: input.walletChanges,
          note: input.note ?? "結帳錢包扣抵",
        },
      });
    }

    const inserted = await insertNotificationRows(supabase, rows);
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
    const customer = await loadCustomerContact(supabase, input.customerId);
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

export type ProcessNotificationsResult =
  | {
      ok: true;
      checked: number;
      sent: number;
      failed: number;
      skipped: number;
      postponed: number;
      cancelled: number;
    }
  | { ok: false; error: string };

// Vercel Cron 每 15 分鐘呼叫：寄出到期通知
export async function processDueNotifications(
  supabase: SupabaseClient,
): Promise<ProcessNotificationsResult> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("notifications")
    .select(NOTIFICATION_SELECT)
    .eq("status", "pending")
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
    summary.checked += 1;
    let outcome: DispatchOutcome = "ignored";
    try {
      outcome = await dispatchNotificationRow(supabase, raw);
    } catch {
      outcome = "failed";
    }
    if (outcome === "sent") summary.sent += 1;
    else if (outcome === "failed") summary.failed += 1;
    else if (outcome === "skipped") summary.skipped += 1;
    else if (outcome === "postponed" || outcome === "scheduled") {
      summary.postponed += 1;
    } else if (outcome === "cancelled") summary.cancelled += 1;
  }

  return { ok: true, ...summary };
}
