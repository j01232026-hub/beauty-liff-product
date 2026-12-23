"use client";

import { useEffect, useState } from "react";
import styles from "../../pay.module.css";

export type PaymentResultTx = {
  merchantTradeNo: string;
  status: string;
  amount: number;
  isTest: boolean;
  ecpayTradeNo: string | null;
  paymentDate: string | null;
  rtnMsg: string | null;
  failureReason: string | null;
  paidAt: string | null;
};

type PaymentResultClientProps = {
  appointmentId: string;
  initialTx: PaymentResultTx;
};

function formatAmount(amount: number): string {
  return `NT$${amount.toLocaleString("zh-TW")}`;
}

const POLL_INTERVAL_MS = 2000;
const MAX_POLLS = 15;

export default function PaymentResultClient({
  appointmentId,
  initialTx,
}: PaymentResultClientProps) {
  const [tx, setTx] = useState(initialTx);
  const [timedOut, setTimedOut] = useState(false);
  const [pollRound, setPollRound] = useState(0);

  const isProcessingStatus =
    tx.status === "pending" || tx.status === "processing";

  useEffect(() => {
    if (!isProcessingStatus) return;
    let cancelled = false;
    let pollCount = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      pollCount += 1;
      try {
        const res = await fetch(
          `/api/payments/ecpay/status?tx=${encodeURIComponent(
            tx.merchantTradeNo,
          )}&appointmentId=${encodeURIComponent(appointmentId)}`,
          { cache: "no-store" },
        );
        if (res.ok) {
          const data = (await res.json()) as {
            ok?: boolean;
            transaction?: {
              status?: string;
              amount?: number;
              isTest?: boolean;
              ecpayTradeNo?: string | null;
              paymentDate?: string | null;
              rtnMsg?: string | null;
              failureReason?: string | null;
              paidAt?: string | null;
            };
          };
          if (!cancelled && data.ok && data.transaction?.status) {
            const nextStatus = data.transaction.status;
            setTx((prev) => ({
              ...prev,
              status: nextStatus,
              amount:
                typeof data.transaction?.amount === "number"
                  ? data.transaction.amount
                  : prev.amount,
              isTest:
                typeof data.transaction?.isTest === "boolean"
                  ? data.transaction.isTest
                  : prev.isTest,
              ecpayTradeNo:
                data.transaction?.ecpayTradeNo ?? prev.ecpayTradeNo,
              paymentDate: data.transaction?.paymentDate ?? prev.paymentDate,
              rtnMsg: data.transaction?.rtnMsg ?? prev.rtnMsg,
              failureReason:
                data.transaction?.failureReason ?? prev.failureReason,
              paidAt: data.transaction?.paidAt ?? prev.paidAt,
            }));
            if (nextStatus !== "pending" && nextStatus !== "processing") {
              return;
            }
          }
        }
      } catch {
        // 忽略單次查詢錯誤，下一輪重試
      }
      if (cancelled) return;
      if (pollCount >= MAX_POLLS) {
        setTimedOut(true);
        return;
      }
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    };

    timer = setTimeout(poll, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [appointmentId, isProcessingStatus, pollRound, tx.merchantTradeNo]);

  if (tx.status === "paid") {
    return (
      <section className={styles.resultCard} aria-label="付款成功">
        <div className={styles.checkCircle} aria-hidden="true">
          <svg
            className={styles.checkIcon}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 12.5l4.2 4.2L19 7" />
          </svg>
        </div>
        <h1 className={styles.resultTitle}>付款成功</h1>
        {tx.isTest && (
          <div className={styles.resultBadgeRow}>
            <span className={styles.testBadge} style={{ position: "static" }}>
              測試交易
            </span>
          </div>
        )}
        <div className={styles.detailCard}>
          <div className={styles.detailRow}>
            <span className={styles.detailLabel}>金額</span>
            <span className={styles.detailValue}>
              {formatAmount(tx.amount)}
            </span>
          </div>
          <div className={styles.detailRow}>
            <span className={styles.detailLabel}>訂單編號</span>
            <span className={styles.detailValue}>{tx.merchantTradeNo}</span>
          </div>
          <div className={styles.detailRow}>
            <span className={styles.detailLabel}>綠界交易編號</span>
            <span className={styles.detailValue}>
              {tx.ecpayTradeNo || "—"}
            </span>
          </div>
          <div className={styles.detailRow}>
            <span className={styles.detailLabel}>狀態</span>
            <span className={styles.detailValue}>已付款</span>
          </div>
        </div>
        <div className={styles.actionStack}>
          <a href="/my-bookings" className={styles.primaryButton}>
            查看我的預約
          </a>
        </div>
      </section>
    );
  }

  if (isProcessingStatus && !timedOut) {
    return (
      <section className={styles.resultCard} aria-label="付款處理中">
        <div className={styles.spinner} aria-hidden="true" />
        <h1 className={styles.resultTitle}>確認中，請稍候</h1>
        <p className={styles.resultSubtitle}>
          正在確認綠界付款結果，最慢約 30 秒，請不要關閉頁面。
        </p>
        <div className={styles.detailCard}>
          <div className={styles.detailRow}>
            <span className={styles.detailLabel}>金額</span>
            <span className={styles.detailValue}>
              {formatAmount(tx.amount)}
            </span>
          </div>
          <div className={styles.detailRow}>
            <span className={styles.detailLabel}>訂單編號</span>
            <span className={styles.detailValue}>{tx.merchantTradeNo}</span>
          </div>
        </div>
      </section>
    );
  }

  const failureMessage =
    tx.status === "amount_mismatch"
      ? "付款金額與訂單金額不一致，系統未更新付款狀態，請聯絡店家協助處理。"
      : tx.failureReason ||
        tx.rtnMsg ||
        (tx.status === "cancelled"
          ? "付款已取消，訂單尚未付款。"
          : timedOut
            ? "尚未收到綠界付款結果；若已扣款，請稍後重新查詢或聯絡店家。"
            : "付款未完成，訂單尚未付款。");

  return (
    <section className={styles.resultCard} aria-label="尚未付款">
      <div className={styles.failCircle} aria-hidden="true">
        ×
      </div>
      <h1 className={styles.resultTitle}>尚未付款</h1>
      <p className={styles.resultSubtitle}>{failureMessage}</p>
      <div className={styles.detailCard}>
        <div className={styles.detailRow}>
          <span className={styles.detailLabel}>金額</span>
          <span className={styles.detailValue}>
            {formatAmount(tx.amount)}
          </span>
        </div>
        <div className={styles.detailRow}>
          <span className={styles.detailLabel}>訂單編號</span>
          <span className={styles.detailValue}>{tx.merchantTradeNo}</span>
        </div>
        <div className={styles.detailRow}>
          <span className={styles.detailLabel}>狀態</span>
          <span className={styles.detailValue}>尚未付款</span>
        </div>
      </div>
      <div className={styles.actionStack}>
        <a
          href={`/pay/${appointmentId}`}
          className={styles.primaryButton}
        >
          重新付款
        </a>
        {timedOut && (
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => {
              setTimedOut(false);
              setPollRound((prev) => prev + 1);
            }}
          >
            重新查詢付款狀態
          </button>
        )}
        <a href="/my-bookings" className={styles.secondaryButton}>
          查看我的預約
        </a>
      </div>
    </section>
  );
}
