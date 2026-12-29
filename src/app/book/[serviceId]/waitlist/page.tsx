import { connection } from "next/server";
import {
  parseDateString,
  timeToMinutes,
  todayInTaipei,
} from "@/lib/calendar";
import { formatServicePrice } from "@/lib/price-format";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import WaitlistForm from "./waitlist-form";
import styles from "../booking.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type WaitlistPageProps = {
  params: Promise<{ serviceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function Notice({ message }: { message: string }) {
  return (
    <main className={styles.page}>
      <div className={styles.container}>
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

export default async function WaitlistPage({
  params,
  searchParams,
}: WaitlistPageProps) {
  await connection();
  const { serviceId } = await params;
  const query = await searchParams;
  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();
  if (!supabase || !shop) return <Notice message="系統尚未完成設定，請稍後再試。" />;

  const { data: service } = await supabase
    .from("services")
    .select(
      "id, name, duration_minutes, price, trial_price, price_type, price_male, price_max",
    )
    .eq("id", serviceId)
    .eq("shop_id", shop.id)
    .eq("is_active", true)
    .maybeSingle();
  if (!service) return <Notice message="找不到可候補的服務。" />;

  const [linksResult, membersResult] = await Promise.all([
    supabase
      .from("staff_services")
      .select("staff_id, duration_minutes")
      .eq("shop_id", shop.id)
      .eq("service_id", service.id),
    supabase
      .from("staff_members")
      .select("id, display_name")
      .eq("shop_id", shop.id)
      .eq("is_active", true),
  ]);
  const linkByStaff = new Map(
    ((linksResult.data ?? []) as {
      staff_id: string;
      duration_minutes: number | null;
    }[]).map((row) => [row.staff_id, row.duration_minutes]),
  );
  const staff = ((membersResult.data ?? []) as {
    id: string;
    display_name: string;
  }[])
    .filter((member) => linkByStaff.has(member.id))
    .map((member) => ({
      id: member.id,
      name: member.display_name,
      durationMinutes: linkByStaff.get(member.id) ?? null,
    }));

  const today = todayInTaipei();
  const rawDate = Array.isArray(query.date) ? query.date[0] : query.date;
  const rawStart = Array.isArray(query.start) ? query.start[0] : query.start;
  const rawEarliest = Array.isArray(query.earliest)
    ? query.earliest[0]
    : query.earliest;
  const rawStaff = Array.isArray(query.staff) ? query.staff[0] : query.staff;

  const initialDate =
    rawDate && parseDateString(rawDate) && rawDate >= today ? rawDate : today;
  const openTime = shop.openTime || "10:00";
  // 舊版連結可能帶 start，或以 earliest 參數表示開始時間；皆相容處理
  const rawStartCandidate = rawStart || rawEarliest;
  const parsedStart =
    rawStartCandidate && /^\d{2}:\d{2}$/.test(rawStartCandidate)
      ? timeToMinutes(rawStartCandidate)
      : null;
  const initialStart =
    rawStartCandidate && parsedStart !== null && parsedStart % 30 === 0
      ? rawStartCandidate
      : openTime;
  const initialStaffId =
    rawStaff && staff.some((member) => member.id === rawStaff)
      ? rawStaff
      : "";

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <a href={`/book/${service.id}`} className={styles.backLink}>
          ‹ 返回預約
        </a>
        <header className={styles.waitlistHeader}>
          <p className={styles.waitlistEyebrow}>候補登記</p>
          <h1 className={`${styles.waitlistTitle} ${styles.serif}`}>
            登記候補
          </h1>
          <p className={styles.waitlistSubtitle}>
            此時段目前額滿，登記固定時段，有空位完整釋出時會通知你認領。
          </p>
        </header>
        <WaitlistForm
          service={{
            id: service.id,
            name: service.name,
            durationMinutes: Number(service.duration_minutes ?? 60),
            priceLabel: formatServicePrice({
              price_type: String(service.price_type ?? "fixed"),
              price: service.price ?? null,
              price_male: service.price_male ?? null,
              price_max: service.price_max ?? null,
              trial_price: service.trial_price ?? null,
            }),
          }}
          staff={staff}
          initialDate={initialDate}
          initialStart={initialStart}
          initialStaffId={initialStaffId}
        />
      </div>
    </main>
  );
}
