import { connection } from "next/server";
import {
  isoToTaipeiParts,
  parseDateString,
  WEEKDAY_LABELS,
} from "@/lib/calendar";
import { isOverdue } from "@/lib/deposit-server";
import {
  formatTaipeiDateTime,
  normalizeDepositStatus,
} from "@/lib/deposit";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import DepositPayPanel, { CopyAccountButton } from "./deposit-pay-panel";
import styles from "../../[serviceId]/booking.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type SuccessPageProps = {
  params: Promise<{ appointmentId: string }>;
};

function NotFound() {
  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>
        <section className={styles.noticeCard} role="alert">
          找不到這筆預約資料。
        </section>
      </div>
    </main>
  );
}

export default async function BookingSuccessPage({
  params,
}: SuccessPageProps) {
  await connection();

  const { appointmentId } = await params;
  const supabase = getSupabaseAdmin();
  if (!supabase) return <NotFound />;

  // 成功頁只查一次預約（內嵌美容師名稱）並與快取店家設定並行，不重查整包資料
  const [appointmentResult, shop] = await Promise.all([
    supabase
      .from("appointments")
      .select(
        "id, shop_id, staff_id, customer_id, customer_name, service_name, starts_at, ends_at, status, price_snapshot, deposit_amount, deposit_status, deposit_due_at, transfer_last5, staff_members(display_name)",
      )
      .eq("id", appointmentId)
      .eq("status", "confirmed")
      .maybeSingle(),
    getCurrentShopSettings(),
  ]);

  const appointment = appointmentResult.data as
    | {
        id: string;
        shop_id: string;
        staff_id: string | null;
        customer_name: string;
        service_name: string;
        starts_at: string;
        ends_at: string;
        price_snapshot: number | null;
        deposit_amount: number | null;
        deposit_status: string | null;
        deposit_due_at: string | null;
        transfer_last5: string | null;
        staff_members?:
          | { display_name?: string | null }
          | { display_name?: string | null }[]
          | null;
      }
    | null;
  if (!appointment) {
    console.warn(
      "[book/success] rejected",
      JSON.stringify({
        shopId: shop?.id ?? null,
        appointmentId,
        reason: "not_found_or_other_shop",
      }),
    );
    return <NotFound />;
  }

  const shopRow = shop && shop.id === appointment.shop_id ? shop : null;
  if (!shopRow) {
    console.warn(
      "[book/success] rejected",
      JSON.stringify({
        shopId: shop?.id ?? null,
        appointmentShopId: appointment.shop_id,
        appointmentId,
        reason: "shop_mismatch_or_invalid_shop",
      }),
    );
    return <NotFound />;
  }

  const staffEmbed = appointment.staff_members;
  const staffName =
    (Array.isArray(staffEmbed) ? staffEmbed[0] : staffEmbed)?.display_name ??
    "—";

  const start = isoToTaipeiParts(String(appointment.starts_at));
  const end = isoToTaipeiParts(String(appointment.ends_at));
  const startDate = parseDateString(start.date);
  const dateLabel = startDate
    ? `${startDate.year}年${startDate.month}月${startDate.day}日（${WEEKDAY_LABELS[startDate.weekday]}）`
    : start.date;
  const timeLabel = `${start.time}–${end.time}`;

  const depositAmount = Number(appointment.deposit_amount ?? 0);
  const depositStatus = normalizeDepositStatus(appointment.deposit_status);
  const depositDueAt = appointment.deposit_due_at
    ? String(appointment.deposit_due_at)
    : null;
  const transferLast5 = String(appointment.transfer_last5 ?? "").trim();
  const isDepositFlow =
    depositAmount > 0 &&
    ["pending", "submitted", "confirmed"].includes(depositStatus);
  const duePassed = isOverdue(depositDueAt);

  if (isDepositFlow) {
    const deadlineText = depositDueAt
      ? formatTaipeiDateTime(depositDueAt)
      : "—";
    const hasBankInfo = Boolean(
      shopRow.bankName ||
        shopRow.bankCode ||
        shopRow.bankAccount ||
        shopRow.bankAccountName,
    );
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className={styles.backLink}>
            ‹ 返回首頁
          </a>

          <section className={styles.successCard}>
            <p className={styles.successBadge}>旺季訂金</p>
            <h1 className={`${styles.successTitle} ${styles.serif}`}>
              預約已保留
            </h1>
            {depositStatus === "pending" && (
              <p className={styles.depositDeadline}>
                {duePassed
                  ? "已超過匯款期限，預約將自動取消，請重新預約。"
                  : `請於 ${deadlineText} 前完成匯款，逾時將自動取消預約。`}
              </p>
            )}
            {depositStatus === "submitted" && (
              <p className={styles.depositDeadlineMuted}>
                已送出，店家核對中。
              </p>
            )}
            {depositStatus === "confirmed" && (
              <p className={styles.depositConfirmed}>
                訂金已確認，已完成付款。
              </p>
            )}

            <dl className={styles.successList}>
              <div className={styles.successRow}>
                <dt>服務</dt>
                <dd>{appointment.service_name}</dd>
              </div>
              <div className={styles.successRow}>
                <dt>時間</dt>
                <dd>
                  {dateLabel}
                  <br />
                  {timeLabel}
                </dd>
              </div>
              <div className={styles.successRow}>
                <dt>美容師</dt>
                <dd>{staffName}</dd>
              </div>
              <div className={styles.successRow}>
                <dt>訂金</dt>
                <dd>NT$ {depositAmount.toLocaleString("zh-TW")}</dd>
              </div>
              <div className={styles.successRow}>
                <dt>匯款期限</dt>
                <dd>{depositStatus === "pending" ? deadlineText : "—"}</dd>
              </div>
            </dl>

            {depositStatus === "pending" && (
              <a
                href={`/pay/${appointment.id}`}
                className={styles.primaryAction}
                style={{ width: "100%", marginBottom: "12px" }}
              >
                前往線上付款（信用卡）
              </a>
            )}

            {hasBankInfo && depositStatus !== "confirmed" && (
              <div className={styles.depositBankCard}>
                <h2 className={styles.depositBankTitle}>匯款資訊</h2>
                <dl className={styles.depositBankList}>
                  <div className={styles.depositBankRow}>
                    <dt>銀行</dt>
                    <dd>
                      {shopRow.bankName || "—"}
                      {shopRow.bankCode ? `（${shopRow.bankCode}）` : ""}
                    </dd>
                  </div>
                  <div className={styles.depositBankRow}>
                    <dt>匯款帳號</dt>
                    <dd className={styles.depositAccountValue}>
                      <span>{shopRow.bankAccount || "—"}</span>
                      {shopRow.bankAccount && (
                        <CopyAccountButton account={shopRow.bankAccount} />
                      )}
                    </dd>
                  </div>
                  <div className={styles.depositBankRow}>
                    <dt>戶名</dt>
                    <dd>{shopRow.bankAccountName || "—"}</dd>
                  </div>
                </dl>
              </div>
            )}

            {depositStatus === "pending" && (
              <DepositPayPanel
                appointmentId={appointment.id}
                initialStatus="pending"
                initialLast5={transferLast5}
                duePassed={duePassed}
              />
            )}
            {depositStatus === "submitted" && (
              <DepositPayPanel
                appointmentId={appointment.id}
                initialStatus="submitted"
                initialLast5={transferLast5}
                duePassed={false}
              />
            )}

            <p className={styles.depositFooterNote}>
              訂金到店全額折抵，48 小時前取消全額退還。
            </p>

            <div className={styles.successActions}>
              <a
                href={`/api/bookings/${appointment.id}/ics`}
                className={styles.primaryAction}
              >
                加入行事曆（.ics）
              </a>
              <a href="/my-bookings" className={styles.secondaryAction}>
                我的預約
              </a>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>

        <section className={styles.successCard}>
          <p className={styles.successBadge}>預約成功</p>
          <h1 className={`${styles.successTitle} ${styles.serif}`}>
            {shopRow.name}
          </h1>
          <p className={styles.successSub}>
            我們已收到您的預約，請準時蒞臨。
          </p>

          <dl className={styles.successList}>
            <div className={styles.successRow}>
              <dt>服務</dt>
              <dd>{appointment.service_name}</dd>
            </div>
            <div className={styles.successRow}>
              <dt>美容師</dt>
              <dd>{staffName}</dd>
            </div>
            <div className={styles.successRow}>
              <dt>日期時間</dt>
              <dd>
                {dateLabel}
                <br />
                {timeLabel}
              </dd>
            </div>
            <div className={styles.successRow}>
              <dt>地址</dt>
              <dd>{shopRow.address || "—"}</dd>
            </div>
            {appointment.price_snapshot !== null && (
              <div className={styles.successRow}>
                <dt>金額</dt>
                <dd>
                  NT${" "}
                  {Number(appointment.price_snapshot).toLocaleString("zh-TW")}
                </dd>
              </div>
            )}
          </dl>

          <div className={styles.successActions}>
            <a
              href={`/api/bookings/${appointment.id}/ics`}
              className={styles.primaryAction}
            >
              加入行事曆（.ics）
            </a>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" className={styles.secondaryAction}>
              返回首頁
            </a>
          </div>
        </section>
      </div>
    </main>
  );
}
