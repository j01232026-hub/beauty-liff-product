import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  WEEKDAY_LABELS,
  addDays,
  addMonths,
  formatMinutes,
  getWeekDays,
  isoToTaipeiParts,
  monthStartDate,
  nextSlotBoundary,
  parseDateString,
  resolveShopWorkingRange,
  startOfWeekMonday,
  taipeiLocalToIso,
  taipeiNowParts,
  todayInTaipei,
  withDefaultWorkingHours,
  type AppointmentItem,
  type AssignedServicesMap,
  type BlockItem,
  type ServiceOption,
  type StaffOption,
  type WorkingHourRow,
} from "@/lib/calendar";
import { formatServicePrice } from "@/lib/price-format";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import CalendarView from "./calendar-view";
import styles from "./calendar.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type AdminCalendarPageProps = {
  searchParams: Promise<{ view?: string; date?: string }>;
};

export default async function AdminCalendarPage({
  searchParams,
}: AdminCalendarPageProps) {
  await connection();
  await requireAdmin();

  const params = await searchParams;
  const today = todayInTaipei();
  const view = params.view === "month" ? "month" : "day";
  const parsedDate =
    typeof params.date === "string" ? parseDateString(params.date) : null;
  const selectedDate = parsedDate?.date ?? today;

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return (
      <div className={styles.page}>
        <h1 className={styles.pageTitle}>行事曆</h1>
        <p className={styles.notice}>
          尚未設定 Supabase 環境變數，無法載入行事曆。
        </p>
      </div>
    );
  }

  const shop = await getAdminShopSettings();
  if (!shop) {
    return (
      <div className={styles.page}>
        <h1 className={styles.pageTitle}>行事曆</h1>
        <p className={styles.notice}>
          找不到店家資料，請確認資料庫已有啟用中的店家。
        </p>
      </div>
    );
  }

  const rangeStartDate =
    view === "month"
      ? monthStartDate(selectedDate)
      : startOfWeekMonday(selectedDate);
  const rangeEndDate =
    view === "month" ? addMonths(rangeStartDate, 1) : addDays(rangeStartDate, 7);
  const rangeStartIso = taipeiLocalToIso(rangeStartDate, "00:00");
  const rangeEndIso = taipeiLocalToIso(rangeEndDate, "00:00");

  const [
    staffResult,
    hoursResult,
    servicesResult,
    staffServicesResult,
    appointmentsResult,
    blocksResult,
  ] = await Promise.all([
    supabase
      .from("staff_members")
      .select("id, display_name")
      .eq("shop_id", shop.id)
      .eq("is_active", true)
      .eq("is_service_provider", true)
      .order("created_at", { ascending: true }),
    supabase
      .from("staff_working_hours")
      .select("staff_id, weekday, start_time, end_time, is_working")
      .eq("shop_id", shop.id),
    supabase
      .from("services")
      .select("id, name, price_type, price, price_male, price_max, trial_price, duration_minutes")
      .eq("shop_id", shop.id)
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("staff_services")
      .select("staff_id, service_id, duration_minutes")
      .eq("shop_id", shop.id),
    supabase
      .from("appointments")
      .select(
        "id, staff_id, customer_id, customer_name, customer_phone, service_name, price_snapshot, duration_minutes, starts_at, ends_at, status, source, note, deposit_status, deposit_amount",
      )
      .eq("shop_id", shop.id)
      .neq("status", "cancelled")
      .lt("starts_at", rangeEndIso)
      .gt("ends_at", rangeStartIso)
      .order("starts_at", { ascending: true }),
    supabase
      .from("schedule_blocks")
      .select("id, staff_id, title, starts_at, ends_at")
      .eq("shop_id", shop.id)
      .lt("starts_at", rangeEndIso)
      .gt("ends_at", rangeStartIso)
      .order("starts_at", { ascending: true }),
  ]);

  if (
    staffResult.error ||
    hoursResult.error ||
    servicesResult.error ||
    staffServicesResult.error ||
    appointmentsResult.error ||
    blocksResult.error
  ) {
    return (
      <div className={styles.page}>
        <h1 className={styles.pageTitle}>行事曆</h1>
        <p className={styles.notice}>
          無法載入行事曆資料，請確認已執行行事曆相關 migration。
        </p>
      </div>
    );
  }

  const staff: StaffOption[] = (staffResult.data ?? []).map((row) => ({
    id: row.id,
    name: row.display_name,
  }));

  const rawHours: WorkingHourRow[] = (hoursResult.data ?? []).map((row) => ({
    staffId: row.staff_id,
    weekday: Number(row.weekday),
    start: String(row.start_time).slice(0, 5),
    end: String(row.end_time).slice(0, 5),
    isWorking: row.is_working,
  }));
  const { hours, filledStaffIds } = withDefaultWorkingHours(
    rawHours,
    staff.map((member) => member.id),
    shop.openTime,
    shop.closeTime,
  );
  const selectedDay = parseDateString(selectedDate);
  const closedByWeekday = selectedDay
    ? shop.closedWeekdays.includes(selectedDay.weekday)
    : false;
  const workingStaffCount = selectedDay
    ? staff.filter((member) =>
        hours.some(
          (row) =>
            row.staffId === member.id &&
            row.weekday === selectedDay.weekday &&
            row.isWorking,
        ),
      ).length
    : 0;
  const defaultShift = resolveShopWorkingRange(shop.openTime, shop.closeTime);
  const nowParts = taipeiNowParts();
  const nextAddableSlot =
    selectedDate < nowParts.date
      ? "past_date"
      : selectedDate === nowParts.date
        ? formatMinutes(nextSlotBoundary(nowParts.minutes))
        : "future";
  console.info(
    "[admin-calendar-weekday]",
    JSON.stringify({
      shopId: shop.id,
      today,
      nowTaipei: nowParts.time,
      selectedDate,
      nextAddableSlot,
      selectedWeekday: selectedDay?.weekday ?? null,
      selectedWeekdayLabel: selectedDay
        ? WEEKDAY_LABELS[selectedDay.weekday]
        : null,
      closedWeekdays: shop.closedWeekdays,
      closedByWeekday,
      closedByAllStaffOff: staff.length > 0 && workingStaffCount === 0,
      staffCount: staff.length,
      workingStaffCount,
      filledDefaultStaffIds: filledStaffIds,
      defaultShift: `${defaultShift.start}–${defaultShift.end}`,
      hoursSource: filledStaffIds.length > 0 ? "shop_default" : "staff_schedule",
    }),
  );

  const serviceRows = servicesResult.data ?? [];
  const serviceOrder = new Map(
    serviceRows.map((row, index) => [row.id as string, index]),
  );
  const serviceMap = new Map(
    serviceRows.map((row) => [row.id as string, row]),
  );

  const assignedServices: AssignedServicesMap = {};
  for (const member of staff) {
    assignedServices[member.id] = [];
  }
  const seenAssignments = new Set<string>();
  for (const link of staffServicesResult.data ?? []) {
    const service = serviceMap.get(link.service_id);
    const list = assignedServices[link.staff_id];
    if (!service || !list) continue;
    const key = `${link.staff_id}:${link.service_id}`;
    if (seenAssignments.has(key)) continue;
    seenAssignments.add(key);
    const durationMinutes =
      link.duration_minutes ?? service.duration_minutes;
    if (
      !durationMinutes ||
      durationMinutes <= 0 ||
      durationMinutes % 30 !== 0
    ) {
      continue;
    }
    const option: ServiceOption = {
      id: service.id,
      name: service.name,
      durationMinutes,
      priceLabel: formatServicePrice(service),
      priceSnapshot: service.price ?? service.trial_price ?? null,
    };
    list.push(option);
  }
  for (const list of Object.values(assignedServices)) {
    list.sort(
      (a, b) =>
        (serviceOrder.get(a.id) ?? 0) - (serviceOrder.get(b.id) ?? 0),
    );
  }

  const appointmentRows = appointmentsResult.data ?? [];
  const appointmentCustomerIds = Array.from(
    new Set(
      appointmentRows
        .map((row) => row.customer_id as string | null)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const customersWithEmail = new Set<string>();
  if (appointmentCustomerIds.length > 0) {
    const { data: customerRows } = await supabase
      .from("customers")
      .select("id, email")
      .eq("shop_id", shop.id)
      .in("id", appointmentCustomerIds);
    for (const customer of customerRows ?? []) {
      const email = String((customer as { email?: string | null }).email ?? "").trim();
      if (email) customersWithEmail.add((customer as { id: string }).id);
    }
  }

  const appointments: AppointmentItem[] = appointmentRows.map(
    (row) => ({
      id: row.id,
      staffId: row.staff_id,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      hasEmail: Boolean(
        row.customer_id && customersWithEmail.has(row.customer_id as string),
      ),
      serviceName: row.service_name,
      priceSnapshot: row.price_snapshot,
      durationMinutes: row.duration_minutes,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      status: row.status,
      source: row.source,
      note: row.note,
      depositStatus: row.deposit_status ?? "none",
      depositAmount: Number(row.deposit_amount ?? 0),
    }),
  );

  // 候補認領中（offered）也顯示在行事曆，標示「候補認領中」
  try {
    const { data: offeredRows } = await supabase
      .from("waitlist_entries")
      .select(
        "id, customer_id, service_id, offered_staff_id, offered_start, offered_ends_at, claim_deadline, date",
      )
      .eq("shop_id", shop.id)
      .eq("status", "offered")
      .not("offered_start", "is", null);
    if (offeredRows && offeredRows.length > 0) {
      const rows = offeredRows as {
        id: string;
        customer_id: string;
        service_id: string;
        offered_staff_id: string | null;
        offered_start: string;
        offered_ends_at: string | null;
        claim_deadline: string | null;
        date: string;
      }[];
      const customerIds = Array.from(
        new Set(rows.map((row) => row.customer_id)),
      );
      const serviceIds = Array.from(new Set(rows.map((row) => row.service_id)));
      const [customerResult, serviceResult] = await Promise.all([
        supabase
          .from("customers")
          .select("id, name")
          .eq("shop_id", shop.id)
          .in("id", customerIds),
        supabase
          .from("services")
          .select("id, name, duration_minutes")
          .eq("shop_id", shop.id)
          .in("id", serviceIds),
      ]);
      const customerNameMap = new Map(
        ((customerResult.data ?? []) as { id: string; name: string }[]).map(
          (row) => [row.id, row.name],
        ),
      );
      const serviceMapForWaitlist = new Map(
        ((serviceResult.data ?? []) as {
          id: string;
          name: string;
          duration_minutes: number | null;
        }[]).map((row) => [row.id, row]),
      );
      for (const row of rows) {
        if (!row.offered_staff_id) continue;
        const service = serviceMapForWaitlist.get(row.service_id);
        const duration = Number(service?.duration_minutes ?? 60);
        const endsAt =
          row.offered_ends_at ??
          new Date(new Date(row.offered_start).getTime() + duration * 60_000).toISOString();
        appointments.push({
          id: `waitlist:${row.id}`,
          staffId: row.offered_staff_id,
          customerName:
            customerNameMap.get(row.customer_id) ?? "候補客人",
          customerPhone: null,
          hasEmail: true,
          serviceName: service?.name ?? "候補服務",
          priceSnapshot: null,
          durationMinutes: duration,
          startsAt: row.offered_start,
          endsAt,
          status: "confirmed",
          source: "customer",
          note: "候補認領中",
          depositStatus: "none",
          depositAmount: 0,
          waitlistOffer: true,
        });
      }
    }
  } catch {
    // 舊資料庫尚未有 waitlist_entries 時忽略
  }

  const blocks: BlockItem[] = (blocksResult.data ?? []).map((row) => {
    const startParts = isoToTaipeiParts(row.starts_at);
    const endParts = isoToTaipeiParts(row.ends_at);
    const allDay =
      startParts.time === "00:00" &&
      endParts.time === "00:00" &&
      endParts.date === addDays(startParts.date, 1);
    return {
      id: row.id,
      staffId: row.staff_id,
      title: row.title,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      allDay,
    };
  });

  return (
    <CalendarView
      view={view}
      today={today}
      selectedDate={selectedDate}
      weekDays={getWeekDays(selectedDate)}
      monthDate={monthStartDate(selectedDate)}
      closedWeekdays={shop.closedWeekdays}
      staff={staff}
      hours={hours}
      assignedServices={assignedServices}
      appointments={appointments}
      blocks={blocks}
      nowMs={nowParts.nowMs}
    />
  );
}


