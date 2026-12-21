"use client";

import { useRef, useState, type FormEvent } from "react";
import { createCheckoutAction } from "./actions";
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  type CheckoutItemInput,
  type CheckoutPaymentInput,
  type PaymentMethod,
} from "./types";
import styles from "./checkout.module.css";

export type CheckoutInitialItem = {
  kind: CheckoutItemInput["kind"];
  name: string;
  unitPrice: string;
  quantity: number;
  serviceId: string | null;
};

type EditableItem = CheckoutInitialItem & { key: string };

type EditablePayment = {
  key: string;
  method: PaymentMethod;
  amount: string;
  // 使用者是否手動改過金額；未改過者自動跟隨應付／尚差金額
  manual: boolean;
};

type CheckoutFormProps = {
  mode: "appointment" | "walkin";
  appointment?: {
    id: string;
    customerName: string;
    serviceName: string;
    staffName: string;
    timeLabel: string;
  } | null;
  staffOptions: { id: string; name: string }[];
  initialStaffId: string;
  initialItems: CheckoutInitialItem[];
  initialNote?: string;
};

function digitsOnly(value: string): string {
  return value.replace(/\D/g, "").slice(0, 7);
}

function parseAmount(value: string): number {
  if (!value) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function formatMoney(value: number): string {
  return `NT$ ${value.toLocaleString("zh-TW")}`;
}

export default function CheckoutForm({
  mode,
  appointment,
  staffOptions,
  initialStaffId,
  initialItems,
  initialNote = "",
}: CheckoutFormProps) {
  const [staffId, setStaffId] = useState(initialStaffId);
  const [items, setItems] = useState<EditableItem[]>(() =>
    initialItems.map((item, index) => ({ ...item, key: `item-${index}` })),
  );
  const [discount, setDiscount] = useState("");
  const [payments, setPayments] = useState<EditablePayment[]>([
    { key: "pay-0", method: "cash", amount: "", manual: false },
  ]);
  const [note, setNote] = useState(initialNote);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const itemKeyRef = useRef(initialItems.length);
  const paymentKeyRef = useRef(1);
  const submittingRef = useRef(false);

  const subtotal = items.reduce(
    (sum, item) => sum + parseAmount(item.unitPrice) * item.quantity,
    0,
  );
  const discountValue = parseAmount(discount);
  const discountExceeds = discountValue > subtotal;
  const total = Math.max(0, subtotal - discountValue);

  // 未手動改過金額的付款列自動跟隨：第一筆帶入應付總額，新增付款列帶入尚差金額
  const manualPaid = payments.reduce(
    (sum, payment) =>
      payment.manual ? sum + parseAmount(payment.amount) : sum,
    0,
  );
  const autoRemaining = Math.max(0, total - manualPaid);
  const firstAutoIndex = payments.findIndex((payment) => !payment.manual);
  const resolvedPaymentAmounts = payments.map((payment, index) => {
    if (payment.manual) return parseAmount(payment.amount);
    return index === firstAutoIndex ? autoRemaining : 0;
  });
  const paid = resolvedPaymentAmounts.reduce((sum, amount) => sum + amount, 0);
  const diff = total - paid;

  const addItem = () => {
    const key = `item-${itemKeyRef.current}`;
    itemKeyRef.current += 1;
    setItems((current) => [
      ...current,
      { key, kind: "manual", name: "", unitPrice: "", quantity: 1, serviceId: null },
    ]);
  };

  const updateItem = (
    key: string,
    patch: Partial<Pick<EditableItem, "name" | "unitPrice">>,
  ) => {
    setItems((current) =>
      current.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
  };

  const removeItem = (key: string) => {
    setItems((current) =>
      current.length <= 1 ? current : current.filter((item) => item.key !== key),
    );
  };

  const addPayment = () => {
    const key = `pay-${paymentKeyRef.current}`;
    paymentKeyRef.current += 1;
    setPayments((current) => [
      ...current,
      { key, method: "cash", amount: "", manual: false },
    ]);
  };

  const updatePayment = (
    key: string,
    patch: Partial<Pick<EditablePayment, "method">>,
  ) => {
    setPayments((current) =>
      current.map((payment) =>
        payment.key === key ? { ...payment, ...patch } : payment,
      ),
    );
  };

  const setPaymentAmount = (key: string, value: string) => {
    const amount = digitsOnly(value);
    setPayments((current) =>
      current.map((payment) =>
        payment.key === key ? { ...payment, amount, manual: true } : payment,
      ),
    );
  };

  const removePayment = (key: string) => {
    setPayments((current) =>
      current.length <= 1
        ? current
        : current.filter((payment) => payment.key !== key),
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);

    if (mode === "walkin" && !staffId) {
      setError("請選擇美容師。");
      return;
    }
    if (items.length === 0) {
      setError("請至少新增一個結帳項目。");
      return;
    }
    for (let index = 0; index < items.length; index += 1) {
      if (!items[index].name.trim()) {
        setError(`第 ${index + 1} 個項目請填寫名稱。`);
        return;
      }
    }
    if (discountExceeds) {
      setError("折扣金額不可超過小計。");
      return;
    }

    const itemPayload: CheckoutItemInput[] = items.map((item) => ({
      kind: item.kind,
      name: item.name.trim(),
      unitPrice: parseAmount(item.unitPrice),
      quantity: item.quantity,
      serviceId: item.serviceId,
    }));

    const paymentPayload: CheckoutPaymentInput[] = payments
      .map((payment, index) => ({
        method: payment.method,
        amount: resolvedPaymentAmounts[index] ?? 0,
      }))
      .filter((payment) => payment.amount > 0);

    if (paid !== total) {
      setError(
        diff > 0
          ? `付款合計 ${formatMoney(paid)}，尚差 ${formatMoney(diff)}（應付 ${formatMoney(total)}）。`
          : `付款合計 ${formatMoney(paid)}，超出應付 ${formatMoney(-diff)}（應付 ${formatMoney(total)}）。`,
      );
      return;
    }

    submittingRef.current = true;
    setPending(true);
    let result;
    try {
      result = await createCheckoutAction({
        appointmentId: mode === "appointment" ? appointment?.id ?? null : null,
        staffId: mode === "walkin" ? staffId : null,
        items: itemPayload,
        discount: discountValue,
        payments: paymentPayload,
        note: note.trim(),
      });
    } catch {
      submittingRef.current = false;
      setPending(false);
      setError("送出失敗，請檢查網路後再試。");
      return;
    }
    setPending(false);

    if (!result.ok) {
      submittingRef.current = false;
      setError(result.error);
      return;
    }

    const query = new URLSearchParams({
      date: result.date,
      notice: "已完成結帳。",
    });
    // 整頁導覽：確保每日對帳頁取得最新結帳資料
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/admin/reports/daily?${query.toString()}`);
  };

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      <header className={styles.header}>
        {/* 原生連結：確保返回時取得最新資料 */}
        <a
          href={mode === "appointment" ? "/admin/calendar" : "/admin/reports/daily"}
          className={styles.backLink}
        >
          ‹ {mode === "appointment" ? "返回行事曆" : "返回每日對帳"}
        </a>
        <h1 className={styles.title}>
          {mode === "appointment" ? "結帳" : "快速結帳"}
        </h1>
        <p className={styles.subtitle}>
          {mode === "appointment"
            ? "確認項目與金額、選擇付款方式後完成結帳。"
            : "散客結帳：新增項目、選擇美容師並完成付款。"}
        </p>
      </header>

      {mode === "appointment" && appointment && (
        <section className={styles.infoCard} aria-label="預約資訊">
          <p className={styles.infoTitle}>
            {appointment.customerName}・{appointment.serviceName}
          </p>
          <p className={styles.infoText}>
            {appointment.timeLabel}・{appointment.staffName}
          </p>
        </section>
      )}

      {mode === "walkin" && (
        <label className={styles.field}>
          <span className={styles.fieldLabel}>美容師</span>
          <select
            className={styles.select}
            value={staffId}
            onChange={(event) => setStaffId(event.target.value)}
          >
            {staffOptions.length === 0 && (
              <option value="">目前沒有可選的美容師</option>
            )}
            {staffOptions.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <section className={styles.section} aria-label="結帳項目">
        <h2 className={styles.sectionTitle}>項目</h2>
        <div className={styles.itemList}>
          {items.map((item) => (
            <div key={item.key} className={styles.itemRow}>
              <input
                className={styles.itemNameInput}
                value={item.name}
                onChange={(event) =>
                  updateItem(item.key, { name: event.target.value })
                }
                placeholder="項目名稱"
                aria-label="項目名稱"
                maxLength={120}
              />
              <input
                className={styles.amountInput}
                value={item.unitPrice}
                onChange={(event) =>
                  updateItem(item.key, {
                    unitPrice: digitsOnly(event.target.value),
                  })
                }
                inputMode="numeric"
                pattern="[0-9]*"
                placeholder="0"
                aria-label="單價"
              />
              <button
                type="button"
                className={styles.removeButton}
                onClick={() => removeItem(item.key)}
                disabled={items.length <= 1}
                aria-label="移除項目"
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <button type="button" className={styles.addButton} onClick={addItem}>
          ＋ 新增項目
        </button>
      </section>

      <section className={styles.summaryCard} aria-label="金額結算">
        <div className={styles.summaryRow}>
          <span>小計</span>
          <span className={styles.summaryValue}>{formatMoney(subtotal)}</span>
        </div>
        <div className={styles.summaryRow}>
          <label htmlFor="checkout-discount">折扣金額</label>
          <div className={styles.discountWrap}>
            <span className={styles.currency}>NT$</span>
            <input
              id="checkout-discount"
              className={styles.discountInput}
              value={discount}
              onChange={(event) => setDiscount(digitsOnly(event.target.value))}
              inputMode="numeric"
              pattern="[0-9]*"
              placeholder="0"
            />
          </div>
        </div>
        <div className={styles.totalRow}>
          <span>應付合計</span>
          <span className={styles.totalAmount}>{formatMoney(total)}</span>
        </div>
      </section>

      <section className={styles.section} aria-label="付款方式">
        <h2 className={styles.sectionTitle}>付款方式</h2>
        <div className={styles.paymentList}>
          {payments.map((payment, paymentIndex) => (
            <div key={payment.key} className={styles.paymentCard}>
              <div
                className={styles.methodPills}
                role="group"
                aria-label="付款方式"
              >
                {PAYMENT_METHODS.map((method) => (
                  <button
                    key={method}
                    type="button"
                    aria-pressed={payment.method === method}
                    className={
                      payment.method === method
                        ? styles.methodPillActive
                        : styles.methodPill
                    }
                    onClick={() =>
                      updatePayment(payment.key, { method })
                    }
                  >
                    {PAYMENT_METHOD_LABELS[method]}
                  </button>
                ))}
              </div>
              <div className={styles.paymentBottom}>
                <span className={styles.paymentLabel}>付款金額</span>
                <div className={styles.paymentAmountWrap}>
                  <input
                    className={styles.amountInput}
                    value={
                      payment.manual
                        ? payment.amount
                        : String(resolvedPaymentAmounts[paymentIndex] ?? 0)
                    }
                    onChange={(event) =>
                      setPaymentAmount(payment.key, event.target.value)
                    }
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="0"
                    aria-label={`${PAYMENT_METHOD_LABELS[payment.method]}付款金額`}
                  />
                  {payments.length > 1 && (
                    <button
                      type="button"
                      className={styles.removeButton}
                      onClick={() => removePayment(payment.key)}
                      aria-label="移除付款"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          className={styles.addButton}
          onClick={addPayment}
        >
          ＋ 新增付款
        </button>
        <p
          className={diff === 0 ? styles.paymentOk : styles.paymentDiff}
          role="status"
        >
          已付 {formatMoney(paid)}
          {diff === 0
            ? "・與應付相符"
            : diff > 0
              ? `・尚差 ${formatMoney(diff)}`
              : `・超出應付 ${formatMoney(-diff)}`}
        </p>
      </section>

      <label className={styles.field}>
        <span className={styles.fieldLabel}>備註</span>
        <textarea
          className={styles.textarea}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={2}
          maxLength={500}
          placeholder="例如：散客姓名、特殊說明"
        />
      </label>

      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}

      <div className={styles.fixedBar}>
        <button
          type="submit"
          className={styles.completeButton}
          disabled={pending}
        >
          {pending ? "處理中…" : "完成結帳"}
        </button>
      </div>
    </form>
  );
}
