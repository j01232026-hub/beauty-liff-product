import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  addDays,
  addMonths,
  getWeekDays,
  monthStartDate,
  parseDateString,
  startOfWeekMonday,
  taipeiLocalToIso,
  todayInTaipei,
  type AppointmentItem,
  type AssignedServicesMap,
  type BlockItem,
  type ServiceOption,
  type StaffOption,
  type WorkingHourRow,
} from "@/lib/calendar";
import { formatServicePrice } from "@/lib/price-format";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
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

  const shop = await getCurrentShopSettings();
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

  const hours: WorkingHourRow[] = (hoursResult.data ?? []).map((row) => ({
    staffId: row.staff_id,
    weekday: row.weekday,
    start: String(row.start_time).slice(0, 5),
    end: String(row.end_time).slice(0, 5),
    isWorking: row.is_working,
  }));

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

  const blocks: BlockItem[] = (blocksResult.data ?? []).map((row) => ({
    id: row.id,
    staffId: row.staff_id,
    title: row.title,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
  }));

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
    />
  );
}


