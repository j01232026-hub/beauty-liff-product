import type { SupabaseClient } from "@supabase/supabase-js";
import { isoToTaipeiParts } from "./calendar";
import { formatTaipeiDateTime, isPeakDate } from "./deposit";
import { resolveShopLineMessagingAccess } from "./line-connection-server";

export const LINE_MONTHLY_LIMIT = 200;

export type NotificationQueueKind =
  | "waitlist_claim"
  | "appointment_cancelled"
  | "appointment_rescheduled"
  | "peak_attendance_confirm"
  | "deposit_due_reminder"
  | "manual";

export const NOTIFICATION_QUEUE_KIND_LABELS: Record<
  NotificationQueueKind,
  string
> = {
  waitlist_claim: "候補輪到認領",
  appointment_cancelled: "預約取消",
  appointment_rescheduled: "預約改期",
  peak_attendance_confirm: "旺季出席確認",
  deposit_due_reminder: "訂金到期提醒",
  manual: "手動通知",
};

export type NotificationQueueStatus = "pending" | "sent" | "skipped";

export const NOTIFICATION_QUEUE_STATUS_LABELS: Record<
  NotificationQueueStatus,
  string
> = {
  pending: "待核准",
  sent: "已發送",
  skipped: "已略過",
};

export type NotificationQueueRow = {
  id: string;
  shop_id: string;
  customer_id: string | null;
  appointment_id: string | null;
  waitlist_entry_id: string | null;
  kind: NotificationQueueKind;
  content: string;
  status: NotificationQueueStatus;
  dedupe_key: string | null;
  error: string | null;
  send_attempts: number;
  operator: string | null;
  created_at: string;
  sent_at: string | null;
  updated_at: string;
};

export type LinePushLogRow = {
  id: string;
  shop_id: string;
  queue_id: string | null;
  customer_id: string | null;
  line_user_id: string;
  kind: string | null;
  content: string;
  status: "sent" | "failed";
  error: string | null;
  operator: string | null;
  created_at: string;
};

function isMissingQueueTable(error: {
  code?: string | null;
  message?: string | null;
} | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "42703" ||
    error.code === "PGRST204" ||
    /relation .* does not exist|could not find the table|column .* does not exist/i.test(
      error.message ?? "",
    )
  );
}

function errorText(error: unknown): string {
  if (!error) return "";
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const value = error as { message?: unknown };
    if (typeof value.message === "string") return value.message;
  }
  return String(error);
}

function taipeiMonthRangeIso(now = new Date()): {
  startIso: string;
  endIso: string;
} {
  const offsetMs = 8 * 3_600_000;
  const taipei = new Date(now.getTime() + offsetMs);
  const year = taipei.getUTCFullYear();
  const month = taipei.getUTCMonth();
  const startMs = Date.UTC(year, month, 1) - offsetMs;
  const endMs = Date.UTC(year, month + 1, 1) - offsetMs;
  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  };
}

export type MonthlyLineUsage =
  | { ok: true; sent: number; limit: number; remaining: number }
  | { ok: false; sent: number; limit: number; remaining: number; error: string };

// 月度額度一律以發送紀錄表成功筆數計算，不信任前端計數
export async function getMonthlyLineUsage(
  supabase: SupabaseClient,
  shopId: string,
  now = new Date(),
): Promise<MonthlyLineUsage> {
  const { startIso, endIso } = taipeiMonthRangeIso(now);
  const { count, error } = await supabase
    .from("line_push_logs")
    .select("id", { count: "exact", head: true })
    .eq("shop_id", shopId)
    .eq("status", "sent")
    .gte("created_at", startIso)
    .lt("created_at", endIso);
  if (error) {
    return {
      ok: false,
      sent: 0,
      limit: LINE_MONTHLY_LIMIT,
      remaining: LINE_MONTHLY_LIMIT,
      error: isMissingQueueTable(error)
        ? "尚未套用待發送通知 migration（20261222_0024）。"
        : "讀取本月 LINE 發送額度失敗。",
    };
  }
  const sent = count ?? 0;
  return {
    ok: true,
    sent,
    limit: LINE_MONTHLY_LIMIT,
    remaining: Math.max(0, LINE_MONTHLY_LIMIT - sent),
  };
}

export async function enqueueLineNotification(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    customerId: string | null;
    appointmentId?: string | null;
    waitlistEntryId?: string | null;
    kind: NotificationQueueKind;
    content: string;
    dedupeKey?: string | null;
  },
): Promise<{ ok: true; id: string | null; created: boolean } | { ok: false; error: string }> {
  const content = String(input.content ?? "").trim().slice(0, 4000);
  if (!content) return { ok: false, error: "通知內容不能為空。" };
  const dedupeKey = input.dedupeKey?.trim() || null;

  if (dedupeKey) {
    const { data: existing, error: existingError } = await supabase
      .from("notification_queue")
      .select("id")
      .eq("shop_id", input.shopId)
      .eq("dedupe_key", dedupeKey)
      .maybeSingle();
    if (!existingError && existing) {
      return { ok: true, id: String(existing.id), created: false };
    }
    if (existingError && !isMissingQueueTable(existingError)) {
      // 查詢失敗仍嘗試寫入，但避免重複以唯一索引保護
      console.error("[line-queue] 查詢重複通知失敗", existingError.message);
    }
  }

  const { data, error } = await supabase
    .from("notification_queue")
    .insert({
      shop_id: input.shopId,
      customer_id: input.customerId,
      appointment_id: input.appointmentId ?? null,
      waitlist_entry_id: input.waitlistEntryId ?? null,
      kind: input.kind,
      content,
      status: "pending",
      dedupe_key: dedupeKey,
    })
    .select("id")
    .maybeSingle();

  if (!error && data) {
    return { ok: true, id: String(data.id), created: true };
  }
  if (error?.code === "23505" && dedupeKey) {
    const { data: existing } = await supabase
      .from("notification_queue")
      .select("id")
      .eq("shop_id", input.shopId)
      .eq("dedupe_key", dedupeKey)
      .maybeSingle();
    if (existing) {
      return { ok: true, id: String(existing.id), created: false };
    }
  }
  if (isMissingQueueTable(error)) {
    return { ok: false, error: "尚未套用待發送通知 migration。" };
  }
  return { ok: false, error: error?.message ?? "建立待發送通知失敗。" };
}

function customerGreetingName(name: string | null | undefined): string {
  const trimmed = String(name ?? "").trim();
  return trimmed || "您好";
}

function formatTw(iso: string | null | undefined): string {
  if (!iso) return "—";
  return formatTaipeiDateTime(iso);
}

async function loadCustomerBasic(
  supabase: SupabaseClient,
  shopId: string,
  customerId: string,
): Promise<{ id: string; name: string; phone: string | null } | null> {
  const { data, error } = await supabase
    .from("customers")
    .select("id, name, phone")
    .eq("id", customerId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (error || !data) return null;
  return {
    id: String(data.id),
    name: String(data.name ?? ""),
    phone: typeof data.phone === "string" ? data.phone : null,
  };
}

async function loadServiceName(
  supabase: SupabaseClient,
  shopId: string,
  serviceId: string,
): Promise<string> {
  const { data } = await supabase
    .from("services")
    .select("name")
    .eq("id", serviceId)
    .eq("shop_id", shopId)
    .maybeSingle();
  return String((data as { name?: string | null } | null)?.name ?? "") || "預約服務";
}

async function shopAutoApprovesWaitlistLine(
  supabase: SupabaseClient,
  shopId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("shops")
    .select("waitlist_line_auto_approve")
    .eq("id", shopId)
    .maybeSingle();
  if (error || !data) return false;
  return (data as { waitlist_line_auto_approve?: boolean | null })
    .waitlist_line_auto_approve === true;
}

// 候補輪到認領：既有 Email 流程不變；LINE 進佇列待核准（店家可開自動核准）
export async function enqueueWaitlistClaimLineNotification(
  supabase: SupabaseClient,
  input: {
    entryId: string;
    shopId: string;
    customerId: string;
    serviceId: string;
    offeredStart: string;
    claimDeadline: string;
  },
): Promise<void> {
  try {
    const [customer, serviceName] = await Promise.all([
      loadCustomerBasic(supabase, input.shopId, input.customerId),
      loadServiceName(supabase, input.shopId, input.serviceId),
    ]);
    if (!customer) return;
    const content = `您好 ${customerGreetingName(customer.name)}，您候補的「${serviceName}」已有空位：${formatTw(input.offeredStart)}，請於 ${formatTw(input.claimDeadline)} 前至「我的預約」完成認領，逾時將釋出給下一位。`;
    const result = await enqueueLineNotification(supabase, {
      shopId: input.shopId,
      customerId: input.customerId,
      waitlistEntryId: input.entryId,
      kind: "waitlist_claim",
      content,
      dedupeKey: `waitlist_claim:${input.entryId}:${input.offeredStart}`,
    });
    if (!result.ok || !result.created || !result.id) return;
    const autoApprove = await shopAutoApprovesWaitlistLine(
      supabase,
      input.shopId,
    );
    if (autoApprove) {
      await approveNotificationQueueItem(supabase, {
        shopId: input.shopId,
        queueId: result.id,
        operator: "auto",
      });
    }
  } catch {
    // 佇列建立失敗不影響候補與既有 Email 流程
  }
}

async function resolveCustomerByPhoneOrId(
  supabase: SupabaseClient,
  shopId: string,
  customerId: string | null,
  customerPhone: string | null,
): Promise<{ id: string; name: string; phone: string | null } | null> {
  if (customerId) {
    const byId = await loadCustomerBasic(supabase, shopId, customerId);
    if (byId) return byId;
  }
  const normalized = String(customerPhone ?? "").replace(/[\s-]/g, "");
  if (!normalized) return null;
  const pattern = `${normalized.split("").join("%")}%`;
  const { data } = await supabase
    .from("customers")
    .select("id, name, phone")
    .eq("shop_id", shopId)
    .ilike("phone", pattern)
    .limit(20);
  const match = ((data ?? []) as { id: string; name: string; phone: string | null }[]).find(
    (row) =>
      String(row.phone ?? "").replace(/[\s-]/g, "") === normalized,
  );
  if (!match) return null;
  return { id: String(match.id), name: String(match.name ?? ""), phone: match.phone };
}

export async function enqueueAppointmentCancelledLineNotification(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    appointmentId: string;
    customerId: string | null;
    customerPhone?: string | null;
    serviceName: string;
    startsAt: string;
  },
): Promise<void> {
  try {
    const customer = await resolveCustomerByPhoneOrId(
      supabase,
      input.shopId,
      input.customerId,
      input.customerPhone ?? null,
    );
    if (!customer) return;
    const content = `您好 ${customerGreetingName(customer.name)}，原定 ${formatTw(input.startsAt)} 的「${input.serviceName || "預約服務"}」預約已取消，造成不便敬請見諒，歡迎重新預約。`;
    await enqueueLineNotification(supabase, {
      shopId: input.shopId,
      customerId: customer.id,
      appointmentId: input.appointmentId,
      kind: "appointment_cancelled",
      content,
      dedupeKey: `appointment_cancelled:${input.appointmentId}`,
    });
  } catch {
    // 不影響取消流程
  }
}

export async function enqueueAppointmentRescheduledLineNotification(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    appointmentId: string;
    customerId: string | null;
    customerPhone?: string | null;
    serviceName: string;
    oldStartsAt: string;
    newStartsAt: string;
  },
): Promise<void> {
  try {
    const customer = await resolveCustomerByPhoneOrId(
      supabase,
      input.shopId,
      input.customerId,
      input.customerPhone ?? null,
    );
    if (!customer) return;
    const content = `您好 ${customerGreetingName(customer.name)}，原定 ${formatTw(input.oldStartsAt)} 的「${input.serviceName || "預約服務"}」預約，店家已為您改期至 ${formatTw(input.newStartsAt)}，請確認時間，如有疑問請聯絡店家。`;
    await enqueueLineNotification(supabase, {
      shopId: input.shopId,
      customerId: customer.id,
      appointmentId: input.appointmentId,
      kind: "appointment_rescheduled",
      content,
      dedupeKey: `appointment_rescheduled:${input.appointmentId}:${input.newStartsAt}`,
    });
  } catch {
    // 不影響改期流程
  }
}

export async function enqueuePeakAttendanceLineNotification(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    appointmentId: string;
    customerId: string | null;
    customerPhone?: string | null;
    serviceName: string;
    startsAt: string;
  },
): Promise<void> {
  try {
    const customer = await resolveCustomerByPhoneOrId(
      supabase,
      input.shopId,
      input.customerId,
      input.customerPhone ?? null,
    );
    if (!customer) return;
    const content = `您好 ${customerGreetingName(customer.name)}，您 ${formatTw(input.startsAt)} 的旺季預約「${input.serviceName || "預約服務"}」即將到來，請回覆確認是否出席；如需改期或取消，請盡早聯絡店家。`;
    await enqueueLineNotification(supabase, {
      shopId: input.shopId,
      customerId: customer.id,
      appointmentId: input.appointmentId,
      kind: "peak_attendance_confirm",
      content,
      dedupeKey: `peak_attendance_confirm:${input.appointmentId}`,
    });
  } catch {
    // 不影響預約流程
  }
}

export async function enqueueDepositDueReminderLineNotification(
  supabase: SupabaseClient,
  input: {
    shopId: string;
    appointmentId: string;
    customerId: string | null;
    customerPhone?: string | null;
    serviceName: string;
    startsAt: string;
    depositAmount: number;
    depositDueAt: string;
  },
): Promise<void> {
  try {
    const customer = await resolveCustomerByPhoneOrId(
      supabase,
      input.shopId,
      input.customerId,
      input.customerPhone ?? null,
    );
    if (!customer) return;
    const amount = Math.max(0, Math.round(Number(input.depositAmount) || 0));
    const content = `您好 ${customerGreetingName(customer.name)}，您 ${formatTw(input.startsAt)} 的「${input.serviceName || "預約服務"}」預約需支付訂金 NT$ ${amount.toLocaleString("zh-TW")}，請於 ${formatTw(input.depositDueAt)} 前完成匯款並回填末五碼，以免預約逾期取消。`;
    await enqueueLineNotification(supabase, {
      shopId: input.shopId,
      customerId: customer.id,
      appointmentId: input.appointmentId,
      kind: "deposit_due_reminder",
      content,
      dedupeKey: `deposit_due_reminder:${input.appointmentId}:${input.depositDueAt}`,
    });
  } catch {
    // 不影響預約流程
  }
}

function linePushErrorText(data: unknown, status: number): string {
  if (data && typeof data === "object") {
    const body = data as { message?: unknown; details?: unknown };
    if (typeof body.message === "string" && body.message.trim()) {
      return body.message.trim();
    }
    if (Array.isArray(body.details)) {
      const detail = body.details.find(
        (item) => item && typeof item === "object" && typeof (item as { message?: unknown }).message === "string",
      ) as { message?: string } | undefined;
      if (detail?.message) return detail.message;
    }
  }
  return `LINE API 回應 HTTP ${status}`;
}

export type ApproveQueueResult =
  | { ok: true; sentAt: string }
  | { ok: false; error: string };

// 核准發送：成功才寫入成功紀錄（計入月度額度）並更新佇列為已發送；
// 失敗保留待核准、寫入錯誤原因並留下失敗紀錄，可重試。
export async function approveNotificationQueueItem(
  supabase: SupabaseClient,
  input: { shopId: string; queueId: string; operator: string },
): Promise<ApproveQueueResult> {
  const messaging = await resolveShopLineMessagingAccess(supabase, input.shopId);
  if (!messaging.ok) {
    console.warn(
      "[line-queue] push rejected",
      JSON.stringify({
        shopId: input.shopId,
        queueId: input.queueId,
        reason: "messaging_not_configured",
        error: messaging.error,
      }),
    );
    return { ok: false, error: messaging.error };
  }

  const { data: queueData, error: queueError } = await supabase
    .from("notification_queue")
    .select(
      "id, shop_id, customer_id, appointment_id, waitlist_entry_id, kind, content, status, dedupe_key, error, send_attempts, operator, created_at, sent_at, updated_at",
    )
    .eq("id", input.queueId)
    .eq("shop_id", input.shopId)
    .maybeSingle();
  if (queueError || !queueData) {
    return { ok: false, error: "找不到這筆待發送通知。" };
  }
  const row = queueData as NotificationQueueRow;
  if (row.status !== "pending") {
    return { ok: false, error: "這筆通知已處理，請重新整理。" };
  }
  if (!row.customer_id) {
    return { ok: false, error: "此通知沒有對應客人，無法發送。" };
  }

  const { data: customerData, error: customerError } = await supabase
    .from("customers")
    .select("id, line_user_id")
    .eq("id", row.customer_id)
    .eq("shop_id", input.shopId)
    .maybeSingle();
  if (customerError || !customerData) {
    return { ok: false, error: "找不到對應客人資料，無法發送。" };
  }
  const lineUserId = String(
    (customerData as { line_user_id?: string | null }).line_user_id ?? "",
  ).trim();
  if (!lineUserId) {
    return { ok: false, error: "客人尚未綁定 LINE，無法發送。" };
  }

  const usage = await getMonthlyLineUsage(supabase, input.shopId);
  if (!usage.ok) {
    return { ok: false, error: usage.error };
  }
  if (usage.remaining <= 0) {
    return {
      ok: false,
      error: "本月 LINE 發送額度已用完（200/200），無法再核准發送。",
    };
  }

  const nowIso = new Date().toISOString();
  let pushOk = false;
  let pushError = "";
  try {
    const response = await fetch(`${messaging.apiBase}/v2/bot/message/push`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${messaging.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to: lineUserId,
        messages: [{ type: "text", text: row.content.slice(0, 5000) }],
      }),
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    if (response.ok) {
      pushOk = true;
    } else {
      const body = await response.json().catch(() => null);
      pushError = linePushErrorText(body, response.status);
    }
  } catch (error) {
    pushError = `無法連線至 LINE API：${errorText(error)}`;
  }

  console.info(
    "[line-queue] push",
    JSON.stringify({
      shopId: input.shopId,
      queueId: input.queueId,
      customerId: row.customer_id,
      tokenSource: messaging.source,
      result: pushOk ? "sent" : "failed",
      error: pushOk ? null : pushError || "unknown",
    }),
  );

  if (!pushOk) {
    const friendly = `LINE 發送失敗：${pushError || "未知錯誤"}`.slice(0, 500);
    await supabase
      .from("line_push_logs")
      .insert({
        shop_id: input.shopId,
        queue_id: row.id,
        customer_id: row.customer_id,
        line_user_id: lineUserId,
        kind: row.kind,
        content: row.content,
        status: "failed",
        error: friendly,
        operator: input.operator,
        created_at: nowIso,
      })
      .then(({ error }) => {
        if (error) console.error("[line-queue] 寫入失敗發送紀錄失敗", error.message);
      });
    await supabase
      .from("notification_queue")
      .update({
        error: friendly,
        send_attempts: Number(row.send_attempts ?? 0) + 1,
        operator: input.operator,
        updated_at: nowIso,
      })
      .eq("id", row.id)
      .eq("shop_id", input.shopId)
      .eq("status", "pending");
    return { ok: false, error: friendly };
  }

  const { error: logError } = await supabase.from("line_push_logs").insert({
    shop_id: input.shopId,
    queue_id: row.id,
    customer_id: row.customer_id,
    line_user_id: lineUserId,
    kind: row.kind,
    content: row.content,
    status: "sent",
    error: null,
    operator: input.operator,
    created_at: nowIso,
  });
  if (logError) {
    console.error("[line-queue] 寫入成功發送紀錄失敗", logError.message);
  }

  const { error: updateError } = await supabase
    .from("notification_queue")
    .update({
      status: "sent",
      sent_at: nowIso,
      operator: input.operator,
      error: null,
      send_attempts: Number(row.send_attempts ?? 0) + 1,
      updated_at: nowIso,
    })
    .eq("id", row.id)
    .eq("shop_id", input.shopId)
    .eq("status", "pending");
  if (updateError) {
    console.error("[line-queue] 更新通知狀態失敗", updateError.message);
  }
  return { ok: true, sentAt: nowIso };
}

export async function skipNotificationQueueItem(
  supabase: SupabaseClient,
  input: { shopId: string; queueId: string; operator: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("notification_queue")
    .update({
      status: "skipped",
      operator: input.operator,
      error: null,
      updated_at: nowIso,
    })
    .eq("id", input.queueId)
    .eq("shop_id", input.shopId)
    .eq("status", "pending")
    .select("id");
  if (error) return { ok: false, error: "略過通知失敗，請稍後再試。" };
  if (!data || data.length === 0) {
    return { ok: false, error: "這筆通知已處理，請重新整理。" };
  }
  return { ok: true };
}

// Cron 掃描：旺季出席確認（7 天內）與訂金到期前 2 小時提醒，自動建立佇列（不直接發送）
export async function enqueueScheduledLineNotifications(
  supabase: SupabaseClient,
): Promise<{ peakQueued: number; depositQueued: number }> {
  let peakQueued = 0;
  let depositQueued = 0;
  try {
    const { data: shops, error: shopsError } = await supabase
      .from("shops")
      .select("id, peak_mode, peak_start_date, peak_end_date")
      .eq("is_active", true)
      .order("created_at", { ascending: true });
    if (shopsError || !shops?.length) return { peakQueued, depositQueued };

    const now = new Date();
    const nowIso = now.toISOString();
    const weekLaterIso = new Date(now.getTime() + 7 * 24 * 3_600_000).toISOString();
    const depositWindowIso = new Date(now.getTime() + 2 * 3_600_000).toISOString();

    for (const shopRow of shops as {
      id: string;
      peak_mode: boolean | null;
      peak_start_date: string | null;
      peak_end_date: string | null;
    }[]) {
      const shopId = String(shopRow.id);
      const peakConfig = {
        peakMode: shopRow.peak_mode === true,
        peakStartDate: String(shopRow.peak_start_date ?? "").slice(0, 10),
        peakEndDate: String(shopRow.peak_end_date ?? "").slice(0, 10),
      };

      const [peakResult, depositResult] = await Promise.all([
        peakConfig.peakMode
          ? supabase
              .from("appointments")
              .select(
                "id, customer_id, customer_phone, customer_name, service_name, starts_at",
              )
              .eq("shop_id", shopId)
              .eq("status", "confirmed")
              .not("customer_id", "is", null)
              .gte("starts_at", nowIso)
              .lte("starts_at", weekLaterIso)
              .limit(100)
          : Promise.resolve({ data: [], error: null }),
        supabase
          .from("appointments")
          .select(
            "id, customer_id, customer_phone, customer_name, service_name, starts_at, deposit_amount, deposit_due_at",
          )
          .eq("shop_id", shopId)
          .eq("status", "confirmed")
          .eq("deposit_status", "pending")
          .not("customer_id", "is", null)
          .not("deposit_due_at", "is", null)
          .gt("deposit_due_at", nowIso)
          .lte("deposit_due_at", depositWindowIso)
          .limit(100),
      ]);

      if (!peakResult.error) {
        for (const row of (peakResult.data ?? []) as {
          id: string;
          customer_id: string | null;
          customer_phone: string | null;
          customer_name: string | null;
          service_name: string | null;
          starts_at: string;
        }[]) {
          if (!row.customer_id) continue;
          const date = isoToTaipeiParts(row.starts_at).date;
          if (!isPeakDate(peakConfig, date)) continue;
          const before = await countQueueRows(
            supabase,
            shopId,
            `peak_attendance_confirm:${row.id}`,
          );
          await enqueuePeakAttendanceLineNotification(supabase, {
            shopId,
            appointmentId: row.id,
            customerId: row.customer_id,
            customerPhone: row.customer_phone,
            serviceName: row.service_name ?? "預約服務",
            startsAt: row.starts_at,
          });
          if (!before) peakQueued += 1;
        }
      }

      if (!depositResult.error) {
        for (const row of (depositResult.data ?? []) as {
          id: string;
          customer_id: string | null;
          customer_phone: string | null;
          customer_name: string | null;
          service_name: string | null;
          starts_at: string;
          deposit_amount: number | null;
          deposit_due_at: string | null;
        }[]) {
          if (!row.customer_id || !row.deposit_due_at) continue;
          const dedupeKey = `deposit_due_reminder:${row.id}:${row.deposit_due_at}`;
          const before = await countQueueRows(supabase, shopId, dedupeKey);
          await enqueueDepositDueReminderLineNotification(supabase, {
            shopId,
            appointmentId: row.id,
            customerId: row.customer_id,
            customerPhone: row.customer_phone,
            serviceName: row.service_name ?? "預約服務",
            startsAt: row.starts_at,
            depositAmount: Number(row.deposit_amount ?? 0),
            depositDueAt: row.deposit_due_at,
          });
          if (!before) depositQueued += 1;
        }
      }
    }
  } catch {
    // Cron 佇列掃描失敗不影響既有 Email 通知
  }
  return { peakQueued, depositQueued };
}

async function countQueueRows(
  supabase: SupabaseClient,
  shopId: string,
  dedupeKey: string,
): Promise<number> {
  const { count } = await supabase
    .from("notification_queue")
    .select("id", { count: "exact", head: true })
    .eq("shop_id", shopId)
    .eq("dedupe_key", dedupeKey);
  return count ?? 0;
}
