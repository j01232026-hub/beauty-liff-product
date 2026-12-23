"use client";

import { useEffect, useState } from "react";
import {
  REVENUE_SOURCE_LABELS,
  type CashDetailRow,
  type DailyRevenuePoint,
  type RevenueDetailRow,
  type RevenuePeriod,
  type RevenueReport,
  type StaffPerformanceRow,
  type TodayCheckoutRow,
} from "@/lib/revenue-report-types";
import styles from "./revenue.module.css";

const PERIOD_OPTIONS: { key: RevenuePeriod; label: string }[] = [
  { key: "today", label: "今日" },
  { key: "week", label: "本週" },
  { key: "month", label: "本月" },
  { key: "custom", label: "自訂" },
];

function taipeiToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function formatMoney(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded < 0 ? "−" : "";
  return `${sign}NT$ ${Math.abs(rounded).toLocaleString("zh-TW")}`;
}

function formatSignedMoney(value: number): string {
  const rounded = Math.round(value);
  if (rounded < 0) return `−NT$ ${Math.abs(rounded).toLocaleString("zh-TW")}`;
  return formatMoney(rounded);
}

function formatRange(from: string, to: string): string {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) return `${from} – ${to}`;
  if (from === to) return `${fm}月${fd}日`;
  if (fy === ty) return `${fm}月${fd}日 – ${tm}月${td}日`;
  return `${fy}年${fm}月${fd}日 – ${ty}年${tm}月${td}日`;
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`${styles.chevron} ${open ? styles.chevronOpen : ""}`}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ReportSkeleton() {
  return (
    <div className={styles.skeletonGroup} aria-busy="true" aria-label="營收報表載入中">
      <div className={styles.skeletonDarkCard}>
        <span className={`${styles.skeletonBlock} ${styles.skeletonOnDarkLine}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonOnDarkAmount}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonOnDarkLineSmall}`} />
      </div>
      <div className={`${styles.card} ${styles.skeletonCard}`}>
        <span className={`${styles.skeletonBlock} ${styles.skeletonTitle}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonLine}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonLine}`} />
      </div>
      <div className={`${styles.card} ${styles.skeletonCard}`}>
        <span className={`${styles.skeletonBlock} ${styles.skeletonTitle}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonAmount}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonLine}`} />
      </div>
    </div>
  );
}

function CashDetailCard({ rows }: { rows: CashDetailRow[] }) {
  return (
    <section className={`${styles.card} ${styles.detailCard}`} aria-label="現金流入明細">
      <h2 className={styles.detailTitle}>現金流入明細</h2>
      {rows.length === 0 ? (
        <p className={styles.emptyText}>期間內沒有現金流入紀錄。</p>
      ) : (
        <ul className={styles.detailList}>
          {rows.map((row) => (
            <li
              key={row.id}
              className={`${styles.detailRow} ${row.voided ? styles.detailRowVoided : ""}`}
            >
              <div className={styles.detailTop}>
                <span className={styles.detailCustomer}>{row.customerName}</span>
                <span
                  className={`${styles.detailAmount} ${
                    row.amount < 0 ? styles.detailAmountNegative : ""
                  }`}
                >
                  {formatSignedMoney(row.amount)}
                </span>
              </div>
              <div className={styles.detailMeta}>
                <span className={styles.sourceTag}>
                  {REVENUE_SOURCE_LABELS[row.source]}
                </span>
                <span>{row.methodLabel}</span>
                <span className={styles.detailDate}>
                  {row.date} {row.time}
                </span>
                {row.voided && <span className={styles.voidTag}>作廢</span>}
                {row.note && <span className={styles.detailNote}>{row.note}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RevenueDetailCard({ rows }: { rows: RevenueDetailRow[] }) {
  return (
    <section className={`${styles.card} ${styles.detailCard}`} aria-label="實際營收明細">
      <h2 className={styles.detailTitle}>實際營收明細</h2>
      {rows.length === 0 ? (
        <p className={styles.emptyText}>期間內沒有服務或商品結帳紀錄。</p>
      ) : (
        <ul className={styles.detailList}>
          {rows.map((row) => (
            <li
              key={row.id}
              className={`${styles.detailRow} ${row.voided ? styles.detailRowVoided : ""}`}
            >
              <div className={styles.detailTop}>
                <span className={styles.detailCustomer}>{row.customerName}</span>
                <span className={styles.detailAmount}>{formatMoney(row.amount)}</span>
              </div>
              <div className={styles.detailMeta}>
                <span className={styles.sourceTag}>結帳</span>
                <span>{row.staffName}</span>
                <span className={styles.detailDate}>
                  {row.date} {row.time}
                </span>
                {row.voided && <span className={styles.voidTag}>作廢</span>}
              </div>
              <p className={styles.detailSub}>方式：{row.methodLabel}</p>
              <p className={styles.detailSub}>項目：{row.note}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BalanceCard({ report }: { report: RevenueReport }) {
  const { unspentBalance } = report;
  const hasBalance =
    unspentBalance.total !== 0 || unspentBalance.course.totalSessions !== 0;
  return (
    <section className={`${styles.card} ${styles.balanceCard}`}>
      <div className={styles.cardTopRow}>
        <h2 className={styles.sectionTitle}>未消費餘額</h2>
        <span className={styles.sectionHint}>目前全店</span>
      </div>
      {hasBalance ? (
        <>
          <p className={styles.balanceAmount}>{formatMoney(unspentBalance.total)}</p>
          <dl className={styles.rowList}>
            <div className={styles.dataRow}>
              <dt className={styles.rowLabel}>儲值金</dt>
              <dd className={styles.rowValue}>
                {formatMoney(unspentBalance.storedValue)}
              </dd>
            </div>
            <div className={`${styles.dataRow} ${styles.dataRowDivider}`}>
              <dt className={styles.rowLabel}>商品券</dt>
              <dd className={styles.rowValue}>
                {formatMoney(unspentBalance.productVoucher)}
              </dd>
            </div>
            <div className={`${styles.dataRow} ${styles.dataRowDivider}`}>
              <dt className={styles.rowLabel}>未消費訂金</dt>
              <dd className={styles.rowValue}>
                {formatMoney(unspentBalance.depositCredit)}
              </dd>
            </div>
            <div className={`${styles.dataRow} ${styles.dataRowDivider}`}>
              <dt className={styles.rowLabel}>課程剩餘</dt>
              <dd className={styles.rowValue}>
                {unspentBalance.course.totalSessions} 堂
              </dd>
            </div>
          </dl>
          <p className={styles.balanceNote}>
            購買 {unspentBalance.course.purchased} 堂（含期初{" "}
            {unspentBalance.course.opening} 堂）・贈送{" "}
            {unspentBalance.course.gifted} 堂
          </p>
        </>
      ) : (
        <p className={styles.emptyText}>
          目前全店尚無儲值金、商品券、未消費訂金或課程堂數餘額。
        </p>
      )}
    </section>
  );
}

function StaffCard({ rows }: { rows: StaffPerformanceRow[] }) {
  return (
    <section className={`${styles.card} ${styles.staffCard}`}>
      <h2 className={styles.sectionTitle}>美容師業績</h2>
      <ul className={styles.staffList}>
        {rows.map((row, index) => (
          <li
            key={row.staffId}
            className={`${styles.staffRow} ${
              index > 0 ? styles.staffRowDivider : ""
            }`}
          >
            <div className={styles.staffInfo}>
              <span className={styles.staffName}>{row.staffName}</span>
              <span className={styles.staffMeta}>
                服務 {row.serviceCount} 筆・商品 {formatMoney(row.productAmount)}
              </span>
            </div>
            <span className={styles.staffRevenue}>{formatMoney(row.revenue)}</span>
          </li>
        ))}
      </ul>
      <p className={styles.staffFootnote}>依結帳歸屬美容師彙總，本步驟不計算抽成。</p>
    </section>
  );
}

function TodayCheckoutsCard({ rows }: { rows: TodayCheckoutRow[] }) {
  return (
    <section className={`${styles.card} ${styles.chartCard}`}>
      <h2 className={styles.sectionTitle}>今日結帳清單</h2>
      {rows.length === 0 ? (
        <p className={styles.emptyText}>今天還沒有結帳紀錄。</p>
      ) : (
        <ul className={styles.checkoutList}>
          {rows.map((row) => (
            <li
              key={row.id}
              className={`${styles.checkoutRow} ${
                row.voided ? styles.detailRowVoided : ""
              }`}
            >
              <span className={styles.checkoutTime}>{row.time}</span>
              <div className={styles.checkoutInfo}>
                <span className={styles.checkoutCustomer}>{row.customerName}</span>
                <span className={styles.checkoutItems}>
                  {row.source !== "checkout" && (
                    <span className={styles.sourceTag}>
                      {REVENUE_SOURCE_LABELS[row.source]}
                    </span>
                  )}
                  {row.itemsSummary}
                </span>
              </div>
              <div className={styles.checkoutRight}>
                <span className={styles.checkoutAmount}>
                  {formatMoney(row.total)}
                </span>
                {row.voided && <span className={styles.voidTag}>作廢</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DailyChartCard({ points }: { points: DailyRevenuePoint[] }) {
  const hasData = points.some((point) => point.revenue > 0);
  const maxValue = points.reduce(
    (max, point) => Math.max(max, point.revenue),
    0,
  );
  return (
    <section className={`${styles.card} ${styles.chartCard}`}>
      <h2 className={styles.sectionTitle}>每日實際營收</h2>
      {!hasData ? (
        <p className={styles.emptyText}>期間內沒有完成的服務或商品結帳。</p>
      ) : (
        <>
          <div className={styles.barChart} role="img" aria-label="每日實際營收長條圖">
            {points.map((point) => {
              const heightPercent =
                point.revenue > 0 && maxValue > 0
                  ? Math.max(4, Math.round((point.revenue / maxValue) * 100))
                  : 0;
              return (
                <div key={point.date} className={styles.barColumn}>
                  <span
                    className={`${styles.bar} ${point.isMax ? styles.barMax : ""}`}
                    style={{ height: `${heightPercent}%` }}
                    title={`${point.label}：${formatMoney(point.revenue)}`}
                    aria-label={`${point.label} ${formatMoney(point.revenue)}`}
                  />
                </div>
              );
            })}
          </div>
          <div className={styles.chartAxis}>
            <span>{points[0]?.label}</span>
            <span>{points[points.length - 1]?.label}</span>
          </div>
        </>
      )}
    </section>
  );
}

export default function RevenueReportClient() {
  const [today] = useState(() => taipeiToday());
  const [period, setPeriod] = useState<RevenuePeriod>("month");
  const [customFrom, setCustomFrom] = useState(() => `${today.slice(0, 7)}-01`);
  const [customTo, setCustomTo] = useState(today);
  const [reloadKey, setReloadKey] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    report?: RevenueReport;
    error?: string;
  } | null>(null);
  const [expandedState, setExpandedState] = useState<{
    key: string;
    target: "cash" | "revenue";
  } | null>(null);

  const requestKey = `${period}|${customFrom}|${customTo}|${reloadKey}`;
  const loading = result?.key !== requestKey;
  const error =
    result?.key === requestKey ? result.error ?? null : null;
  const report =
    result?.key === requestKey ? result.report ?? null : null;
  const expanded =
    expandedState?.key === requestKey ? expandedState.target : null;

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const params = new URLSearchParams({ period });
    if (period === "custom") {
      params.set("from", customFrom);
      params.set("to", customTo);
    }

    (async () => {
      try {
        const response = await fetch(
          `/api/admin/reports/revenue?${params.toString()}`,
          { cache: "no-store", signal: controller.signal },
        );
        const data = (await response.json().catch(() => null)) as
          | RevenueReport
          | { error?: string }
          | null;
        if (!response.ok) {
          throw new Error(
            (data as { error?: string } | null)?.error ||
              "載入營收報表失敗，請稍後再試。",
          );
        }
        if (!active) return;
        setResult({ key: requestKey, report: data as RevenueReport });
      } catch (fetchError) {
        if (!active || (fetchError as Error).name === "AbortError") return;
        setResult({
          key: requestKey,
          error:
            fetchError instanceof Error
              ? fetchError.message
              : "載入營收報表失敗，請稍後再試。",
        });
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [period, customFrom, customTo, reloadKey, requestKey]);

  const handleSelectPeriod = (next: RevenuePeriod) => {
    if (next === period) return;
    setPeriod(next);
  };

  return (
    <div className={styles.content}>
      <section className={styles.filterBlock} aria-label="期間切換">
        <div className={styles.segment} role="tablist" aria-label="營收期間">
          {PERIOD_OPTIONS.map((option) => {
            const active = period === option.key;
            return (
              <button
                key={option.key}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.segmentOption} ${
                  active ? styles.segmentOptionActive : ""
                }`}
                onClick={() => handleSelectPeriod(option.key)}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        {period === "custom" && (
          <div className={styles.customRange}>
            <label className={styles.dateField}>
              <span className={styles.dateLabel}>起日</span>
              <input
                type="date"
                className={styles.dateInput}
                value={customFrom}
                max={customTo || undefined}
                onChange={(event) => {
                  const value = event.target.value;
                  if (!value) return;
                  setCustomFrom(value);
                  if (value > customTo) setCustomTo(value);
                }}
              />
            </label>
            <label className={styles.dateField}>
              <span className={styles.dateLabel}>迄日</span>
              <input
                type="date"
                className={styles.dateInput}
                value={customTo}
                min={customFrom || undefined}
                onChange={(event) => {
                  const value = event.target.value;
                  if (!value) return;
                  setCustomTo(value);
                  if (value < customFrom) setCustomFrom(value);
                }}
              />
            </label>
          </div>
        )}

        <p className={styles.rangeText}>
          {loading ? (
            <span
              className={`${styles.skeletonBlock} ${styles.rangeSkeleton}`}
              aria-hidden="true"
            />
          ) : report ? (
            formatRange(report.range.from, report.range.to)
          ) : (
            formatRange(customFrom, customTo)
          )}
        </p>
      </section>

      {loading ? (
        <ReportSkeleton />
      ) : error ? (
        <section className={styles.errorCard} role="alert">
          <p>{error}</p>
          <button
            type="button"
            className={styles.retryButton}
            onClick={() => setReloadKey((key) => key + 1)}
          >
            重新載入
          </button>
        </section>
      ) : report ? (
        report.empty ? (
          <>
            <section className={`${styles.card} ${styles.emptyCard}`}>
              <p className={styles.emptyTitle}>這段期間還沒有收款或結帳紀錄</p>
              <p className={styles.emptyText}>
                切換其他期間，或完成第一筆結帳後，這裡會自動彙總現金流入、實際營收與每日趨勢。
              </p>
            </section>
            <BalanceCard report={report} />
          </>
        ) : (
          <>
            <section className={styles.cashCard}>
              <div className={styles.cardTopRow}>
                <h2 className={styles.cashTitle}>現金流入</h2>
                <span className={styles.cashHint}>實收</span>
              </div>
              <button
                type="button"
                className={styles.cashAmountButton}
                aria-expanded={expanded === "cash"}
                aria-label="現金流入金額，點擊展開明細"
                onClick={() =>
                  setExpandedState(
                    expanded === "cash"
                      ? null
                      : { key: requestKey, target: "cash" },
                  )
                }
              >
                <span className={styles.cashAmount}>
                  {formatSignedMoney(report.cashInflow.total)}
                </span>
                <Chevron open={expanded === "cash"} />
              </button>
              <p className={styles.cashSub}>
                含儲值與課程收款{" "}
                {formatMoney(report.cashInflow.topupAndCourseIncluded)}
              </p>
            </section>

            {expanded === "cash" && (
              <CashDetailCard rows={report.cashInflow.detail} />
            )}

            {report.cashInflow.byMethod.length > 0 && (
              <section className={`${styles.card} ${styles.methodsCard}`}>
                <h2 className={styles.sectionTitle}>收款方式</h2>
                <dl className={styles.rowList}>
                  {report.cashInflow.byMethod.map((row, index) => (
                    <div
                      key={row.method}
                      className={`${styles.dataRow} ${
                        index > 0 ? styles.dataRowDivider : ""
                      }`}
                    >
                      <dt className={styles.rowLabel}>{row.label}</dt>
                      <dd className={styles.rowValue}>
                        {formatSignedMoney(row.amount)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            {report.actualRevenue.hasCompleted ? (
              <>
                <section className={`${styles.card} ${styles.revenueCard}`}>
                  <div className={styles.cardTopRow}>
                    <h2 className={styles.sectionTitle}>實際營收</h2>
                    <span className={styles.sectionHint}>完成服務與商品</span>
                  </div>
                  <button
                    type="button"
                    className={styles.revenueAmountButton}
                    aria-expanded={expanded === "revenue"}
                    aria-label="實際營收金額，點擊展開明細"
                    onClick={() =>
                      setExpandedState(
                        expanded === "revenue"
                          ? null
                          : { key: requestKey, target: "revenue" },
                      )
                    }
                  >
                    <span className={styles.revenueAmount}>
                      {formatMoney(report.actualRevenue.total)}
                    </span>
                    <Chevron open={expanded === "revenue"} />
                  </button>
                  <dl className={styles.rowList}>
                    <div className={styles.dataRow}>
                      <dt className={styles.rowLabel}>服務</dt>
                      <dd className={styles.rowValue}>
                        {formatMoney(report.actualRevenue.service)}
                      </dd>
                    </div>
                    <div className={`${styles.dataRow} ${styles.dataRowDivider}`}>
                      <dt className={styles.rowLabel}>商品</dt>
                      <dd className={styles.rowValue}>
                        {formatMoney(report.actualRevenue.product)}
                      </dd>
                    </div>
                  </dl>
                </section>
                <p className={styles.revenueNote}>
                  儲值扣款消費已計入營收；儲值收款不重複計。
                </p>
                {expanded === "revenue" && (
                  <RevenueDetailCard rows={report.actualRevenue.detail} />
                )}
              </>
            ) : (
              <section className={`${styles.card} ${styles.emptyCard}`}>
                <p className={styles.emptyTitle}>
                  這段期間沒有完成的服務或商品結帳
                </p>
                <p className={styles.emptyText}>
                  {report.cashInflow.total !== 0
                    ? "目前僅有儲值、課程或定金收款，尚未產生實際營收。"
                    : "完成結帳後，這裡會列出服務與商品營收。"}
                </p>
              </section>
            )}

            <BalanceCard report={report} />

            {report.staff.length > 0 ? (
              <StaffCard rows={report.staff} />
            ) : (
              <section className={`${styles.card} ${styles.emptyCard}`}>
                <p className={styles.emptyTitle}>這段期間沒有美容師業績</p>
                <p className={styles.emptyText}>
                  完成服務或商品結帳後，會依結帳歸屬的美容師彙總。
                </p>
              </section>
            )}

            {report.period === "today" ? (
              <TodayCheckoutsCard rows={report.todayCheckouts} />
            ) : (
              <DailyChartCard points={report.daily} />
            )}

            <p className={styles.footerHint}>
              點金額可展開明細；作廢紀錄標示但不計入總額。
            </p>
          </>
        )
      ) : null}
    </div>
  );
}
