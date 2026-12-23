"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { CommissionPeriod } from "@/lib/commission";
import type { CommissionReport } from "@/lib/commission-report";
import styles from "./commission.module.css";

const PERIOD_OPTIONS: { key: CommissionPeriod; label: string }[] = [
  { key: "month", label: "本月" },
  { key: "last_month", label: "上月" },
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

function firstDayOfMonth(date: string): string {
  return `${date.slice(0, 8)}01`;
}

function formatMoney(value: number): string {
  return `NT$ ${Math.round(value).toLocaleString("zh-TW")}`;
}

function formatShortDate(date: string): string {
  const [, month, day] = date.split("-").map(Number);
  if (!month || !day) return date;
  return `${month}/${day}`;
}

function formatRange(from: string, to: string): string {
  if (from === to) return formatShortDate(from);
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) return `${from} – ${to}`;
  if (fy === ty) return `${fm}/${fd} – ${tm}/${td}`;
  return `${fy}/${fm}/${fd} – ${ty}/${tm}/${td}`;
}

function periodLabel(period: CommissionPeriod): string {
  if (period === "month") return "本月";
  if (period === "last_month") return "上月";
  return "自訂期間";
}

function ReportSkeleton() {
  return (
    <div className={styles.skeletonGroup} aria-busy="true" aria-label="抽成報表載入中">
      <div className={`${styles.card} ${styles.skeletonCard}`}>
        <span className={`${styles.skeletonBlock} ${styles.skeletonTitle}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonAmount}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonLine}`} />
      </div>
      <div className={`${styles.card} ${styles.skeletonCard}`}>
        <span className={`${styles.skeletonBlock} ${styles.skeletonTitle}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonLine}`} />
        <span className={`${styles.skeletonBlock} ${styles.skeletonLine}`} />
      </div>
    </div>
  );
}

export default function CommissionReportClient() {
  const today = taipeiToday();
  const [period, setPeriod] = useState<CommissionPeriod>("month");
  const [customFrom, setCustomFrom] = useState(firstDayOfMonth(today));
  const [customTo, setCustomTo] = useState(today);
  const [staffId, setStaffId] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    report?: CommissionReport;
    error?: string;
  } | null>(null);

  const requestKey = `${period}|${customFrom}|${customTo}|${staffId}|${reloadKey}`;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ period });
    if (period === "custom") {
      params.set("from", customFrom);
      params.set("to", customTo);
    }
    if (staffId) params.set("staffId", staffId);
    fetch(`/api/admin/reports/commission?${params.toString()}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as
          | CommissionReport
          | { error?: string }
          | null;
        if (!response.ok) {
          throw new Error(
            data && "error" in data && data.error
              ? data.error
              : "載入抽成報表失敗，請稍後再試。",
          );
        }
        setResult({ key: requestKey, report: data as CommissionReport });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setResult({
          key: requestKey,
          error:
            error instanceof Error && error.message
              ? error.message
              : "載入抽成報表失敗，請稍後再試。",
        });
      });
    return () => controller.abort();
  }, [requestKey, period, customFrom, customTo, staffId]);

  const current = result?.key === requestKey ? result : null;
  const loading = !current;
  const report = current?.report ?? null;
  const error = current?.error ?? null;

  const handleFromChange = (value: string) => {
    setCustomFrom(value);
    if (value && customTo && value > customTo) setCustomTo(value);
  };
  const handleToChange = (value: string) => {
    setCustomTo(value);
    if (value && customFrom && value < customFrom) setCustomFrom(value);
  };

  const isOnePerson = (report?.staffList.length ?? 0) <= 1;

  return (
    <div className={styles.content}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>抽成報表</h1>
          <p className={styles.subtitle}>依美容師查看業績、分類小計與逐筆抽成明細</p>
        </div>
        <Link href="/admin/reports/commission/settings" className={styles.settingsLink}>
          抽成設定
        </Link>
      </header>

      <div className={styles.filterBlock}>
        <div className={styles.segment} role="tablist" aria-label="抽成期間">
          {PERIOD_OPTIONS.map((option) => {
            const active = period === option.key;
            return (
              <button
                key={option.key}
                type="button"
                role="tab"
                aria-selected={active}
                className={
                  active
                    ? `${styles.segmentOption} ${styles.segmentOptionActive}`
                    : styles.segmentOption
                }
                onClick={() => setPeriod(option.key)}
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
                onChange={(event) => handleFromChange(event.target.value)}
              />
            </label>
            <label className={styles.dateField}>
              <span className={styles.dateLabel}>迄日</span>
              <input
                type="date"
                className={styles.dateInput}
                value={customTo}
                min={customFrom || undefined}
                onChange={(event) => handleToChange(event.target.value)}
              />
            </label>
          </div>
        )}
        <p className={styles.rangeText}>
          {period === "custom"
            ? `${formatRange(customFrom, customTo)}（自訂期間）`
            : `${formatRange(report?.from ?? "", report?.to ?? "")}`}
        </p>
      </div>

      {report && report.staffList.length > 1 && (
        <div className={styles.staffTabs} role="tablist" aria-label="選擇美容師">
          {report.staffList.map((staff) => {
            const active = report.staff?.id === staff.id;
            return (
              <button
                key={staff.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={
                  active
                    ? `${styles.staffTab} ${styles.staffTabActive}`
                    : styles.staffTab
                }
                onClick={() => setStaffId(staff.id)}
              >
                {staff.name}
                {staff.isOwner ? "・店主" : ""}
              </button>
            );
          })}
        </div>
      )}

      {loading && <ReportSkeleton />}

      {!loading && error && (
        <section className={`${styles.card} ${styles.errorCard}`} role="alert">
          <p className={styles.errorText}>{error}</p>
          <button
            type="button"
            className={styles.retryButton}
            onClick={() => setReloadKey((value) => value + 1)}
          >
            重新載入
          </button>
        </section>
      )}

      {!loading && !error && report && (
        <>
          <section className={styles.heroCard} aria-label="業績與抽成總額">
            <p className={styles.heroEyebrow}>
              {report.staff ? report.staff.name : "未指定美容師"}
              {report.staff?.isOwner ? "・店主" : ""}
              {"・"}
              {periodLabel(report.period)}
            </p>
            <div className={styles.heroTotals}>
              <div className={styles.heroMetric}>
                <p className={styles.heroLabel}>業績</p>
                <p className={styles.heroValue}>{formatMoney(report.totals.business)}</p>
              </div>
              {report.commissionEnabled ? (
                <div className={styles.heroMetric}>
                  <p className={styles.heroLabel}>抽成</p>
                  <p className={styles.heroCommission}>
                    {formatMoney(report.totals.commission)}
                  </p>
                </div>
              ) : (
                <div className={styles.heroMetric}>
                  <p className={styles.heroLabel}>抽成</p>
                  <p className={styles.heroMuted}>
                    {isOnePerson ? "一人店顯示業績" : "店家已關閉"}
                  </p>
                </div>
              )}
            </div>
            <p className={styles.heroFoot}>
              {report.totals.count} 筆明細・預設比例 {report.defaultRate}%・作廢結帳自動扣除
            </p>
          </section>

          {!report.commissionEnabled && (
            <p className={styles.disabledNote} role="status">
              店家已關閉抽成金額顯示（一人店可只顯示店主業績），以下僅列示業績。
            </p>
          )}

          {report.empty ? (
            <section className={`${styles.card} ${styles.emptyCard}`}>
              <h2 className={styles.emptyTitle}>這段期間還沒有抽成資料</h2>
              <p className={styles.emptyText}>
                完成結帳後，系統會依結帳當下比例計算並列入這裡；作廢的結帳不會計入。
              </p>
            </section>
          ) : (
            <>
              <section className={styles.card} aria-label="分類小計">
                <h2 className={styles.sectionTitle}>分類小計</h2>
                <ul className={styles.categoryList}>
                  {report.categories.map((category) => (
                    <li key={category.key} className={styles.categoryRow}>
                      <div className={styles.categoryInfo}>
                        <span className={styles.categoryLabel}>{category.label}</span>
                        <span className={styles.categoryCount}>{category.count} 筆</span>
                      </div>
                      <div className={styles.categoryAmounts}>
                        <span className={styles.categoryBusiness}>
                          {formatMoney(category.business)}
                        </span>
                        {report.commissionEnabled && (
                          <span className={styles.categoryCommission}>
                            抽成 {formatMoney(category.commission)}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>

              <section className={styles.card} aria-label="抽成明細">
                <div className={styles.cardTopRow}>
                  <h2 className={styles.sectionTitle}>抽成明細</h2>
                  <span className={styles.sectionHint}>點明細看結帳單</span>
                </div>
                <ul className={styles.detailList}>
                  {report.details.map((detail) => (
                    <li key={detail.id}>
                      <Link
                        href={`/admin/reports/commission/${detail.checkoutId}`}
                        className={styles.detailLink}
                      >
                        <span className={styles.detailDate}>
                          {formatShortDate(detail.date)}
                        </span>
                        <span className={styles.detailBody}>
                          <span className={styles.detailName}>{detail.itemName}</span>
                          <span className={styles.detailMeta}>
                            {detail.categoryLabel}
                            {"・"}
                            業績 {formatMoney(detail.business)}
                            {report.commissionEnabled
                              ? `・${detail.rate}%・抽 ${formatMoney(detail.commission)}`
                              : ""}
                          </span>
                        </span>
                        <span className={styles.detailChevron} aria-hidden="true">
                          ›
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <p className={styles.footHint}>
                  點任一明細可查看結帳單；作廢結帳自動扣除，不列入業績與抽成。
                </p>
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
