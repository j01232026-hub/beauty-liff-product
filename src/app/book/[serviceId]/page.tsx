import { connection } from "next/server";
import {
  addDays,
  taipeiLocalToIso,
  todayInTaipei,
} from "@/lib/calendar";
import {
  buildPublicTree,
  loadPublicCatalog,
} from "@/lib/customer-catalog";
import { formatServicePrice } from "@/lib/price-format";
import { loadShopSettings } from "@/lib/shop-settings";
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

export default async function BookPage({ params }: BookPageProps) {
  await connection();

  const { serviceId } = await params;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return <NoticePage message="目前無法載入預約資料，請稍後再試。" />;
  }

  const [catalogResult, shop] = await Promise.all([
    loadPublicCatalog(supabase),
    loadShopSettings(supabase),
  ]);

  if (!catalogResult.ok || !shop) {
    return <NoticePage message="目前無法載入預約資料，請稍後再試。" />;
  }

  const { catalog } = catalogResult;
  const tree = buildPublicTree(catalog.categories);
  const service = catalog.services.find((item) => item.id === serviceId);

  if (!service || !tree.byId.has(service.category_id)) {
    return <NoticePage message="此服務目前未開放或不存在。" />;
  }

  if (!service.is_bookable) {
    return (
      <NoticePage message="此服務目前不開放線上預約，歡迎先透過 LINE 諮詢店家。" />
    );
  }

  // 可做此服務且接客中的美容師
  const { data: linkRows, error: linksError } = await supabase
    .from("staff_services")
    .select("staff_id, duration_minutes")
    .eq("shop_id", shop.id)
    .eq("service_id", service.id);

  if (linksError) {
    return (
      <NoticePage message="目前無法載入可預約的美容師，請確認已執行人員班表相關設定。" />
    );
  }

  const links = (linkRows ?? []) as {
    staff_id: string;
    duration_minutes: number | null;
  }[];

  let staffOptions: BookingStaffOption[] = [];
  let hours: BookingWorkingHour[] = [];
  let busy: BookingBusyItem[] = [];

  if (links.length > 0) {
    const { data: memberRows, error: membersError } = await supabase
      .from("staff_members")
      .select("id, display_name, created_at")
      .eq("shop_id", shop.id)
      .eq("is_active", true)
      .eq("is_service_provider", true)
      .in(
        "id",
        links.map((row) => row.staff_id),
      )
      .order("created_at", { ascending: true });

    if (membersError) {
      return <NoticePage message="目前無法載入可預約的美容師，請稍後再試。" />;
    }

    const linkByStaff = new Map(
      links.map((row) => [row.staff_id, row.duration_minutes]),
    );
    staffOptions = ((memberRows ?? []) as {
      id: string;
      display_name: string;
    }[])
      .map((member) => {
        const override = linkByStaff.get(member.id);
        const durationMinutes = override ?? service.duration_minutes;
        return {
          id: member.id,
          name: member.display_name,
          durationMinutes,
        };
      })
      .filter(
        (member) =>
          member.durationMinutes > 0 && member.durationMinutes % 30 === 0,
      );

    if (staffOptions.length > 0) {
      const staffIds = staffOptions.map((member) => member.id);
      const today = todayInTaipei();
      const rangeStartIso = taipeiLocalToIso(today, "00:00");
      const rangeEndIso = taipeiLocalToIso(addDays(today, 30), "00:00");

      const [hoursResult, appointmentsResult, blocksResult] =
        await Promise.all([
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

      hours = ((hoursResult.data ?? []) as {
        staff_id: string;
        weekday: number;
        start_time: string;
        end_time: string;
        is_working: boolean;
      }[]).map((row) => ({
        staffId: row.staff_id,
        weekday: row.weekday,
        start: String(row.start_time).slice(0, 5),
        end: String(row.end_time).slice(0, 5),
        isWorking: row.is_working,
      }));

      busy = [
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
    }
  }

  if (staffOptions.length === 0) {
    return (
      <NoticePage message="此服務目前尚無可預約的美容師，歡迎先透過 LINE 諮詢店家。" />
    );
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
        />
      </div>
    </main>
  );
}
