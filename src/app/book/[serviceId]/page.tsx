import { connection } from "next/server";
import {
  addDays,
  taipeiLocalToIso,
  todayInTaipei,
  withDefaultWorkingHours,
} from "@/lib/calendar";
import { formatServicePrice } from "@/lib/price-format";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import BookingFlow, {
  type BookingBusyItem,
  type BookingStaffOption,
  type BookingWorkingHour,
} from "./booking-flow";
import styles from "./booking.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type BookPageProps = {
  params: Promise<{ serviceId: string }>;
  searchParams?: Promise<{ note?: string | string[] }>;
};

function NoticePage({ message }: { message: string }) {
  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* 原生連結：確保返回時取得最新資料 */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>
        <section className={styles.noticeCard} role="alert">
          {message}
        </section>
      </div>
    </main>
  );
}

export default async function BookPage({ params, searchParams }: BookPageProps) {
  await connection();

  const { serviceId } = await params;
  const query = searchParams ? await searchParams : {};
  const noteParam = query.note;
  const rawNote = Array.isArray(noteParam) ? noteParam[0] : noteParam;
  const initialNote =
    typeof rawNote === "string" ? rawNote.trim().slice(0, 500) : "";
  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();

  if (!supabase || !shop) {
    return <NoticePage message="目前無法載入預約資料，請稍後再試。" />;
  }

  // 第一波：只抓此服務、分類祖先、服務指派與可接客美容師
  const [serviceResult, categoriesResult, linksResult, membersResult] =
    await Promise.all([
      supabase
        .from("services")
        .select(
          "id, category_id, name, price_type, price, price_male, price_max, trial_price, duration_minutes, is_bookable",
        )
        .eq("id", serviceId)
        .eq("shop_id", shop.id)
        .eq("is_active", true)
        .eq("is_displayed", true)
        .maybeSingle(),
      supabase
        .from("service_categories")
        .select("id, parent_id")
        .eq("shop_id", shop.id)
        .eq("is_active", true),
      supabase
        .from("staff_services")
        .select("staff_id, duration_minutes")
        .eq("shop_id", shop.id)
        .eq("service_id", serviceId),
      supabase
        .from("staff_members")
        .select("id, display_name, created_at")
        .eq("shop_id", shop.id)
        .eq("is_active", true)
        .eq("is_service_provider", true)
        .order("created_at", { ascending: true }),
    ]);

  if (
    serviceResult.error ||
    categoriesResult.error ||
    linksResult.error ||
    membersResult.error
  ) {
    return <NoticePage message="目前無法載入預約資料，請稍後再試。" />;
  }

  const service = serviceResult.data as {
    id: string;
    category_id: string;
    name: string;
    price_type: string;
    price: number | null;
    price_male: number | null;
    price_max: number | null;
    trial_price: number | null;
    duration_minutes: number;
    is_bookable: boolean;
  } | null;

  if (!service) {
    console.warn(
      "[book] rejected",
      JSON.stringify({
        shopId: shop.id,
        serviceId,
        reason: "not_found_or_other_shop",
      }),
    );
    return <NoticePage message="此服務目前未開放或不存在。" />;
  }

  // 分類本身與所有祖先都必須啟用
  const categoryParentById = new Map<string, string | null>(
    ((categoriesResult.data ?? []) as {
      id: string;
      parent_id: string | null;
    }[]).map((row) => [row.id, row.parent_id]),
  );
  if (!categoryParentById.has(service.category_id)) {
    return <NoticePage message="此服務目前未開放或不存在。" />;
  }
  const seenCategories = new Set<string>([service.category_id]);
  let parentId = categoryParentById.get(service.category_id) ?? null;
  while (parentId) {
    if (seenCategories.has(parentId) || !categoryParentById.has(parentId)) {
      return <NoticePage message="此服務目前未開放或不存在。" />;
    }
    seenCategories.add(parentId);
    parentId = categoryParentById.get(parentId) ?? null;
  }

  if (!service.is_bookable) {
    return (
      <NoticePage message="此服務目前不開放線上預約，歡迎先透過 LINE 諮詢店家。" />
    );
  }

  const linkByStaff = new Map(
    ((linksResult.data ?? []) as {
      staff_id: string;
      duration_minutes: number | null;
    }[]).map((row) => [row.staff_id, row.duration_minutes]),
  );
  const staffOptions: BookingStaffOption[] = (
    (membersResult.data ?? []) as {
      id: string;
      display_name: string;
    }[]
  )
    .filter((member) => linkByStaff.has(member.id))
    .map((member) => ({
      id: member.id,
      name: member.display_name,
      durationMinutes:
        linkByStaff.get(member.id) ?? service.duration_minutes,
    }))
    .filter(
      (member) =>
        member.durationMinutes > 0 && member.durationMinutes % 30 === 0,
    );

  if (staffOptions.length === 0) {
    return (
      <NoticePage message="此服務目前尚無可預約的美容師，歡迎先透過 LINE 諮詢店家。" />
    );
  }

  // 第二波：班表與未來 30 天占用
  const staffIds = staffOptions.map((member) => member.id);
  const today = todayInTaipei();
  const rangeStartIso = taipeiLocalToIso(today, "00:00");
  const rangeEndIso = taipeiLocalToIso(addDays(today, 30), "00:00");

  const [hoursResult, appointmentsResult, blocksResult] = await Promise.all([
    supabase
      .from("staff_working_hours")
      .select("staff_id, weekday, start_time, end_time, is_working")
      .eq("shop_id", shop.id)
      .in("staff_id", staffIds),
    supabase
      .from("appointments")
      .select("staff_id, starts_at, ends_at")
      .eq("shop_id", shop.id)
      .neq("status", "cancelled")
      .in("staff_id", staffIds)
      .lt("starts_at", rangeEndIso)
      .gt("ends_at", rangeStartIso),
    supabase
      .from("schedule_blocks")
      .select("staff_id, starts_at, ends_at")
      .eq("shop_id", shop.id)
      .lt("starts_at", rangeEndIso)
      .gt("ends_at", rangeStartIso),
  ]);

  if (hoursResult.error || appointmentsResult.error || blocksResult.error) {
    return <NoticePage message="目前無法載入預約時段，請稍後再試。" />;
  }

  const rawHours: BookingWorkingHour[] = ((hoursResult.data ?? []) as {
    staff_id: string;
    weekday: number;
    start_time: string;
    end_time: string;
    is_working: boolean;
  }[]).map((row) => ({
    staffId: row.staff_id,
    weekday: Number(row.weekday),
    start: String(row.start_time).slice(0, 5),
    end: String(row.end_time).slice(0, 5),
    isWorking: row.is_working,
  }));
  const { hours, filledStaffIds } = withDefaultWorkingHours(
    rawHours,
    staffIds,
    shop.openTime,
    shop.closeTime,
  );
  if (filledStaffIds.length > 0) {
    console.info(
      "[book-hours-fallback]",
      JSON.stringify({
        shopId: shop.id,
        serviceId,
        filledStaffIds,
        shopOpen: shop.openTime,
        shopClose: shop.closeTime,
      }),
    );
  }

  const busy: BookingBusyItem[] = [
    ...((appointmentsResult.data ?? []) as {
      staff_id: string;
      starts_at: string;
      ends_at: string;
    }[]).map((row) => ({
      staffId: row.staff_id,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
    })),
    ...((blocksResult.data ?? []) as {
      staff_id: string | null;
      starts_at: string;
      ends_at: string;
    }[]).map((row) => ({
      staffId: row.staff_id,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
    })),
  ];

  // 候補認領中（offered）的時段視為占用，其他客人不能約走
  try {
    const [waitlistResult, durationsResult] = await Promise.all([
      supabase
        .from("waitlist_entries")
        .select(
          "offered_start, offered_ends_at, offered_staff_id, service_id",
        )
        .eq("shop_id", shop.id)
        .eq("status", "offered")
        .not("offered_start", "is", null)
        .in("offered_staff_id", staffIds)
        .lt("offered_start", rangeEndIso)
        .limit(100),
      supabase
        .from("services")
        .select("id, duration_minutes")
        .eq("shop_id", shop.id),
    ]);
    const durationById = new Map<string, number>();
    for (const row of (durationsResult.data ?? []) as {
      id: string;
      duration_minutes: number | null;
    }[]) {
      durationById.set(row.id, Number(row.duration_minutes ?? 60));
    }
    if (!waitlistResult.error) {
      for (const row of (waitlistResult.data ?? []) as {
        offered_start: string | null;
        offered_ends_at: string | null;
        offered_staff_id: string | null;
        service_id: string;
      }[]) {
        if (!row.offered_start || !row.offered_staff_id) continue;
        const startMs = new Date(row.offered_start).getTime();
        const endsAt =
          row.offered_ends_at ??
          new Date(
            startMs + (durationById.get(row.service_id) ?? 60) * 60_000,
          ).toISOString();
        busy.push({
          staffId: row.offered_staff_id,
          startsAt: row.offered_start,
          endsAt,
        });
      }
    }
  } catch {
    // 舊資料庫尚無 waitlist_entries 時不影響既有預約
  }

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* 原生連結：確保返回時取得最新資料 */}
        <a href={`/services/item/${service.id}`} className={styles.backLink}>
          ‹ 返回服務詳情
        </a>

        <BookingFlow
          shop={{
            id: shop.id,
            name: shop.name,
            address: shop.address,
            phone: shop.phone,
            openTime: shop.openTime || "10:00",
            closeTime: shop.closeTime || "19:00",
            closedWeekdays: shop.closedWeekdays,
            peakMode: shop.peakMode,
            peakStartDate: shop.peakStartDate,
            peakEndDate: shop.peakEndDate,
            peakDepositAmount: shop.peakDepositAmount,
            peakDepositDueHours: shop.peakDepositDueHours,
          }}
          service={{
            id: service.id,
            name: service.name,
            priceLabel: formatServicePrice(service),
            priceSnapshot: service.price ?? service.trial_price ?? null,
            durationMinutes: service.duration_minutes,
          }}
          staff={staffOptions}
          hours={hours}
          busy={busy}
          today={todayInTaipei()}
          initialNote={initialNote}
        />
      </div>
    </main>
  );
}
