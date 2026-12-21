import { connection } from "next/server";
import {
  isoToTaipeiParts,
  parseDateString,
  WEEKDAY_LABELS,
} from "@/lib/calendar";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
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

  const { data: appointment } = await supabase
    .from("appointments")
    .select(
      "id, shop_id, staff_id, service_name, starts_at, ends_at, status, price_snapshot",
    )
    .eq("id", appointmentId)
    .eq("status", "confirmed")
    .maybeSingle();

  if (!appointment) return <NotFound />;

  const [shop, staffResult] = await Promise.all([
    getCurrentShopSettings(),
    appointment.staff_id
      ? supabase
          .from("staff_members")
          .select("display_name")
          .eq("id", appointment.staff_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  const shopRow = shop && shop.id === appointment.shop_id ? shop : null;
  if (!shopRow) return <NotFound />;

  const staffName =
    (staffResult.data as { display_name: string } | null)?.display_name ?? "—";

  const start = isoToTaipeiParts(String(appointment.starts_at));
  const end = isoToTaipeiParts(String(appointment.ends_at));
  const startDate = parseDateString(start.date);
  const dateLabel = startDate
    ? `${startDate.year}年${startDate.month}月${startDate.day}日（${WEEKDAY_LABELS[startDate.weekday]}）`
    : start.date;
  const timeLabel = `${start.time}–${end.time}`;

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
