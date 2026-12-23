"use client";

import { useState, type FormEvent } from "react";
import styles from "../pay.module.css";

type PayMethod = "cash" | "line_pay" | "credit";

type PayMethodFormProps = {
  appointmentId: string;
  amount: number;
  creditEnabled: boolean;
  ecpayMode: "test" | "prod";
};

function formatAmount(amount: number): string {
  return `NT$${amount.toLocaleString("zh-TW")}`;
}

export default function PayMethodForm({
  appointmentId,
  amount,
  creditEnabled,
  ecpayMode,
}: PayMethodFormProps) {
  const [method, setMethod] = useState<PayMethod>(
    creditEnabled ? "credit" : "cash",
  );
  const [pending, setPending] = useState(false);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (pending) {
      event.preventDefault();
      return;
    }
    setPending(true);
  };

  const submitLabel =
    method === "credit"
      ? `前往綠界付款 ${formatAmount(amount)}`
      : method === "line_pay"
        ? "確認 LINE Pay 付款方式"
        : "確認到店付款";

  return (
    <form
      method="POST"
      action="/api/payments/ecpay/checkout"
      onSubmit={handleSubmit}
    >
      <input type="hidden" name="appointmentId" value={appointmentId} />
      <div className={styles.methodList} role="radiogroup" aria-label="付款方式">
        <label
          className={`${styles.methodCard} ${
            method === "cash" ? styles.methodCardActive : ""
          }`}
        >
          <input
            className={styles.radioInput}
            type="radio"
            name="paymentMethod"
            value="cash"
            checked={method === "cash"}
            onChange={() => setMethod("cash")}
          />
          <span className={styles.radioCircle} aria-hidden="true">
            {method === "cash" && <span className={styles.radioDot} />}
          </span>
          <span className={styles.methodBody}>
            <span className={styles.methodTitle}>現金到店付</span>
            <span className={styles.methodDesc}>預約當天現場付款</span>
          </span>
        </label>

        <label
          className={`${styles.methodCard} ${
            method === "line_pay" ? styles.methodCardActive : ""
          }`}
        >
          <input
            className={styles.radioInput}
            type="radio"
            name="paymentMethod"
            value="line_pay"
            checked={method === "line_pay"}
            onChange={() => setMethod("line_pay")}
          />
          <span className={styles.radioCircle} aria-hidden="true">
            {method === "line_pay" && <span className={styles.radioDot} />}
          </span>
          <span className={styles.methodBody}>
            <span className={styles.methodTitle}>LINE Pay</span>
            <span className={styles.methodDesc}>掃店家 QR Code 付款</span>
          </span>
        </label>

        {creditEnabled && (
          <label
            className={`${styles.methodCard} ${
              method === "credit" ? styles.methodCardActive : ""
            }`}
          >
            <input
              className={styles.radioInput}
              type="radio"
              name="paymentMethod"
              value="credit"
              checked={method === "credit"}
              onChange={() => setMethod("credit")}
            />
            <span className={styles.radioCircle} aria-hidden="true">
              {method === "credit" && <span className={styles.radioDot} />}
            </span>
            <span className={styles.methodBody}>
              <span className={styles.methodTitle}>信用卡（綠界）</span>
              <span className={styles.methodDesc}>跳轉綠界安全付款頁</span>
            </span>
            {ecpayMode === "test" && (
              <span className={styles.testBadge}>測試模式</span>
            )}
          </label>
        )}
      </div>

      <button
        type="submit"
        className={styles.payButton}
        style={{ marginTop: "20px" }}
        disabled={pending}
        aria-busy={pending}
      >
        {pending ? "前往付款中…" : submitLabel}
      </button>
      <p className={styles.feeNote} style={{ marginTop: "12px" }}>
        手續費由店家負擔，不向客人加收
      </p>
    </form>
  );
}
