import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { taipeiDayRange, todayInTaipei } from "@/lib/calendar";
import { isMissingEcpayError } from "@/lib/ecpay-server";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import styles from "../ecpay.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type EcpayTxRow = {
  id: string;
  order_type: string;
  appointment_id: string | null;
  merchant_trade_no: string;
  ecpay_trade_no: string | null;
  amount: number;
  item_name: string;
  status: string;
  is_test: boolean;
  paid_at: string | null;
  created_at: string;
  failure_reason: string | null;
};

function formatMoney(amount: number): string {
  return `NT$${Math.round(amount).toLocaleString("zh-TW")}`;
}

function formatTaipeiDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const taipei = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const mm = String(taipei.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(taipei.getUTCDate()).padStart(2, "0");
  const hh = String(taipei.getUTCHours()).padStart(2, "0");
  const min = String(taipei.getUTCMinutes()).padStart(2, "0");
  return `${mm}/${dd} ${hh}:${min}`;
}

function statusInfo(status: string): {
  label: string;
  className: string;
} {
  if (status === "paid") {
    return { label: "已付款", className: styles.txStatusPaid };
  }
  if (status === "pending" || status === "processing") {
    return { label: "處理中", className: styles.txStatusPending };
  }
  return { label: "付款失敗", className: styles.txStatusFailed };
}

export default async function EcpayTransactionsPage() {
  await connection();
  await requireAdmin();

  const shop = await getCurrentShopSettings();
  let transactions: EcpayTxRow[] = [];
  let appointmentsById = new Map<string, { service_name: string | null }>();
  let testTotalToday = 0;
  let loadError: string | null = null;

  const supabase = getSupabaseAdmin();
  if (!shop) {
    loadError = "找不到店家資料，請稍後再試。";
  } else if (!supabase) {
    loadError = "尚未設定 Supabase 環境變數。";
  } else {
    const today = todayInTaipei();
    const { startIso, endIso } = taipeiDayRange(today);

    const [txResult, testTotalResult] = await Promise.all([
      supabase
        .from("ecpay_transactions")
        .select(
          "id, order_type, appointment_id, merchant_trade_no, ecpay_trade_no, amount, item_name, status, is_test, paid_at, created_at, failure_reason",
        )
        .eq("shop_id", shop.id)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("ecpay_transactions")
        .select("amount")
        .eq("shop_id", shop.id)
        .eq("is_test", true)
        .eq("status", "paid")
        .gte("paid_at", startIso)
        .lt("paid_at", endIso),
    ]);

    if (txResult.error) {
      loadError = isMissingEcpayError(txResult.error)
        ? "資料庫尚未套用綠界金流 migration，請先執行 supabase/migrations/20261223_0028_ecpay.sql。"
        : "讀取綠界交易紀錄失敗，請稍後再試。";
    } else {
      transactions = (txResult.data ?? []) as EcpayTxRow[];
      if (!testTotalResult.error) {
        testTotalToday = ((testTotalResult.data ?? []) as { amount: number }[]).reduce(
          (sum, row) => sum + (Number(row.amount) || 0),
          0,
        );
      }
      const appointmentIds = Array.from(
        new Set(
          transactions
            .map((row) => row.appointment_id)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      if (appointmentIds.length > 0) {
        const { data: appointmentRows } = await supabase
          .from("appointments")
          .select("id, service_name")
          .eq("shop_id", shop.id)
          .in("id", appointmentIds);
        appointmentsById = new Map(
          (
            (appointmentRows ?? []) as {
              id: string;
              service_name: string | null;
            }[]
          ).map((row) => [row.id, { service_name: row.service_name }]),
        );
      }
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>綠界交易紀錄</h1>
          <p className={styles.subtitle}>每筆測試與正式交易都留在這裡</p>
        </div>
        <a href="/admin/ecpay" className={styles.headLink}>
          金流設定
        </a>
      </header>

      {loadError ? (
        <section className={styles.sectionCard}>
          <p className={styles.errorText}>{loadError}</p>
        </section>
      ) : transactions.length === 0 ? (
        <section className={styles.emptyState} aria-label="尚無交易紀錄">
          <h2 className={styles.emptyTitle}>尚無交易紀錄</h2>
          <p className={styles.emptyText}>
            開啟信用卡收款並完成一筆付款後，交易紀錄會出現在這裡。
          </p>
        </section>
      ) : (
        <section className={styles.txList} aria-label="交易列表">
          {transactions.map((tx) => {
            const status = statusInfo(tx.status);
            const serviceName = tx.appointment_id
              ? appointmentsById.get(tx.appointment_id)?.service_name
              : null;
            const purpose =
              tx.order_type === "checkout"
                ? "結帳"
                : `定金・${serviceName || tx.item_name}`;
            return (
              <article key={tx.id} className={styles.txCard}>
                <div className={styles.txTop}>
                  <div className={styles.txOrderRow}>
                    <span className={styles.txOrderNo}>
                      {tx.merchant_trade_no}
                    </span>
                    {tx.is_test && (
                      <span className={styles.txBadge}>測試</span>
                    )}
                  </div>
                  <span className={styles.txAmount}>
                    {formatMoney(Number(tx.amount) || 0)}
                  </span>
                </div>
                <div className={styles.txBottom}>
                  <span className={styles.txMeta}>
                    {formatTaipeiDateTime(tx.created_at)}・{purpose}
                  </span>
                  <span className={status.className}>{status.label}</span>
                </div>
                {(tx.status === "amount_mismatch" || tx.failure_reason) &&
                  tx.status !== "paid" && (
                    <p className={styles.txFailure}>
                      {tx.failure_reason ||
                        (tx.status === "amount_mismatch"
                          ? "金額核對異常，未更新付款狀態"
                          : "付款未完成")}
                    </p>
                  )}
              </article>
            );
          })}
        </section>
      )}

      <section className={styles.testTotalCard} aria-label="今日測試收款">
        <span className={styles.testTotalLabel}>今日測試收款</span>
        <span className={styles.testTotalAmount}>
          {formatMoney(testTotalToday)}
        </span>
        <span className={styles.testTotalHint}>
          （不計入三種錢報表／每日對帳／抽成）
        </span>
      </section>
    </div>
  );
}
