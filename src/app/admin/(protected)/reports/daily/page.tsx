import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  WEEKDAY_LABELS,
  addDays,
  isoToTaipeiParts,
  parseDateString,
  taipeiDayRange,
  todayInTaipei,
} from "@/lib/calendar";
import {
  DEPOSIT_OVERPAYMENT_LABELS,
  DEPOSIT_REFUND_METHOD_LABELS,
  isDepositOverpaymentDisposition,
  isDepositRefundMethod,
  type DepositOverpaymentDisposition,
  type DepositRefundMethod,
} from "@/lib/deposit-overpayment";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
} from "../../checkout/types";
import VoidCheckoutButton from "./void-checkout-button";
import styles from "./reports.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type DailyReportPageProps = {
  searchParams: Promise<{ date?: string; notice?: string; t?: string }>;
};

type CheckoutRow = {
  id: string;
  appointment_id: string | null;
  customer_id: string | null;
  staff_id: string;
  subtotal: number;
  discount: number;
  total: number;
  status: "completed" | "voided";
  note: string | null;
  created_at: string;
};

type ItemRow = {
  checkout_id: string;
  kind: string;
  name: string;
  unit_price: number;
  quantity: number;
  amount: number;
};

type PaymentRow = {
  checkout_id: string;
  method: PaymentMethod;
  amount: number;
};

type AppointmentRow = {
  id: string;
  customer_name: string;
  service_name: string;
};

type CustomerRow = {
  id: string;
  name: string;
};

type OverpaymentActionRow = {
  checkout_id: string;
  disposition: DepositOverpaymentDisposition;
  refund_method: DepositRefundMethod | null;
  amount: number;
  operator_name: string;
  status: string;
};

function formatMoney(value: number): string {
  return `NT$ ${value.toLocaleString("zh-TW")}`;
}

function isMissingCheckoutTable(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /relation .* does not exist|could not find the table/i.test(
    error.message ?? "",
  );
}

export default async function DailyReportPage({
  searchParams,
}: DailyReportPageProps) {
  await connection();
  await requireAdmin();

  const params = await searchParams;
  const today = todayInTaipei();
  const parsedDate =
    typeof params.date === "string" ? parseDateString(params.date) : null;
  const selectedDate = parsedDate?.date ?? today;
  const notice =
    typeof params.notice === "string" && params.notice ? params.notice : null;
  const dateLabel = parsedDate
    ? `${parsedDate.year} 年 ${parsedDate.month} 月 ${parsedDate.day} 日（週${WEEKDAY_LABELS[parsedDate.weekday]}）`
    : selectedDate;

  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();

  if (!supabase || !shop) {
    return (
      <div className={styles.content}>
        <section className={styles.errorBox} role="alert">
          目前無法載入對帳資料，請確認 Supabase 環境變數與店家資料。
        </section>
      </div>
    );
  }

  const { startIso, endIso } = taipeiDayRange(selectedDate);

  const [checkoutsResult, staffResult] = await Promise.all([
    supabase
      .from("checkouts")
      .select(
        "id, appointment_id, customer_id, staff_id, subtotal, discount, total, status, note, created_at",
      )
      .eq("shop_id", shop.id)
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .order("created_at", { ascending: true }),
    supabase
      .from("staff_members")
      .select("id, display_name")
      .eq("shop_id", shop.id),
  ]);

  let loadError: string | null = null;
  if (checkoutsResult.error || staffResult.error) {
    loadError = isMissingCheckoutTable(checkoutsResult.error)
      ? "資料庫尚未套用結帳 migration，請先執行 supabase/migrations/20261221_0007_checkout.sql。"
      : "讀取對帳資料時發生錯誤，請稍後再試。";
  }

  const checkouts = (checkoutsResult.data ?? []) as CheckoutRow[];
  const checkoutIds = checkouts.map((checkout) => checkout.id);
  const appointmentIds = Array.from(
    new Set(
      checkouts
        .map((checkout) => checkout.appointment_id)
        .filter((value): value is string => Boolean(value)),
    ),
  );
  const customerIds = Array.from(
    new Set(
      checkouts
        .map((checkout) => checkout.customer_id)
        .filter((value): value is string => Boolean(value)),
    ),
  );

  let items: ItemRow[] = [];
  let payments: PaymentRow[] = [];
  let appointments: AppointmentRow[] = [];
  let customers: CustomerRow[] = [];
  let overpaymentActions: OverpaymentActionRow[] = [];

  if (!loadError && checkoutIds.length > 0) {
    const [
      itemsResult,
      paymentsResult,
      appointmentsResult,
      customersResult,
      overpaymentActionsResult,
    ] = await Promise.all([
      supabase
        .from("checkout_items")
        .select("checkout_id, kind, name, unit_price, quantity, amount")
        .eq("shop_id", shop.id)
        .in("checkout_id", checkoutIds),
      supabase
        .from("checkout_payments")
        .select("checkout_id, method, amount")
        .eq("shop_id", shop.id)
        .in("checkout_id", checkoutIds),
      appointmentIds.length > 0
        ? supabase
            .from("appointments")
            .select("id, customer_name, service_name")
            .eq("shop_id", shop.id)
            .in("id", appointmentIds)
        : Promise.resolve({ data: [], error: null }),
      customerIds.length > 0
        ? supabase
            .from("customers")
            .select("id, name")
            .eq("shop_id", shop.id)
            .in("id", customerIds)
        : Promise.resolve({ data: [], error: null }),
      supabase
        .from("deposit_overpayment_actions")
        .select("checkout_id, disposition, refund_method, amount, operator_name, status")
        .eq("shop_id", shop.id)
        .in("checkout_id", checkoutIds),
    ]);

    if (
      itemsResult.error ||
      paymentsResult.error ||
      appointmentsResult.error ||
      customersResult.error
    ) {
      loadError = "讀取結帳明細時發生錯誤，請稍後再試。";
    } else {
      items = (itemsResult.data ?? []) as ItemRow[];
      payments = (paymentsResult.data ?? []) as PaymentRow[];
      appointments = (appointmentsResult.data ?? []) as AppointmentRow[];
      customers = (customersResult.data ?? []) as CustomerRow[];
      if (!overpaymentActionsResult.error) {
        overpaymentActions = (overpaymentActionsResult.data ??
          []) as OverpaymentActionRow[];
      }
    }
  }

  const staffNameById = new Map(
    ((staffResult.data ?? []) as { id: string; display_name: string }[]).map(
      (row) => [row.id, row.display_name],
    ),
  );
  const appointmentById = new Map(
    appointments.map((row) => [row.id, row]),
  );
  const customerById = new Map(customers.map((row) => [row.id, row]));
  const overpaymentByCheckout = new Map(
    overpaymentActions.map((row) => [row.checkout_id, row]),
  );
  const itemsByCheckout = new Map<string, ItemRow[]>();
  for (const item of items) {
    const list = itemsByCheckout.get(item.checkout_id) ?? [];
    list.push(item);
    itemsByCheckout.set(item.checkout_id, list);
  }
  const paymentsByCheckout = new Map<string, PaymentRow[]>();
  for (const payment of payments) {
    const list = paymentsByCheckout.get(payment.checkout_id) ?? [];
    list.push(payment);
    paymentsByCheckout.set(payment.checkout_id, list);
  }

  const totalsByMethod: Record<PaymentMethod, number> = {
    cash: 0,
    line_pay: 0,
    transfer: 0,
    card: 0,
  };
  const countsByMethod: Record<PaymentMethod, number> = {
    cash: 0,
    line_pay: 0,
    transfer: 0,
    card: 0,
  };
  let completedCount = 0;
  let voidedCount = 0;
  let revenueTotal = 0;

  for (const checkout of checkouts) {
    if (checkout.status === "completed") {
      completedCount += 1;
      revenueTotal += checkout.total;
      for (const payment of paymentsByCheckout.get(checkout.id) ?? []) {
        if (payment.method in totalsByMethod) {
          totalsByMethod[payment.method] += payment.amount;
          countsByMethod[payment.method] += 1;
        }
      }
    } else {
      voidedCount += 1;
    }
  }

  const displayCheckouts = [...checkouts].reverse();

  return (
    <div className={styles.content}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>每日對帳</h1>
          <p className={styles.sub}>{dateLabel}</p>
        </div>
        {/* 原生連結 */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/admin/checkout/new" className={styles.quickLink}>
          ＋ 快速結帳
        </a>
      </header>

      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}

      <div className={styles.dateBar}>
        {/* 原生連結 */}
        <a
          href={`/admin/reports/daily?date=${addDays(selectedDate, -1)}`}
          className={styles.dayNavLink}
          aria-label="前一天"
        >
          ‹
        </a>
        <form method="get" action="/admin/reports/daily" className={styles.dateForm}>
          <input
            type="date"
            name="date"
            defaultValue={selectedDate}
            className={styles.dateInput}
            aria-label="選擇日期"
          />
          <button type="submit" className={styles.queryButton}>
            查詢
          </button>
        </form>
        {/* 原生連結 */}
        <a
          href={`/admin/reports/daily?date=${addDays(selectedDate, 1)}`}
          className={styles.dayNavLink}
          aria-label="後一天"
        >
          ›
        </a>
      </div>

      {loadError ? (
        <section className={styles.errorBox} role="alert">
          {loadError}
        </section>
      ) : (
        <>
          <section className={styles.statsGrid} aria-label="付款方式統計">
            {PAYMENT_METHODS.map((method) => (
              <div key={method} className={styles.statCard}>
                <p className={styles.statLabel}>
                  {PAYMENT_METHOD_LABELS[method]}
                </p>
                <p className={styles.statValue}>
                  {formatMoney(totalsByMethod[method])}
                </p>
                <p className={styles.statCount}>
                  {countsByMethod[method]} 筆
                </p>
              </div>
            ))}
          </section>

          <section className={styles.summaryCard} aria-label="當日結帳摘要">
            <div className={styles.summaryItem}>
              <p className={styles.summaryLabel}>結帳筆數</p>
              <p className={styles.summaryValue}>
                {completedCount} 筆
                {voidedCount > 0 ? `（另有 ${voidedCount} 筆作廢）` : ""}
              </p>
            </div>
            <div className={styles.summaryItem}>
              <p className={styles.summaryLabel}>營收合計</p>
              <p className={styles.revenueValue}>{formatMoney(revenueTotal)}</p>
            </div>
          </section>

          <section className={styles.listSection} aria-label="結帳清單">
            <h2 className={styles.sectionTitle}>結帳清單</h2>
            {displayCheckouts.length === 0 ? (
              <p className={styles.empty}>這天還沒有結帳紀錄。</p>
            ) : (
              <div className={styles.list}>
                {displayCheckouts.map((checkout) => {
                  const appointment = checkout.appointment_id
                    ? appointmentById.get(checkout.appointment_id)
                    : undefined;
                  const checkoutItems =
                    itemsByCheckout.get(checkout.id) ?? [];
                  const checkoutPayments =
                    paymentsByCheckout.get(checkout.id) ?? [];
                  const created = isoToTaipeiParts(checkout.created_at);
                  const overpaymentAction = overpaymentByCheckout.get(checkout.id);
                  const customerName =
                    appointment?.customer_name ??
                    (checkout.customer_id
                      ? customerById.get(checkout.customer_id)?.name
                      : null) ??
                    "散客";
                  const staffName =
                    staffNameById.get(checkout.staff_id) ?? "未知人員";
                  return (
                    <article
                      key={checkout.id}
                      className={
                        checkout.status === "voided"
                          ? `${styles.checkoutCard} ${styles.cardVoided}`
                          : styles.checkoutCard
                      }
                    >
                      <div className={styles.cardTop}>
                        <div className={styles.cardHeading}>
                          <p className={styles.customerName}>{customerName}</p>
                          <p className={styles.meta}>
                            {created.time}・{staffName}
                            {appointment
                              ? `・${appointment.service_name}`
                              : ""}
                          </p>
                        </div>
                        <span
                          className={
                            checkout.status === "completed"
                              ? styles.badgeDone
                              : styles.badgeVoided
                          }
                        >
                          {checkout.status === "completed" ? "完成" : "已作廢"}
                        </span>
                      </div>

                      {checkoutItems.length > 0 && (
                        <ul className={styles.itemList}>
                          {checkoutItems.map((item, index) => (
                            <li
                              key={`${checkout.id}-item-${index}`}
                              className={styles.itemLine}
                            >
                              <span>
                                {item.name}
                                {item.quantity > 1
                                  ? ` × ${item.quantity}`
                                  : ""}
                              </span>
                              <span>{formatMoney(item.amount)}</span>
                            </li>
                          ))}
                        </ul>
                      )}

                      {checkout.discount > 0 && (
                        <p className={styles.meta}>
                          小計 {formatMoney(checkout.subtotal)}・折扣 -
                          {formatMoney(checkout.discount)}
                        </p>
                      )}

                      {overpaymentAction &&
                        isDepositOverpaymentDisposition(
                          overpaymentAction.disposition,
                        ) && (
                          <p className={styles.meta}>
                            訂金多付：
                            {DEPOSIT_OVERPAYMENT_LABELS[overpaymentAction.disposition]}{" "}
                            {formatMoney(Number(overpaymentAction.amount) || 0)}
                            {overpaymentAction.disposition === "refund" &&
                            isDepositRefundMethod(overpaymentAction.refund_method)
                              ? `（${DEPOSIT_REFUND_METHOD_LABELS[overpaymentAction.refund_method]}）`
                              : ""}
                            ・操作者 {overpaymentAction.operator_name}
                            {overpaymentAction.status === "reversed"
                              ? "・已隨作廢還原"
                              : ""}
                          </p>
                        )}

                      <p className={styles.payLine}>
                        {checkoutPayments.length > 0
                          ? `付款：${checkoutPayments
                              .map(
                                (payment) =>
                                  `${PAYMENT_METHOD_LABELS[payment.method] ?? payment.method} ${formatMoney(payment.amount)}`,
                              )
                              .join("・")}`
                          : "付款：—"}
                      </p>

                      {checkout.note && (
                        <p className={styles.noteText}>備註：{checkout.note}</p>
                      )}

                      <div className={styles.cardFooter}>
                        <span className={styles.totalText}>
                          合計 {formatMoney(checkout.total)}
                        </span>
                        {checkout.status === "completed" && (
                          <VoidCheckoutButton checkoutId={checkout.id} />
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
