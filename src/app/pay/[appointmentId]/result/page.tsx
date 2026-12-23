import { connection } from "next/server";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import PayBrandHeader from "../../brand-header";
import PaymentResultClient, {
  type PaymentResultTx,
} from "./payment-result-client";
import styles from "../../pay.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type ResultPageProps = {
  params: Promise<{ appointmentId: string }>;
  searchParams: Promise<{ tx?: string }>;
};

export default async function PaymentResultPage({
  params,
  searchParams,
}: ResultPageProps) {
  await connection();
  const { appointmentId } = await params;
  const { tx: txParam } = await searchParams;
  const shop = await getCurrentShopSettings();
  const supabase = getSupabaseAdmin();

  const { data: appointment } =
    shop && supabase
      ? await supabase
          .from("appointments")
          .select("id, shop_id")
          .eq("id", appointmentId)
          .eq("shop_id", shop.id)
          .maybeSingle()
      : { data: null };

  let txRow: {
    merchant_trade_no: string;
    status: string;
    amount: number;
    is_test: boolean;
    ecpay_trade_no: string | null;
    payment_date: string | null;
    rtn_msg: string | null;
    failure_reason: string | null;
    paid_at: string | null;
  } | null = null;

  if (shop && supabase && appointment) {
    if (txParam?.trim()) {
      const { data } = await supabase
        .from("ecpay_transactions")
        .select(
          "merchant_trade_no, status, amount, is_test, ecpay_trade_no, payment_date, rtn_msg, failure_reason, paid_at",
        )
        .eq("shop_id", shop.id)
        .eq("appointment_id", appointment.id)
        .eq("merchant_trade_no", txParam.trim())
        .maybeSingle();
      txRow = data ?? null;
    }
    if (!txRow) {
      const { data } = await supabase
        .from("ecpay_transactions")
        .select(
          "merchant_trade_no, status, amount, is_test, ecpay_trade_no, payment_date, rtn_msg, failure_reason, paid_at",
        )
        .eq("shop_id", shop.id)
        .eq("appointment_id", appointment.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      txRow = data ?? null;
    }
  }

  const brandName = shop?.name ?? "";
  const brandNameEn = shop?.nameEn ?? "";

  if (!shop || !appointment || !txRow) {
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          <PayBrandHeader name={brandName} nameEn={brandNameEn} />
          <section className={styles.resultCard} aria-label="查無付款交易">
            <div className={styles.failCircle} aria-hidden="true">
              ×
            </div>
            <h1 className={styles.resultTitle}>尚未付款</h1>
            <p className={styles.resultSubtitle}>
              找不到這筆付款交易，請重新選擇付款方式。
            </p>
            <div className={styles.actionStack}>
              <a
                href={
                  appointment
                    ? `/pay/${appointment.id}`
                    : "/my-bookings"
                }
                className={styles.primaryButton}
              >
                重新付款
              </a>
              <a href="/my-bookings" className={styles.secondaryButton}>
                查看我的預約
              </a>
            </div>
          </section>
        </div>
      </main>
    );
  }

  const initialTx: PaymentResultTx = {
    merchantTradeNo: txRow.merchant_trade_no,
    status: txRow.status,
    amount: Math.round(Number(txRow.amount) || 0),
    isTest: Boolean(txRow.is_test),
    ecpayTradeNo: txRow.ecpay_trade_no,
    paymentDate: txRow.payment_date,
    rtnMsg: txRow.rtn_msg,
    failureReason: txRow.failure_reason,
    paidAt: txRow.paid_at,
  };

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <PayBrandHeader name={brandName} nameEn={brandNameEn} />
        <PaymentResultClient
          appointmentId={appointment.id}
          initialTx={initialTx}
        />
      </div>
    </main>
  );
}
