import { connection } from "next/server";
import { loadEcpayCheckoutAvailability } from "@/lib/ecpay-server";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import PayBrandHeader from "../brand-header";
import PayMethodForm from "./pay-method-form";
import styles from "../pay.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type PayPageProps = {
  params: Promise<{ appointmentId: string }>;
};

function formatDepositSchedule(startsAt: string): string {
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime())) return "";
  const taipei = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const mm = String(taipei.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(taipei.getUTCDate()).padStart(2, "0");
  const hh = String(taipei.getUTCHours()).padStart(2, "0");
  const min = String(taipei.getUTCMinutes()).padStart(2, "0");
  return `${mm}/${dd} ${hh}:${min}`;
}

export default async function PayMethodPage({ params }: PayPageProps) {
  await connection();
  const { appointmentId } = await params;
  const shop = await getCurrentShopSettings();
  const supabase = getSupabaseAdmin();

  const { data: appointment } =
    shop && supabase
      ? await supabase
          .from("appointments")
          .select(
            "id, shop_id, service_name, starts_at, status, deposit_amount, deposit_status",
          )
          .eq("id", appointmentId)
          .eq("shop_id", shop.id)
          .maybeSingle()
      : { data: null };

  const brandName = shop?.name ?? "";
  const brandNameEn = shop?.nameEn ?? "";

  if (!shop || !supabase || !appointment) {
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          <PayBrandHeader name={brandName} nameEn={brandNameEn} />
          <section className={styles.noticeCard} role="alert">
            <h1 className={styles.noticeTitle}>找不到這筆預約</h1>
            <p className={styles.noticeText}>
              請回到我的預約確認預約狀態，或聯絡店家協助處理。
            </p>
            <a href="/my-bookings" className={styles.primaryButton}>
              查看我的預約
            </a>
          </section>
        </div>
      </main>
    );
  }

  const depositAmount = Math.round(Number(appointment.deposit_amount ?? 0));
  const availability = await loadEcpayCheckoutAvailability(
    supabase,
    shop.id,
  );

  if (
    appointment.status !== "confirmed" ||
    depositAmount <= 0 ||
    appointment.deposit_status === "none" ||
    appointment.deposit_status === "waived"
  ) {
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          <PayBrandHeader name={brandName} nameEn={brandNameEn} />
          <section className={styles.noticeCard}>
            <h1 className={styles.noticeTitle}>此預約不需支付訂金</h1>
            <p className={styles.noticeText}>
              可以直接查看預約資訊；若狀態有異，請聯絡店家。
            </p>
            <a href="/my-bookings" className={styles.primaryButton}>
              查看我的預約
            </a>
          </section>
        </div>
      </main>
    );
  }

  if (appointment.deposit_status === "confirmed") {
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          <PayBrandHeader name={brandName} nameEn={brandNameEn} />
          <section className={styles.noticeCard}>
            <h1 className={styles.noticeTitle}>訂金已付款</h1>
            <p className={styles.noticeText}>
              這筆預約的訂金已完成付款，不需要重複付款。
            </p>
            <a href="/my-bookings" className={styles.primaryButton}>
              查看我的預約
            </a>
          </section>
        </div>
      </main>
    );
  }

  const amountLabel = `NT$${depositAmount.toLocaleString("zh-TW")}`;
  const scheduleLabel = formatDepositSchedule(appointment.starts_at);
  const subtitle = `定金 ${amountLabel}・${scheduleLabel} ${appointment.service_name}`;

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <PayBrandHeader name={brandName} nameEn={brandNameEn} />
        <div className={styles.heading}>
          <h1 className={styles.title}>付款方式</h1>
          <p className={styles.subtitle}>{subtitle}</p>
        </div>
        <PayMethodForm
          appointmentId={appointment.id}
          amount={depositAmount}
          creditEnabled={availability.enabled}
          ecpayMode={availability.mode}
        />
      </div>
    </main>
  );
}
