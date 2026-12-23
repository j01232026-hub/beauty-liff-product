import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { loadCommissionCheckoutDetail } from "@/lib/commission-report";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import styles from "../commission.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type CommissionDetailPageProps = {
  params: Promise<{ checkoutId: string }>;
};

function formatMoney(value: number): string {
  return `NT$ ${Math.round(value).toLocaleString("zh-TW")}`;
}

export default async function CommissionDetailPage({
  params,
}: CommissionDetailPageProps) {
  await connection();
  await requireAdmin();

  const { checkoutId } = await params;
  const shop = await getCurrentShopSettings();
  if (!shop) notFound();

  const result = await loadCommissionCheckoutDetail(shop.id, checkoutId);

  if (!result.ok) {
    return (
      <div className={styles.content}>
        <Link href="/admin/reports/commission" className={styles.backLink}>
          ‹ 返回抽成報表
        </Link>
        <section className={`${styles.card} ${styles.errorCard}`} role="alert">
          <p className={styles.errorText}>{result.error}</p>
        </section>
      </div>
    );
  }

  const { detail } = result;
  const { checkout } = detail;

  return (
    <div className={styles.content}>
      <Link href="/admin/reports/commission" className={styles.backLink}>
        ‹ 返回抽成報表
      </Link>

      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>結帳單</h1>
          <p className={styles.subtitle}>
            {checkout.date} {checkout.time}・{checkout.customerName}
          </p>
        </div>
        <span className={styles.statusBadge}>
          {checkout.status === "voided" ? "已作廢" : "已完成"}
        </span>
      </header>

      {checkout.status === "voided" && (
        <p className={styles.voidBanner} role="status">
          此結帳已作廢，抽成自動扣除，不計入抽成報表。
        </p>
      )}

      <section className={styles.card} aria-label="結帳項目">
        <h2 className={styles.sectionTitle}>結帳項目</h2>
        <ul className={styles.receiptItems}>
          {detail.items.map((item) => (
            <li key={item.id} className={styles.receiptItem}>
              <div className={styles.receiptItemTop}>
                <p className={styles.receiptItemName}>
                  {item.name}
                  {item.quantity > 1 ? ` × ${item.quantity}` : ""}
                </p>
                <span className={styles.receiptItemAmount}>
                  {formatMoney(item.amount)}
                </span>
              </div>
              <div className={styles.receiptItemMeta}>
                <span>施作：{item.staffName}</span>
                <span>分類：{item.categoryLabel}</span>
              </div>
              {item.hasSnapshot ? (
                detail.commissionEnabled ? (
                  <p className={styles.receiptItemCommission}>
                    業績 {formatMoney(item.business ?? 0)}・{item.rate ?? 0}%・抽成{" "}
                    {formatMoney(item.commission ?? 0)}
                  </p>
                ) : (
                  <p className={styles.receiptItemCommission}>
                    業績 {formatMoney(item.business ?? 0)}・抽成金額已由店家關閉顯示
                  </p>
                )
              ) : (
                <p className={styles.receiptItemCommission}>
                  此項目未計抽成（舊單或儲值／課程販售）。
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.card} aria-label="金額與抽成摘要">
        <h2 className={styles.sectionTitle}>金額摘要</h2>
        <div className={styles.summaryList}>
          <div className={styles.summaryRow}>
            <span>小計</span>
            <strong>{formatMoney(checkout.subtotal)}</strong>
          </div>
          {checkout.discount > 0 && (
            <div className={styles.summaryRow}>
              <span>折扣（含錢包與訂金扣抵）</span>
              <strong>−{formatMoney(checkout.discount)}</strong>
            </div>
          )}
          <div className={`${styles.summaryRow} ${styles.summaryTotal}`}>
            <span>合計</span>
            <strong>{formatMoney(checkout.total)}</strong>
          </div>
          <div className={styles.summaryRow}>
            <span>本次業績合計</span>
            <strong>{formatMoney(detail.totals.business)}</strong>
          </div>
          {detail.commissionEnabled ? (
            <div className={styles.summaryRow}>
              <span>抽成合計</span>
              <strong>{formatMoney(detail.totals.commission)}</strong>
            </div>
          ) : (
            <div className={styles.summaryRow}>
              <span>抽成合計</span>
              <strong>店家已關閉顯示</strong>
            </div>
          )}
        </div>
      </section>

      {detail.payments.length > 0 && (
        <section className={styles.card} aria-label="付款方式">
          <h2 className={styles.sectionTitle}>付款方式</h2>
          <div className={styles.summaryList}>
            {detail.payments.map((payment) => (
              <div key={payment.id} className={styles.summaryRow}>
                <span>{payment.methodLabel}</span>
                <strong>{formatMoney(payment.amount)}</strong>
              </div>
            ))}
          </div>
        </section>
      )}

      {checkout.note && (
        <section className={styles.card} aria-label="備註">
          <h2 className={styles.sectionTitle}>備註</h2>
          <p className={styles.settingsHint} style={{ marginTop: 8 }}>
            {checkout.note}
          </p>
        </section>
      )}

      <section className={styles.card} aria-label="歸屬紀錄">
        <h2 className={styles.sectionTitle}>歸屬紀錄</h2>
        {detail.logs.length === 0 ? (
          <p className={styles.settingsHint} style={{ marginTop: 8 }}>
            這筆結帳沒有歸屬紀錄。
          </p>
        ) : (
          <ul className={styles.logList}>
            {detail.logs.map((log) => (
              <li key={log.id} className={styles.logRow}>
                <span className={styles.logMain}>
                  {log.itemName}：{log.fromName} → {log.toName}
                </span>
                <span>
                  {log.sourceLabel}・{log.date} {log.time}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
