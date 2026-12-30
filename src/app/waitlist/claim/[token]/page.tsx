import { connection } from "next/server";
import { isoToTaipeiParts } from "@/lib/calendar";
import {
  formatTaipeiDateTime,
  isPeakDate,
} from "@/lib/deposit";
import { isOverdue } from "@/lib/deposit-server";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  WAITLIST_ENTRY_SELECT,
  closeOfferedWaitlistEntry,
  type WaitlistEntryRow,
} from "@/lib/waitlist-server";
import ClaimButtons from "./claim-buttons";
import styles from "./claim.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type ClaimPageProps = {
  params: Promise<{ token: string }>;
};

function FriendlyMessage({
  title,
  message,
  showHome = true,
}: {
  title: string;
  message: string;
  showHome?: boolean;
}) {
  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>
        <section className={styles.card}>
          <h1 className={styles.title}>{title}</h1>
          <p className={styles.message}>{message}</p>
          <div className={styles.friendlyActions}>
            {showHome && (
              // eslint-disable-next-line @next/next/no-html-link-for-pages
              <a href="/" className={styles.secondaryLink}>
                回到首頁
              </a>
            )}
            <a href="/my-bookings" className={styles.secondaryLink}>
              我的預約
            </a>
          </div>
        </section>
      </div>
    </main>
  );
}

export default async function WaitlistClaimPage({ params }: ClaimPageProps) {
  await connection();
  const { token } = await params;
  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();
  if (!supabase || !shop) {
    return (
      <FriendlyMessage
        title="暫時無法載入"
        message="系統尚未完成設定，請稍後再試或直接與店家聯繫。"
      />
    );
  }

  const { data } = await supabase
    .from("waitlist_entries")
    .select(WAITLIST_ENTRY_SELECT)
    .eq("claim_token", token)
    .maybeSingle();

  if (!data || (data as WaitlistEntryRow).shop_id !== shop.id) {
    console.warn(
      "[waitlist/claim] rejected",
      JSON.stringify({
        shopId: shop.id,
        entryShopId: data ? (data as WaitlistEntryRow).shop_id : null,
        reason: data ? "shop_mismatch" : "token_not_found",
      }),
    );
    return (
      <FriendlyMessage
        title="這個連結已失效"
        message="找不到對應的候補認領資料，可能連結有誤或名額已釋出給下一位候補。"
      />
    );
  }

  const entry = data as WaitlistEntryRow;

  if (
    entry.status === "offered" &&
    isOverdue(entry.claim_deadline)
  ) {
    await closeOfferedWaitlistEntry(supabase, entry, "expired");
    return (
      <FriendlyMessage
        title="認領期限已過"
        message="很可惜這次沒有在期限內完成認領，名額已自動釋出給下一位候補。"
      />
    );
  }

  if (entry.status === "claimed") {
    return (
      <FriendlyMessage
        title="這個時段已認領完成"
        message="你已經完成候補認領，如需查看或修改預約，請前往我的預約。"
      />
    );
  }
  if (entry.status === "declined") {
    return (
      <FriendlyMessage
        title="已放棄這次候補"
        message="名額已釋出給下一位候補，希望下次還有機會為你服務。"
      />
    );
  }
  if (entry.status === "expired" || entry.status === "cancelled") {
    return (
      <FriendlyMessage
        title="這個候補機會已失效"
        message="名額已釋出給下一位候補，歡迎重新預約或再次登記候補。"
      />
    );
  }
  if (entry.status !== "offered" || !entry.offered_start) {
    return (
      <FriendlyMessage
        title="目前尚未輪到你"
        message="這個連結目前沒有可認領的空位，請耐心等候通知。"
      />
    );
  }

  const [serviceResult, staffResult] = await Promise.all([
    supabase
      .from("services")
      .select("name, duration_minutes")
      .eq("id", entry.service_id)
      .eq("shop_id", shop.id)
      .maybeSingle(),
    entry.offered_staff_id
      ? supabase
          .from("staff_members")
          .select("display_name")
          .eq("id", entry.offered_staff_id)
          .eq("shop_id", shop.id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const serviceName =
    String((serviceResult.data as { name?: string } | null)?.name ?? "") ||
    "預約服務";
  const staffName =
    String(
      (staffResult.data as { display_name?: string } | null)?.display_name ??
        "",
    ) || "未指定";
  const deadlineText = entry.claim_deadline
    ? formatTaipeiDateTime(entry.claim_deadline)
    : "—";
  const startParts = isoToTaipeiParts(entry.offered_start);
  const [, startMonth, startDay] = startParts.date.split("-");
  const serviceDuration =
    Number(
      (serviceResult.data as { duration_minutes?: number | null } | null)
        ?.duration_minutes ?? 60,
    ) || 60;
  const endIso =
    entry.offered_ends_at ??
    new Date(
      new Date(entry.offered_start).getTime() + serviceDuration * 60_000,
    ).toISOString();
  const endParts = isoToTaipeiParts(endIso);
  const startDateLabel = `${Number(startMonth)}/${Number(startDay)}`;
  let timeText = `${startDateLabel} ${startParts.time}–${endParts.time}`;
  if (endParts.date !== startParts.date) {
    const [, endMonth, endDay] = endParts.date.split("-");
    timeText = `${startDateLabel} ${startParts.time}–${Number(endMonth)}/${Number(endDay)} ${endParts.time}`;
  }
  const peakApplies = isPeakDate(
    {
      peakMode: shop.peakMode,
      peakStartDate: shop.peakStartDate,
      peakEndDate: shop.peakEndDate,
    },
    entry.date,
  );

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>
        <section className={styles.card}>
          <p className={styles.eyebrow}>候補通知</p>
          <h1 className={`${styles.title} ${styles.serif}`}>有空位了！</h1>
          <p className={styles.subtitle}>
            候補到你了，請在期限內確認，逾時將自動釋出給下一位。
          </p>

          <dl className={styles.infoCard}>
            <div className={styles.infoRow}>
              <dt>服務</dt>
              <dd>{serviceName}</dd>
            </div>
            <div className={styles.infoRow}>
              <dt>時間</dt>
              <dd>{timeText}</dd>
            </div>
            <div className={styles.infoRow}>
              <dt>美容師</dt>
              <dd>{staffName}</dd>
            </div>
            <div className={styles.infoRow}>
              <dt>確認期限</dt>
              <dd className={styles.deadline}>{deadlineText}</dd>
            </div>
          </dl>

          <p className={styles.note}>
            逾時未確認，名額將自動釋出給下一位候補，且不另行通知。
          </p>

          <ClaimButtons token={token} />

          <p className={styles.peakNote}>
            {peakApplies
              ? "旺季期間確認後需付訂金，依訂金流程辦理。"
              : "確認後將建立正式預約，並寄出預約確認信。"}
          </p>
        </section>
      </div>
    </main>
  );
}
