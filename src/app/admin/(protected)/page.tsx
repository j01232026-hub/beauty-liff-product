import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { loadAdminNavBadgeCounts } from "@/lib/admin-overview";
import type { AdminFeatureKey } from "@/lib/admin-permissions";
import {
  WEEKDAY_LABELS,
  addMonths,
  isoToTaipeiParts,
  monthStartDate,
  parseDateString,
  taipeiDayRange,
  taipeiLocalToIso,
  todayInTaipei,
  withDefaultWorkingHours,
} from "@/lib/calendar";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import AdminNav from "./admin-nav";
import styles from "./admin-overview.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type AppointmentRow = {
  id: string;
  staff_id: string | null;
  customer_name: string;
  service_name: string;
  starts_at: string;
  ends_at: string;
  status: string;
};

type StaffRow = {
  id: string;
  display_name: string;
  is_service_provider: boolean;
  is_active: boolean;
};

type WorkingHourRow = {
  staff_id: string;
  weekday: number;
  start_time: string;
  end_time: string;
  is_working: boolean;
};

type CheckoutRow = {
  total: number | string | null;
};

const COUNTED_STATUSES = ["confirmed", "completed"];

function formatMoney(value: number): string {
  return `NT$ ${value.toLocaleString("zh-TW")}`;
}

export default async function AdminPage() {
  await connection();
  const access = await requireAdmin();

  const supabase = getSupabaseAdmin();
  const shop = await getAdminShopSettings();

  if (!supabase || !shop) {
    return (
      <div className={styles.overview}>
        <h1 className={styles.srOnly}>管理後台總覽</h1>
        <section className={styles.notice} role="alert">
          目前無法載入總覽資料，請確認 Supabase 環境變數與店家資料是否已設定完成。
        </section>
      </div>
    );
  }

  const today = todayInTaipei();
  const parsedToday = parseDateString(today);
  const weekday = parsedToday?.weekday ?? new Date().getDay();
  const todayLabel = parsedToday
    ? `今天 ${parsedToday.month}/${parsedToday.day}（${WEEKDAY_LABELS[parsedToday.weekday]}）`
    : `今天 ${today}`;
  const { startIso: todayStartIso, endIso: todayEndIso } = taipeiDayRange(today);
  const monthStart = monthStartDate(today);
  const nextMonthStart = addMonths(monthStart, 1);
  const monthStartIso = taipeiLocalToIso(monthStart, "00:00");
  const nextMonthStartIso = taipeiLocalToIso(nextMonthStart, "00:00");
  const nowMs = new Date().getTime();

  const [
    badgeCounts,
    todayAppointmentsResult,
    monthAppointmentsResult,
    monthCheckoutsResult,
    staffResult,
    hoursResult,
  ] = await Promise.all([
    loadAdminNavBadgeCounts(shop.id),
    supabase
      .from("appointments")
      .select(
        "id, staff_id, customer_name, service_name, starts_at, ends_at, status",
      )
      .eq("shop_id", shop.id)
      .gte("starts_at", todayStartIso)
      .lt("starts_at", todayEndIso)
      .order("starts_at", { ascending: true }),
    supabase
      .from("appointments")
      .select("id", { count: "exact", head: true })
      .eq("shop_id", shop.id)
      .in("status", COUNTED_STATUSES)
      .gte("starts_at", monthStartIso)
      .lt("starts_at", nextMonthStartIso),
    supabase
      .from("checkouts")
      .select("total")
      .eq("shop_id", shop.id)
      .eq("status", "completed")
      .gte("created_at", monthStartIso)
      .lt("created_at", nextMonthStartIso),
    supabase
      .from("staff_members")
      .select("id, display_name, is_service_provider, is_active")
      .eq("shop_id", shop.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("staff_working_hours")
      .select("staff_id, weekday, start_time, end_time, is_working")
      .eq("shop_id", shop.id),
  ]);

  if (
    todayAppointmentsResult.error ||
    monthAppointmentsResult.error ||
    monthCheckoutsResult.error ||
    staffResult.error ||
    hoursResult.error
  ) {
    return (
      <div className={styles.overview}>
        <h1 className={styles.srOnly}>管理後台總覽</h1>
        <section className={styles.notice} role="alert">
          讀取後台總覽資料時發生錯誤，請稍後再試。
        </section>
      </div>
    );
  }

  const todayAppointments = ((todayAppointmentsResult.data ?? []) as AppointmentRow[]).filter(
    (appointment) => COUNTED_STATUSES.includes(appointment.status),
  );
  const todayCount = todayAppointments.length;
  const nextAppointment =
    todayAppointments.find(
      (appointment) =>
        appointment.status === "confirmed" &&
        new Date(appointment.starts_at).getTime() >= nowMs,
    ) ?? null;
  const nextLabel = nextAppointment
    ? `下一筆 ${isoToTaipeiParts(nextAppointment.starts_at).time} ${nextAppointment.service_name}・${nextAppointment.customer_name}`
    : null;

  const monthAppointmentCount = monthAppointmentsResult.count ?? 0;
  const monthRevenue = ((monthCheckoutsResult.data ?? []) as CheckoutRow[]).reduce(
    (sum, row) => sum + (Number(row.total) || 0),
    0,
  );
  const returnReminderCount = badgeCounts.returnReminder;
  const hasFullAccess =
    access.mode === "platform" ||
    access.role === "owner" ||
    access.features === null;
  const canSeeFeature = (feature: AdminFeatureKey) =>
    hasFullAccess || (access.features ?? []).includes(feature);
  const canSeeCalendar = canSeeFeature("calendar");
  const canSeeCheckout = canSeeFeature("checkout");
  const canSeeCustomers = canSeeFeature("customers");
  const canSeeWaitlist = canSeeFeature("waitlist");

  const serviceProviders = ((staffResult.data ?? []) as StaffRow[]).filter(
    (member) => member.is_active && member.is_service_provider,
  );
  const rawWorkingHours = (hoursResult.data ?? []) as WorkingHourRow[];
  const { hours: workingHours, filledStaffIds } = withDefaultWorkingHours(
    rawWorkingHours.map((row) => ({
      staffId: row.staff_id,
      weekday: Number(row.weekday),
      start: String(row.start_time).slice(0, 5),
      end: String(row.end_time).slice(0, 5),
      isWorking: row.is_working,
    })),
    serviceProviders.map((member) => member.id),
    shop.openTime,
    shop.closeTime,
  );
  if (filledStaffIds.length > 0) {
    console.info(
      "[admin-overview-hours-fallback]",
      JSON.stringify({
        shopId: shop.id,
        todayWeekday: weekday,
        filledStaffIds,
      }),
    );
  }
  const todayCountByStaff = new Map<string, number>();
  for (const appointment of todayAppointments) {
    if (!appointment.staff_id) continue;
    todayCountByStaff.set(
      appointment.staff_id,
      (todayCountByStaff.get(appointment.staff_id) ?? 0) + 1,
    );
  }
  const staffCards = serviceProviders.map((member) => {
    const hour = workingHours.find(
      (row) => row.staffId === member.id && row.weekday === weekday,
    );
    const hasShift = Boolean(hour?.isWorking);
    const shiftLabel = hasShift
      ? `${hour?.start ?? ""}–${hour?.end ?? ""}`
      : "今日休假";
    return {
      id: member.id,
      name: member.display_name,
      initial: Array.from(member.display_name.trim())[0] ?? "員",
      todayCount: todayCountByStaff.get(member.id) ?? 0,
      shiftLabel,
      isWorking: hasShift,
    };
  });

  return (
    <div className={styles.overview}>
      <h1 className={styles.srOnly}>管理後台總覽</h1>

      {canSeeCalendar && (
        <section className={styles.heroCard} aria-label="今日預約總覽">
          <p className={styles.heroDate}>{todayLabel}</p>
          {todayCount === 0 ? (
            <p className={`${styles.heroEmpty} ${styles.serif}`}>
              今天還沒有預約
            </p>
          ) : (
            <>
              <p className={`${styles.heroCount} ${styles.serif}`}>
                {todayCount} 筆預約
              </p>
              <p className={styles.heroNext}>
                {nextLabel ?? "今日預約已結束"}
              </p>
            </>
          )}
          <div className={styles.heroBottom}>
            {canSeeWaitlist ? (
              <p className={styles.heroMeta}>
                待核對訂金 {badgeCounts.depositPending} 筆・候補{" "}
                {badgeCounts.waitlistWaiting} 人
              </p>
            ) : (
              <span />
            )}
            <a href="/admin/calendar" className={styles.heroButton}>
              看行事曆
            </a>
          </div>
        </section>
      )}

      <AdminNav
        mobileOnly
        depositPendingCount={badgeCounts.depositPending}
        waitlistWaitingCount={badgeCounts.waitlistWaiting}
        returnReminderCount={badgeCounts.returnReminder}
        pendingNotificationCount={badgeCounts.pendingNotifications}
        allowedFeatures={
          access.mode === "platform" || access.role === "owner"
            ? null
            : access.features
        }
      />

      {(canSeeCalendar || canSeeCheckout || canSeeCustomers) && (
        <section className={styles.statsGrid} aria-label="本月與回客統計">
          {canSeeCalendar && (
            <a href="/admin/calendar?view=month" className={styles.statCard}>
              <span className={styles.statLabel}>本月預約</span>
              <span className={styles.statValue}>{monthAppointmentCount}</span>
            </a>
          )}
          {canSeeCheckout && (
            <a href="/admin/reports/daily" className={styles.statCard}>
              <span className={styles.statLabel}>本月營收</span>
              <span className={styles.statValue}>{formatMoney(monthRevenue)}</span>
            </a>
          )}
          {canSeeCustomers && (
            <a href="/admin/return-list" className={styles.statCard}>
              <span className={styles.statLabel}>回客提醒</span>
              <span className={styles.statValue}>{returnReminderCount} 人</span>
            </a>
          )}
        </section>
      )}

      {canSeeCalendar && (
      <section className={styles.staffCard} aria-label="接客人員">
        <h2 className={`${styles.sectionTitle} ${styles.serif}`}>接客人員</h2>
        {staffCards.length === 0 ? (
          <p className={styles.empty}>目前尚無接客人員。</p>
        ) : (
          <ul className={styles.staffList}>
            {staffCards.map((member) => (
              <li key={member.id} className={styles.staffItem}>
                <div className={styles.staffMain}>
                  <span className={styles.staffAvatar} aria-hidden="true">
                    {member.initial}
                  </span>
                  <div className={styles.staffInfo}>
                    <span className={styles.staffName}>{member.name}</span>
                    <span className={styles.staffMeta}>
                      今天 {member.todayCount} 筆・{member.shiftLabel}
                    </span>
                  </div>
                </div>
                <span
                  className={`${styles.staffBadge} ${
                    member.isWorking
                      ? styles.staffBadgeOn
                      : styles.staffBadgeOff
                  }`}
                >
                  {member.isWorking ? "接客中" : "休假"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}
    </div>
  );
}
