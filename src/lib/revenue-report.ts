import {
  addDays,
  isoToTaipeiParts,
  monthStartDate,
  parseDateString,
  startOfWeekMonday,
  taipeiDayRange,
} from "./calendar";
import {
  DEPOSIT_OVERPAYMENT_MIGRATION_HINT,
  DEPOSIT_REFUND_METHOD_LABELS,
  isMissingDepositOverpaymentError,
  type DepositOverpaymentDisposition,
  type DepositRefundMethod,
} from "./deposit-overpayment";
import { isMissingEcpayError } from "./ecpay-server";
import {
  REVENUE_PAYMENT_METHODS,
  REVENUE_PAYMENT_METHOD_LABELS,
  type CashDetailRow,
  type DailyRevenuePoint,
  type RevenueDetailRow,
  type RevenuePaymentMethod,
  type RevenuePeriod,
  type RevenueReport,
  type RevenueSource,
  type StaffPerformanceRow,
  type TodayCheckoutRow,
} from "./revenue-report-types";
import { getSupabaseAdmin } from "./supabase-admin";

const MAX_CUSTOM_RANGE_DAYS = 366;

type CheckoutRow = {
  id: string;
  appointment_id: string | null;
  customer_id: string | null;
  staff_id: string | null;
  subtotal: number;
  discount: number;
  total: number;
  status: string;
  created_at: string;
  updated_at: string;
};

type CheckoutItemRow = {
  id: string;
  checkout_id: string;
  kind: string;
  name: string;
  amount: number;
  quantity: number;
};

type CheckoutPaymentRow = {
  id: string;
  checkout_id: string;
  method: string;
  amount: number;
};

type AppointmentRow = {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  deposit_amount: number;
  deposit_status: string | null;
  deposit_refunded_at: string | null;
  created_at: string;
  updated_at: string;
};

type NotificationRow = {
  appointment_id: string | null;
  created_at: string;
};

type LedgerRow = {
  id: string;
  customer_id: string;
  account: string;
  change_amount: number;
  kind: string;
  note: string | null;
  checkout_id: string | null;
  appointment_id: string | null;
  created_at: string;
};

type OverpaymentActionRow = {
  id: string;
  checkout_id: string;
  appointment_id: string | null;
  customer_id: string | null;
  disposition: DepositOverpaymentDisposition;
  refund_method: DepositRefundMethod | null;
  amount: number;
  status: string;
  operator_name: string;
  created_at: string;
  reversed_at: string | null;
};

type DepositCreditLedgerRow = {
  id: string;
  customer_id: string;
  checkout_id: string | null;
  change_amount: number;
  kind: string;
  created_at: string;
};

export type RevenueRangeResult =
  | { ok: true; from: string; to: string; days: number }
  | { ok: false; error: string };

function dateDiffInclusive(from: string, to: string): number {
  const a = parseDateString(from);
  const b = parseDateString(to);
  if (!a || !b) return 0;
  const start = Date.UTC(a.year, a.month - 1, a.day);
  const end = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((end - start) / 86_400_000) + 1;
}

export function resolveRevenueRange(
  period: RevenuePeriod,
  today: string,
  fromInput?: string | null,
  toInput?: string | null,
): RevenueRangeResult {
  if (period === "today") {
    return { ok: true, from: today, to: today, days: 1 };
  }
  if (period === "week") {
    const from = startOfWeekMonday(today);
    return { ok: true, from, to: today, days: dateDiffInclusive(from, today) };
  }
  if (period === "month") {
    const from = monthStartDate(today);
    return { ok: true, from, to: today, days: dateDiffInclusive(from, today) };
  }

  const fromParsed = fromInput ? parseDateString(fromInput) : null;
  const toParsed = toInput ? parseDateString(toInput) : null;
  if (!fromParsed || !toParsed) {
    return { ok: false, error: "請選擇有效的起訖日期。" };
  }
  if (fromParsed.date > toParsed.date) {
    return { ok: false, error: "迄日不可早於起日。" };
  }
  const days = dateDiffInclusive(fromParsed.date, toParsed.date);
  if (days > MAX_CUSTOM_RANGE_DAYS) {
    return {
      ok: false,
      error: `自訂區間不可超過 ${MAX_CUSTOM_RANGE_DAYS} 天。`,
    };
  }
  return { ok: true, from: fromParsed.date, to: toParsed.date, days };
}

function inRange(iso: string, startIso: string, endIso: string): boolean {
  const t = Date.parse(iso);
  return t >= Date.parse(startIso) && t < Date.parse(endIso);
}

function roundMoney(value: number): number {
  return Math.round(value);
}

function shortDateLabel(date: string): string {
  const parsed = parseDateString(date);
  return parsed ? `${parsed.month}/${parsed.day}` : date;
}

function itemsSummary(items: CheckoutItemRow[]): string {
  if (items.length === 0) return "—";
  return items
    .map((item) => {
      const quantity = Math.max(1, Math.round(Number(item.quantity) || 1));
      return quantity > 1 ? `${item.name} ×${quantity}` : item.name;
    })
    .join("、");
}

export async function loadRevenueReport(input: {
  shopId: string;
  today: string;
  period: RevenuePeriod;
  from: string;
  to: string;
}): Promise<
  { ok: true; report: RevenueReport } | { ok: false; error: string }
> {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  }

  const { shopId, today, period, from, to } = input;
  const startIso = taipeiDayRange(from).startIso;
  const endIso = taipeiDayRange(to).endIso;

  const [
    createdCheckoutsResult,
    voidedInRangeResult,
    depositAppointmentsResult,
    ledgerAllResult,
    staffResult,
    notificationsResult,
    overpaymentActionsResult,
    depositCreditLedgerResult,
    ecpayTestResult,
  ] = await Promise.all([
    supabase
      .from("checkouts")
      .select(
        "id,appointment_id,customer_id,staff_id,subtotal,discount,total,status,created_at,updated_at",
      )
      .eq("shop_id", shopId)
      .gte("created_at", startIso)
      .lt("created_at", endIso),
    supabase
      .from("checkouts")
      .select(
        "id,appointment_id,customer_id,staff_id,subtotal,discount,total,status,created_at,updated_at",
      )
      .eq("shop_id", shopId)
      .eq("status", "voided")
      .gte("updated_at", startIso)
      .lt("updated_at", endIso),
    supabase
      .from("appointments")
      .select(
        "id,customer_id,customer_name,deposit_amount,deposit_status,deposit_refunded_at,created_at,updated_at",
      )
      .eq("shop_id", shopId)
      .gt("deposit_amount", 0)
      .in("deposit_status", ["confirmed", "refunded", "forfeited"]),
    supabase
      .from("wallet_ledger")
      .select(
        "id,customer_id,account,change_amount,kind,note,checkout_id,appointment_id,created_at",
      )
      .eq("shop_id", shopId),
    supabase
      .from("staff_members")
      .select("id,display_name")
      .eq("shop_id", shopId),
    supabase
      .from("notifications")
      .select("appointment_id,created_at")
      .eq("shop_id", shopId)
      .eq("kind", "deposit_confirmed")
      .not("appointment_id", "is", null)
      .order("created_at", { ascending: true }),
    supabase
      .from("deposit_overpayment_actions")
      .select(
        "id,checkout_id,appointment_id,customer_id,disposition,refund_method,amount,status,operator_name,created_at,reversed_at",
      )
      .eq("shop_id", shopId),
    supabase
      .from("deposit_credit_ledger")
      .select("id,customer_id,checkout_id,change_amount,kind,created_at")
      .eq("shop_id", shopId),
    supabase
      .from("ecpay_transactions")
      .select("appointment_id")
      .eq("shop_id", shopId)
      .eq("is_test", true)
      .eq("status", "paid")
      .not("appointment_id", "is", null),
  ]);

  if (ecpayTestResult.error && !isMissingEcpayError(ecpayTestResult.error)) {
    return {
      ok: false,
      error: "讀取綠界測試交易資料時發生錯誤，請稍後再試。",
    };
  }

  if (overpaymentActionsResult.error || depositCreditLedgerResult.error) {
    if (
      isMissingDepositOverpaymentError(overpaymentActionsResult.error) ||
      isMissingDepositOverpaymentError(depositCreditLedgerResult.error)
    ) {
      return { ok: false, error: DEPOSIT_OVERPAYMENT_MIGRATION_HINT };
    }
    return {
      ok: false,
      error: "讀取訂金多付資料時發生錯誤，請稍後再試。",
    };
  }

  if (
    createdCheckoutsResult.error ||
    voidedInRangeResult.error ||
    depositAppointmentsResult.error ||
    ledgerAllResult.error ||
    staffResult.error
  ) {
    return {
      ok: false,
      error: "讀取營收資料時發生錯誤，請稍後再試。",
    };
  }

  const createdCheckouts = (createdCheckoutsResult.data ??
    []) as unknown as CheckoutRow[];
  const voidedInRange = (voidedInRangeResult.data ??
    []) as unknown as CheckoutRow[];
  const depositAppointments = (depositAppointmentsResult.data ??
    []) as unknown as AppointmentRow[];
  const ledgerAll = (ledgerAllResult.data ?? []) as unknown as LedgerRow[];
  const staffRows = (staffResult.data ?? []) as unknown as {
    id: string;
    display_name: string | null;
  }[];
  const notifications = (notificationsResult.data ?? []) as unknown as
    | NotificationRow[]
    | null;
  const overpaymentActions = (overpaymentActionsResult.data ??
    []) as unknown as OverpaymentActionRow[];
  const depositCreditLedgerAll = (depositCreditLedgerResult.data ??
    []) as unknown as DepositCreditLedgerRow[];
  const ecpayTestDepositAppointmentIds = new Set(
    (
      (ecpayTestResult.data ?? []) as unknown as { appointment_id: string | null }[]
    )
      .map((row) => row.appointment_id)
      .filter((id): id is string => Boolean(id)),
  );

  const checkoutsById = new Map<string, CheckoutRow>();
  for (const row of createdCheckouts) checkoutsById.set(row.id, row);
  for (const row of voidedInRange) checkoutsById.set(row.id, row);
  const checkoutIds = Array.from(checkoutsById.keys());
  const createdIds = new Set(createdCheckouts.map((row) => row.id));

  const appointmentById = new Map<string, AppointmentRow>();
  for (const row of depositAppointments) appointmentById.set(row.id, row);
  const checkoutAppointmentIds = Array.from(
    new Set(
      Array.from(checkoutsById.values())
        .map((row) => row.appointment_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const [itemsResult, paymentsResult, appointmentsResult, staffAllResult] =
    await Promise.all([
      checkoutIds.length > 0
        ? supabase
            .from("checkout_items")
            .select("id,checkout_id,kind,name,amount,quantity")
            .eq("shop_id", shopId)
            .in("checkout_id", checkoutIds)
        : Promise.resolve({ data: [], error: null }),
      checkoutIds.length > 0
        ? supabase
            .from("checkout_payments")
            .select("id,checkout_id,method,amount")
            .eq("shop_id", shopId)
            .in("checkout_id", checkoutIds)
        : Promise.resolve({ data: [], error: null }),
      checkoutAppointmentIds.length > 0
        ? supabase
            .from("appointments")
            .select(
              "id,customer_id,customer_name,deposit_amount,deposit_status,deposit_refunded_at,created_at,updated_at",
            )
            .eq("shop_id", shopId)
            .in("id", checkoutAppointmentIds)
        : Promise.resolve({ data: [], error: null }),
      supabase
        .from("staff_members")
        .select("id,display_name")
        .eq("shop_id", shopId),
    ]);

  if (
    itemsResult.error ||
    paymentsResult.error ||
    appointmentsResult.error ||
    staffAllResult.error
  ) {
    return {
      ok: false,
      error: "讀取營收明細時發生錯誤，請稍後再試。",
    };
  }

  const items = (itemsResult.data ?? []) as unknown as CheckoutItemRow[];
  const payments = (paymentsResult.data ?? []) as unknown as CheckoutPaymentRow[];
  const checkoutAppointments = (appointmentsResult.data ??
    []) as unknown as AppointmentRow[];
  for (const row of checkoutAppointments) appointmentById.set(row.id, row);

  const customerIds = new Set<string>();
  for (const row of checkoutsById.values()) {
    if (row.customer_id) customerIds.add(row.customer_id);
  }
  for (const row of appointmentById.values()) {
    if (row.customer_id) customerIds.add(row.customer_id);
  }
  for (const row of overpaymentActions) {
    if (row.customer_id) customerIds.add(row.customer_id);
  }
  for (const row of depositCreditLedgerAll) {
    if (row.customer_id) customerIds.add(row.customer_id);
  }
  const customerResult =
    customerIds.size > 0
      ? await supabase
          .from("customers")
          .select("id,name")
          .eq("shop_id", shopId)
          .in("id", Array.from(customerIds))
      : { data: [], error: null };
  if (customerResult.error) {
    return {
      ok: false,
      error: "讀取客人資料時發生錯誤，請稍後再試。",
    };
  }
  const customerById = new Map<string, string>();
  for (const row of (customerResult.data ?? []) as unknown as {
    id: string;
    name: string | null;
  }[]) {
    if (row.name) customerById.set(row.id, row.name);
  }

  const staffById = new Map<string, string>();
  for (const row of [...staffRows, ...((staffAllResult.data ?? []) as unknown as {
    id: string;
    display_name: string | null;
  }[])]) {
    if (row.id) staffById.set(row.id, row.display_name || "未命名人員");
  }

  const itemsByCheckout = new Map<string, CheckoutItemRow[]>();
  for (const item of items) {
    const list = itemsByCheckout.get(item.checkout_id) ?? [];
    list.push(item);
    itemsByCheckout.set(item.checkout_id, list);
  }

  const paymentsByCheckout = new Map<string, CheckoutPaymentRow[]>();
  for (const payment of payments) {
    const list = paymentsByCheckout.get(payment.checkout_id) ?? [];
    list.push(payment);
    paymentsByCheckout.set(payment.checkout_id, list);
  }

  const ledgerByCheckout = new Map<string, LedgerRow[]>();
  for (const row of ledgerAll) {
    if (!row.checkout_id || !checkoutsById.has(row.checkout_id)) continue;
    const list = ledgerByCheckout.get(row.checkout_id) ?? [];
    list.push(row);
    ledgerByCheckout.set(row.checkout_id, list);
  }

  const sourceByCheckout = new Map<string, RevenueSource>();
  const classifyCheckout = (checkoutId: string): RevenueSource => {
    const cached = sourceByCheckout.get(checkoutId);
    if (cached) return cached;
    const rows = ledgerByCheckout.get(checkoutId) ?? [];
    let source: RevenueSource = "checkout";
    if (
      rows.some(
        (row) =>
          row.kind === "topup" &&
          row.account === "stored_value" &&
          Number(row.change_amount) > 0,
      )
    ) {
      source = "topup";
    } else if (
      rows.some(
        (row) =>
          row.kind === "topup" &&
          row.account === "course_sessions" &&
          Number(row.change_amount) > 0,
      )
    ) {
      source = "course";
    }
    sourceByCheckout.set(checkoutId, source);
    return source;
  };

  const customerNameForCheckout = (checkout: CheckoutRow): string => {
    const appointment = checkout.appointment_id
      ? appointmentById.get(checkout.appointment_id)
      : null;
    const fromAppointment = appointment?.customer_name?.trim();
    if (fromAppointment) return fromAppointment;
    const fromCustomer = checkout.customer_id
      ? customerById.get(checkout.customer_id)
      : null;
    if (fromCustomer) return fromCustomer;
    const viaAppointmentCustomer = appointment?.customer_id
      ? customerById.get(appointment.customer_id)
      : null;
    return viaAppointmentCustomer || "散客";
  };

  // ---------- 現金流入 ----------
  const cashEvents: Array<CashDetailRow & { method: RevenuePaymentMethod }> = [];
  const methodTotals: Record<RevenuePaymentMethod, number> = {
    cash: 0,
    line_pay: 0,
    transfer: 0,
    card: 0,
  };
  let topupAndCourseIncluded = 0;

  const pushCashEvent = (args: {
    id: string;
    occurredAt: string;
    customerName: string;
    source: RevenueSource;
    method: RevenuePaymentMethod;
    amount: number;
    voided: boolean;
    countable?: boolean;
    note?: string | null;
  }) => {
    if (!REVENUE_PAYMENT_METHODS.includes(args.method)) return;
    if (!Number.isFinite(args.amount) || args.amount === 0) return;
    const parts = isoToTaipeiParts(args.occurredAt);
    cashEvents.push({
      id: args.id,
      occurredAt: args.occurredAt,
      date: parts.date,
      time: parts.time,
      customerName: args.customerName,
      source: args.source,
      method: args.method,
      methodLabel: REVENUE_PAYMENT_METHOD_LABELS[args.method],
      amount: roundMoney(args.amount),
      voided: args.voided,
      note: args.note ?? null,
    });
    if (args.countable !== false) {
      methodTotals[args.method] += args.amount;
    }
  };

  for (const checkout of createdCheckouts) {
    const source = classifyCheckout(checkout.id);
    const rows = paymentsByCheckout.get(checkout.id) ?? [];
    // 同本期建立又作廢：僅列示標示「作廢」，不計入總額
    const voidedSamePeriod =
      checkout.status === "voided" &&
      inRange(checkout.updated_at, startIso, endIso);
    const voidedLater =
      checkout.status === "voided" && !voidedSamePeriod;
    for (const payment of rows) {
      const method = payment.method as RevenuePaymentMethod;
      if (!REVENUE_PAYMENT_METHODS.includes(method)) continue;
      const amount = Number(payment.amount) || 0;
      if (amount === 0) continue;
      pushCashEvent({
        id: `pay-${payment.id}`,
        occurredAt: checkout.created_at,
        customerName: customerNameForCheckout(checkout),
        source,
        method,
        amount,
        voided: voidedSamePeriod,
        countable: !voidedSamePeriod,
        note: voidedSamePeriod
          ? "不計入總額"
          : voidedLater
            ? "後續已作廢"
            : null,
      });
      if (
        checkout.status === "completed" &&
        (source === "topup" || source === "course")
      ) {
        topupAndCourseIncluded += amount;
      }
    }
  }

  // 前期建立、本期作廢：本期以負數沖回
  for (const checkout of voidedInRange) {
    if (createdIds.has(checkout.id)) continue;
    const source = classifyCheckout(checkout.id);
    const rows = paymentsByCheckout.get(checkout.id) ?? [];
    for (const payment of rows) {
      const method = payment.method as RevenuePaymentMethod;
      if (!REVENUE_PAYMENT_METHODS.includes(method)) continue;
      const amount = Number(payment.amount) || 0;
      if (amount === 0) continue;
      pushCashEvent({
        id: `void-${checkout.id}-${payment.id}`,
        occurredAt: checkout.updated_at,
        customerName: customerNameForCheckout(checkout),
        source,
        method,
        amount: -amount,
        voided: true,
        note: "作廢沖回",
      });
    }
  }

  // 已確認定金：儲值金圈存的定金不算外部新現金
  const walletHeldAppointmentIds = new Set<string>();
  for (const row of ledgerAll) {
    if (
      row.appointment_id &&
      row.account === "stored_value" &&
      row.kind === "deduct" &&
      (row.note ?? "").includes("旺季訂金圈存")
    ) {
      walletHeldAppointmentIds.add(row.appointment_id);
    }
  }
  const depositConfirmedAt = new Map<string, string>();
  for (const row of notifications ?? []) {
    if (row.appointment_id && !depositConfirmedAt.has(row.appointment_id)) {
      depositConfirmedAt.set(row.appointment_id, row.created_at);
    }
  }
  for (const appointment of depositAppointments) {
    if (walletHeldAppointmentIds.has(appointment.id)) continue;
    // 綠界測試交易一律排除在現金流入報表之外
    if (ecpayTestDepositAppointmentIds.has(appointment.id)) continue;
    const amount = Math.max(0, Number(appointment.deposit_amount) || 0);
    if (amount === 0) continue;
    const customerName =
      appointment.customer_name?.trim() ||
      (appointment.customer_id
        ? customerById.get(appointment.customer_id)
        : null) ||
      "客人";
    const receivedAt =
      depositConfirmedAt.get(appointment.id) ?? appointment.created_at;
    if (inRange(receivedAt, startIso, endIso)) {
      pushCashEvent({
        id: `deposit-${appointment.id}`,
        occurredAt: receivedAt,
        customerName,
        source: "deposit",
        method: "transfer",
        amount,
        voided: false,
        note: null,
      });
    }
    if (
      appointment.deposit_status === "refunded" &&
      appointment.deposit_refunded_at &&
      inRange(appointment.deposit_refunded_at, startIso, endIso)
    ) {
      pushCashEvent({
        id: `deposit-refund-${appointment.id}`,
        occurredAt: appointment.deposit_refunded_at,
        customerName,
        source: "deposit",
        method: "transfer",
        amount: -amount,
        voided: false,
        note: "退款沖回",
      });
    }
  }

  // 訂金多付退款：現金流入以負數沖回；作廢結帳時以正數沖回原退款
  for (const action of overpaymentActions) {
    if (action.disposition !== "refund") continue;
    const method = action.refund_method as RevenuePaymentMethod | null;
    if (!method || !REVENUE_PAYMENT_METHODS.includes(method)) continue;
    const amount = Math.max(0, roundMoney(Number(action.amount) || 0));
    if (amount === 0) continue;
    const appointment = action.appointment_id
      ? appointmentById.get(action.appointment_id)
      : null;
    const customerName =
      appointment?.customer_name?.trim() ||
      (action.customer_id ? customerById.get(action.customer_id) : null) ||
      "客人";
    if (inRange(action.created_at, startIso, endIso)) {
      pushCashEvent({
        id: `overpay-refund-${action.id}`,
        occurredAt: action.created_at,
        customerName,
        source: "deposit",
        method,
        amount: -amount,
        voided: false,
        note: `訂金多付退款（${DEPOSIT_REFUND_METHOD_LABELS[method as DepositRefundMethod] ?? method}）`,
      });
    }
    if (
      action.reversed_at &&
      inRange(action.reversed_at, startIso, endIso)
    ) {
      pushCashEvent({
        id: `overpay-refund-reverse-${action.id}`,
        occurredAt: action.reversed_at,
        customerName,
        source: "deposit",
        method,
        amount,
        voided: false,
        note: "作廢結帳沖回訂金多付退款",
      });
    }
  }

  cashEvents.sort((a, b) => {
    const diff = Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });

  const cashByMethod = REVENUE_PAYMENT_METHODS.map((method) => ({
    method,
    label: REVENUE_PAYMENT_METHOD_LABELS[method],
    amount: roundMoney(methodTotals[method]),
  })).filter((item) => item.amount !== 0);
  const cashInflowTotal = roundMoney(
    REVENUE_PAYMENT_METHODS.reduce(
      (sum, method) => sum + methodTotals[method],
      0,
    ),
  );

  // ---------- 實際營收：完成結帳的服務＋商品（折扣後，含各種抵扣） ----------
  const creditUseByCheckout = new Map<string, number>();
  for (const row of depositCreditLedgerAll) {
    if (row.kind !== "use" || !row.checkout_id) continue;
    const change = Number(row.change_amount) || 0;
    if (change < 0) {
      creditUseByCheckout.set(
        row.checkout_id,
        (creditUseByCheckout.get(row.checkout_id) ?? 0) + -change,
      );
    }
  }
  const revenueDetail: RevenueDetailRow[] = [];
  let revenueTotal = 0;
  let serviceTotal = 0;
  let productTotal = 0;
  let completedRevenueCount = 0;
  const staffAcc = new Map<
    string,
    { revenue: number; serviceCount: number; productAmount: number }
  >();

  const createdSorted = createdCheckouts
    .slice()
    .sort(
      (a, b) =>
        Date.parse(a.created_at) - Date.parse(b.created_at) ||
        a.id.localeCompare(b.id),
    );

  for (const checkout of createdSorted) {
    const source = classifyCheckout(checkout.id);
    if (source !== "checkout") continue;

    const checkoutItems = itemsByCheckout.get(checkout.id) ?? [];
    const subtotal = Math.max(0, Number(checkout.subtotal) || 0);
    let serviceBase = 0;
    let productBase = 0;
    let firstServiceAmount = 0;
    for (const item of checkoutItems) {
      const amount = Math.max(0, Number(item.amount) || 0);
      if (item.kind === "product") {
        productBase += amount;
      } else {
        serviceBase += amount;
        if (item.kind === "service" && firstServiceAmount === 0) {
          firstServiceAmount = amount;
        }
      }
    }
    if (serviceBase === 0 && productBase === 0) serviceBase = subtotal;

    const ledgerRows = ledgerByCheckout.get(checkout.id) ?? [];
    let storedUsed = 0;
    let voucherUsed = 0;
    let courseDeducted = false;
    for (const row of ledgerRows) {
      const change = Number(row.change_amount) || 0;
      if (row.kind !== "deduct" || change >= 0) continue;
      if (row.account === "stored_value") storedUsed += -change;
      else if (row.account === "product_voucher") voucherUsed += -change;
      else if (row.account === "course_sessions") courseDeducted = true;
    }
    const walletUsed = storedUsed + voucherUsed;
    const recordedDiscount = Math.max(0, Number(checkout.discount) || 0);
    const totalPaid = Math.max(0, Number(checkout.total) || 0);

    const courseCoverage = courseDeducted
      ? Math.min(firstServiceAmount, Math.max(0, recordedDiscount - walletUsed))
      : 0;

    let depositApplied = 0;
    const appointment = checkout.appointment_id
      ? appointmentById.get(checkout.appointment_id)
      : null;
    if (appointment && appointment.deposit_status === "confirmed") {
      const depositAmount = Math.max(0, Number(appointment.deposit_amount) || 0);
      if (depositAmount > 0) {
        depositApplied =
          totalPaid > 0
            ? depositAmount
            : Math.min(
                depositAmount,
                Math.max(0, recordedDiscount - walletUsed - courseCoverage),
              );
      }
    }

    const depositCreditUsed = creditUseByCheckout.get(checkout.id) ?? 0;
    const manualDiscount = Math.min(
      subtotal,
      Math.max(
        0,
        recordedDiscount -
          walletUsed -
          courseCoverage -
          depositApplied -
          depositCreditUsed,
      ),
    );
    const revenue = Math.max(0, roundMoney(subtotal - manualDiscount));
    const baseTotal = serviceBase + productBase;
    const productRev =
      baseTotal > 0
        ? Math.min(revenue, roundMoney((revenue * productBase) / baseTotal))
        : 0;
    const serviceRev = revenue - productRev;

    const paymentLabels: string[] = [];
    for (const payment of paymentsByCheckout.get(checkout.id) ?? []) {
      const method = payment.method as RevenuePaymentMethod;
      const amount = roundMoney(Number(payment.amount) || 0);
      if (!REVENUE_PAYMENT_METHOD_LABELS[method] || amount === 0) continue;
      paymentLabels.push(
        `${REVENUE_PAYMENT_METHOD_LABELS[method]} ${amount.toLocaleString("zh-TW")}`,
      );
    }
    if (storedUsed > 0) {
      paymentLabels.push(
        `儲值金 ${roundMoney(storedUsed).toLocaleString("zh-TW")}`,
      );
    }
    if (voucherUsed > 0) {
      paymentLabels.push(
        `商品券 ${roundMoney(voucherUsed).toLocaleString("zh-TW")}`,
      );
    }
    if (courseCoverage > 0) paymentLabels.push("課程 1 堂");
    if (depositApplied > 0) {
      paymentLabels.push(
        `定金 ${roundMoney(depositApplied).toLocaleString("zh-TW")}`,
      );
    }
    if (depositCreditUsed > 0) {
      paymentLabels.push(
        `未消費訂金 ${roundMoney(depositCreditUsed).toLocaleString("zh-TW")}`,
      );
    }

    const voided = checkout.status === "voided";
    const staffName = checkout.staff_id
      ? staffById.get(checkout.staff_id) || "未命名人員"
      : "未指定";
    const parts = isoToTaipeiParts(checkout.created_at);
    revenueDetail.push({
      id: `revenue-${checkout.id}`,
      occurredAt: checkout.created_at,
      date: parts.date,
      time: parts.time,
      customerName: customerNameForCheckout(checkout),
      staffName,
      methodLabel: paymentLabels.join("、") || "—",
      note: itemsSummary(checkoutItems),
      amount: revenue,
      voided,
    });

    if (voided) continue;

    completedRevenueCount += 1;
    revenueTotal += revenue;
    serviceTotal += serviceRev;
    productTotal += productRev;

    const staffKey = checkout.staff_id ?? "__unassigned__";
    const record = staffAcc.get(staffKey) ?? {
      revenue: 0,
      serviceCount: 0,
      productAmount: 0,
    };
    record.revenue += revenue;
    record.productAmount += productRev;
    if (serviceBase > 0) record.serviceCount += 1;
    staffAcc.set(staffKey, record);
  }

  revenueDetail.sort((a, b) => {
    const diff = Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });

  const staff: StaffPerformanceRow[] = Array.from(staffAcc.entries())
    .map(([staffId, record]) => ({
      staffId,
      staffName:
        staffId === "__unassigned__"
          ? "未指定美容師"
          : staffById.get(staffId) || "未命名人員",
      revenue: roundMoney(record.revenue),
      serviceCount: record.serviceCount,
      productAmount: roundMoney(record.productAmount),
    }))
    .filter(
      (row) => row.revenue !== 0 || row.serviceCount > 0 || row.productAmount !== 0,
    )
    .sort((a, b) => {
      const diff = b.revenue - a.revenue;
      return diff !== 0 ? diff : a.staffName.localeCompare(b.staffName, "zh-TW");
    });

  // ---------- 每日實際營收 ----------
  const revenueByCheckoutId = new Map<string, number>();
  for (const row of revenueDetail) {
    if (row.voided) continue;
    revenueByCheckoutId.set(row.id.slice("revenue-".length), row.amount);
  }
  const dailyRevenueByDate = new Map<string, number>();
  for (const checkout of createdSorted) {
    if (checkout.status !== "completed") continue;
    const revenue = revenueByCheckoutId.get(checkout.id);
    if (revenue === undefined) continue;
    const date = isoToTaipeiParts(checkout.created_at).date;
    dailyRevenueByDate.set(date, (dailyRevenueByDate.get(date) ?? 0) + revenue);
  }
  const dates: string[] = [];
  for (let cursor = from; cursor <= to; cursor = addDays(cursor, 1)) {
    dates.push(cursor);
    if (dates.length > MAX_CUSTOM_RANGE_DAYS) break;
  }
  const maxDailyValue = dates.reduce(
    (max, date) => Math.max(max, dailyRevenueByDate.get(date) ?? 0),
    0,
  );
  let maxAssigned = false;
  const daily: DailyRevenuePoint[] = dates.map((date) => {
    const revenue = roundMoney(dailyRevenueByDate.get(date) ?? 0);
    let isMax = false;
    if (maxDailyValue > 0 && revenue === maxDailyValue && !maxAssigned) {
      isMax = true;
      maxAssigned = true;
    }
    return {
      date,
      label: shortDateLabel(date),
      revenue,
      isMax,
    };
  });

  // ---------- 今日逐筆結帳清單 ----------
  const todayCheckouts: TodayCheckoutRow[] =
    period === "today"
      ? createdCheckouts
          .slice()
          .sort(
            (a, b) =>
              Date.parse(b.created_at) - Date.parse(a.created_at) ||
              a.id.localeCompare(b.id),
          )
          .map((checkout) => {
            const parts = isoToTaipeiParts(checkout.created_at);
            return {
              id: checkout.id,
              time: parts.time,
              customerName: customerNameForCheckout(checkout),
              itemsSummary: itemsSummary(
                itemsByCheckout.get(checkout.id) ?? [],
              ),
              total: roundMoney(Number(checkout.total) || 0),
              voided: checkout.status === "voided",
              source: classifyCheckout(checkout.id),
            };
          })
      : [];

  // ---------- 未消費餘額（目前全店，不受期間影響） ----------
  let storedValue = 0;
  let productVoucher = 0;
  const courseByCustomer = new Map<
    string,
    { purchased: number; gifted: number; opening: number; deductions: number }
  >();
  for (const row of ledgerAll) {
    const amount = Number(row.change_amount) || 0;
    if (row.account === "stored_value") {
      storedValue += amount;
    } else if (row.account === "product_voucher") {
      productVoucher += amount;
    } else if (row.account === "course_sessions") {
      const acc = courseByCustomer.get(row.customer_id) ?? {
        purchased: 0,
        gifted: 0,
        opening: 0,
        deductions: 0,
      };
      if (row.kind === "gift") {
        if (amount >= 0) acc.gifted += amount;
        else acc.deductions += amount;
      } else if (amount < 0) {
        acc.deductions += amount;
      } else {
        acc.purchased += amount;
        if (row.kind === "opening") acc.opening += amount;
      }
      courseByCustomer.set(row.customer_id, acc);
    }
  }
  let purchasedSessions = 0;
  let giftedSessions = 0;
  let openingSessions = 0;
  for (const acc of courseByCustomer.values()) {
    let gifted = Math.max(0, acc.gifted);
    let purchased = Math.max(0, acc.purchased);
    let deplete = Math.abs(acc.deductions);
    // 扣堂先扣贈送堂數，不足再扣購買（含期初）堂數
    const fromGift = Math.min(gifted, deplete);
    gifted -= fromGift;
    deplete -= fromGift;
    purchased = Math.max(0, purchased - deplete);
    purchasedSessions += purchased;
    giftedSessions += gifted;
    openingSessions += acc.opening;
  }
  storedValue = Math.max(0, roundMoney(storedValue));
  productVoucher = Math.max(0, roundMoney(productVoucher));
  const depositCreditByCustomer = new Map<string, number>();
  for (const row of depositCreditLedgerAll) {
    depositCreditByCustomer.set(
      row.customer_id,
      (depositCreditByCustomer.get(row.customer_id) ?? 0) +
        (Number(row.change_amount) || 0),
    );
  }
  let depositCredit = 0;
  for (const balance of depositCreditByCustomer.values()) {
    depositCredit += Math.max(0, roundMoney(balance));
  }
  depositCredit = Math.max(0, roundMoney(depositCredit));

  const report: RevenueReport = {
    period,
    today,
    range: { from, to, days: dateDiffInclusive(from, to) },
    generatedAt: new Date().toISOString(),
    cashInflow: {
      total: cashInflowTotal,
      byMethod: cashByMethod,
      topupAndCourseIncluded: roundMoney(topupAndCourseIncluded),
      detail: cashEvents.map((row) => ({
        id: row.id,
        occurredAt: row.occurredAt,
        date: row.date,
        time: row.time,
        customerName: row.customerName,
        source: row.source,
        methodLabel: row.methodLabel,
        amount: row.amount,
        voided: row.voided,
        note: row.note ?? null,
      })),
    },
    actualRevenue: {
      total: roundMoney(revenueTotal),
      service: roundMoney(serviceTotal),
      product: roundMoney(productTotal),
      hasCompleted: completedRevenueCount > 0,
      detail: revenueDetail,
    },
    unspentBalance: {
      storedValue,
      productVoucher,
      depositCredit,
      total: storedValue + productVoucher + depositCredit,
      course: {
        totalSessions: purchasedSessions + giftedSessions,
        purchased: purchasedSessions,
        gifted: giftedSessions,
        opening: openingSessions,
      },
    },
    staff,
    daily,
    todayCheckouts,
    empty: cashEvents.length === 0 && revenueDetail.length === 0,
  };

  return { ok: true, report };
}
