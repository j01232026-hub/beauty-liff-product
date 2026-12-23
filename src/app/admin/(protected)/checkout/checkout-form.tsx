"use client";

import { useRef, useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import {
  COMMISSION_CATEGORY_KEYS,
  COMMISSION_CATEGORY_LABELS,
  COMMISSION_OTHER_LABEL,
  inferCommissionCategoryFromName,
  type CommissionCategoryKey,
} from "@/lib/commission";
import type { CheckoutProductOption, ProductMode } from "@/lib/products";
import {
  DEPOSIT_OVERPAYMENT_LABELS,
  DEPOSIT_REFUND_METHODS,
  DEPOSIT_REFUND_METHOD_LABELS,
  isDepositOverpaymentDisposition,
  type DepositOverpaymentDisposition,
  type DepositRefundMethod,
} from "@/lib/deposit-overpayment";
import {
  WALLET_ACCOUNTS,
  WALLET_ACCOUNT_LABELS,
  emptyWalletBalances,
  formatTwd,
  type WalletBalances,
} from "@/lib/wallet";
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
  productId?: string | null;
  staffId?: string | null;
  commissionCategory?: CommissionCategoryKey | null;
};

type EditableItem = Omit<CheckoutInitialItem, "commissionCategory"> & {
  key: string;
  staffId: string;
  commissionCategory: CommissionCategoryKey | null;
  commissionCategoryManual: boolean;
};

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
  products?: CheckoutProductOption[];
  productMode?: ProductMode;
  initialNote?: string;
  wallet?: { balances: WalletBalances; error: string | null } | null;
  aftercareDays?: number | null;
  depositDeduction?: number;
  testOnlyDeposit?: boolean;
  creditBalance?: number;
  hasCustomer?: boolean;
  peakRules?: {
    isPeak: boolean;
    allowStoredValue: boolean;
    allowCourseVoucher: boolean;
  } | null;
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
  products = [],
  productMode = "inventory",
  initialNote = "",
  wallet = null,
  aftercareDays = null,
  depositDeduction = 0,
  testOnlyDeposit = false,
  creditBalance = 0,
  hasCustomer = false,
  peakRules = null,
}: CheckoutFormProps) {
  const [staffId, setStaffId] = useState(initialStaffId);
  const [items, setItems] = useState<EditableItem[]>(() =>
    initialItems.map((item, index) => ({
      ...item,
      key: `item-${index}`,
      staffId: item.staffId || initialStaffId,
      commissionCategory:
        item.kind === "manual"
          ? item.commissionCategory ??
            inferCommissionCategoryFromName(item.name)
          : null,
      commissionCategoryManual:
        item.kind === "manual" && Boolean(item.commissionCategory),
    })),
  );
  const [discount, setDiscount] = useState("");
  const [payments, setPayments] = useState<EditablePayment[]>([
    { key: "pay-0", method: "cash", amount: "", manual: false },
  ]);
  const [note, setNote] = useState(initialNote);
  const [storedDeduction, setStoredDeduction] = useState("");
  const [voucherDeduction, setVoucherDeduction] = useState("");
  const [voucherAllowService, setVoucherAllowService] = useState(false);
  const [courseDeduction, setCourseDeduction] = useState(false);
  const [aftercareChoice, setAftercareChoice] = useState<
    "include" | "exclude"
  >("include");
  const [peakOverrideStored, setPeakOverrideStored] = useState(false);
  const [peakOverrideCourseVoucher, setPeakOverrideCourseVoucher] =
    useState(false);
  const [stockOverride, setStockOverride] = useState(false);
  const [stockOverrideNote, setStockOverrideNote] = useState("");
  const [overpayAction, setOverpayAction] = useState<
    DepositOverpaymentDisposition | ""
  >("");
  const [refundMethod, setRefundMethod] =
    useState<DepositRefundMethod>("cash");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const itemKeyRef = useRef(initialItems.length);
  const paymentKeyRef = useRef(1);
  const submittingRef = useRef(false);

  const balances = wallet?.balances ?? emptyWalletBalances();
  const walletReady = Boolean(wallet && !wallet.error);
  const peakStoredBlocked = Boolean(
    peakRules?.isPeak && !peakRules.allowStoredValue,
  );
  const peakCourseVoucherBlocked = Boolean(
    peakRules?.isPeak && !peakRules.allowCourseVoucher,
  );
  const storedAllowed = !peakStoredBlocked || peakOverrideStored;
  const courseVoucherAllowed =
    !peakCourseVoucherBlocked || peakOverrideCourseVoucher;
  const showAftercare =
    mode === "appointment" &&
    walletReady &&
    typeof aftercareDays === "number" &&
    aftercareDays > 0;

  const subtotal = items.reduce(
    (sum, item) => sum + parseAmount(item.unitPrice) * item.quantity,
    0,
  );
  const discountValue = parseAmount(discount);
  const discountExceeds = discountValue > subtotal;
  const afterDiscount = Math.max(0, subtotal - discountValue);

  const serviceSubtotal = items
    .filter((item) => item.kind === "service")
    .reduce((sum, item) => sum + parseAmount(item.unitPrice) * item.quantity, 0);
  const productSubtotal = subtotal - serviceSubtotal;
  const voucherEligible = voucherAllowService ? subtotal : productSubtotal;

  // 先套用已付訂金與未消費訂金抵用，儲值金／商品券只能扣抵扣除訂金後的剩餘
  const depositCap = Math.max(0, depositDeduction);
  const depositApplied = Math.min(depositCap, afterDiscount);
  const overpaidDeposit = Math.max(0, depositCap - afterDiscount);
  const depositCreditApplied = Math.min(
    Math.max(0, creditBalance),
    Math.max(0, afterDiscount - depositApplied),
  );
  const remainingAfterDeposit = Math.max(
    0,
    afterDiscount - depositApplied - depositCreditApplied,
  );
  const walletDeductionDisabled = remainingAfterDeposit <= 0;

  const storedInputValue =
    storedAllowed && !walletDeductionDisabled
      ? parseAmount(storedDeduction)
      : 0;
  const storedUsed = walletReady
    ? Math.min(
        storedInputValue,
        Math.max(0, balances.stored_value),
        remainingAfterDeposit,
      )
    : 0;
  const remainingAfterStored = remainingAfterDeposit - storedUsed;

  const voucherDeductionDisabled =
    !courseVoucherAllowed || walletDeductionDisabled || remainingAfterStored <= 0;
  const voucherInputValue = voucherDeductionDisabled
    ? 0
    : parseAmount(voucherDeduction);
  const voucherUsed = walletReady
    ? Math.min(
        voucherInputValue,
        Math.max(0, balances.product_voucher),
        Math.max(0, voucherEligible),
        Math.max(0, remainingAfterStored),
      )
    : 0;
  const remainingAfterVoucher = remainingAfterStored - voucherUsed;

  const productById = new Map(products.map((product) => [product.id, product]));
  const productQuantities = new Map<string, number>();
  for (const item of items) {
    if (item.kind === "product" && item.productId) {
      productQuantities.set(
        item.productId,
        (productQuantities.get(item.productId) ?? 0) + item.quantity,
      );
    }
  }
  const insufficientProducts =
    productMode === "inventory"
      ? Array.from(productQuantities.entries())
          .map(([productId, quantity]) => {
            const product = productById.get(productId);
            if (!product || quantity <= product.stockQuantity) return null;
            return {
              id: productId,
              name: product.name,
              requested: quantity,
              available: product.stockQuantity,
            };
          })
          .filter(
            (
              entry,
            ): entry is {
              id: string;
              name: string;
              requested: number;
              available: number;
            } => Boolean(entry),
          )
      : [];

  const firstServiceItem = items.find((item) => item.kind === "service") ?? null;
  const serviceItemAmount = firstServiceItem
    ? parseAmount(firstServiceItem.unitPrice) * firstServiceItem.quantity
    : 0;
  const courseDeductionDisabled = walletDeductionDisabled || remainingAfterVoucher <= 0;
  const courseCoverage =
    walletReady &&
    courseVoucherAllowed &&
    courseDeduction &&
    !courseDeductionDisabled &&
    firstServiceItem &&
    balances.course_sessions >= 1
      ? Math.min(serviceItemAmount, Math.max(0, remainingAfterVoucher))
      : 0;
  const total = Math.max(0, remainingAfterVoucher - courseCoverage);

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
      {
        key,
        kind: "manual",
        name: "",
        unitPrice: "",
        quantity: 1,
        serviceId: null,
        staffId,
        commissionCategory: null,
        commissionCategoryManual: false,
      },
    ]);
  };

  const addProductItem = (product: CheckoutProductOption) => {
    setError(null);
    setItems((current) => {
      const existing = current.find(
        (item) => item.kind === "product" && item.productId === product.id,
      );
      if (existing) {
        return current.map((item) =>
          item.key === existing.key
            ? { ...item, quantity: Math.min(999, item.quantity + 1) }
            : item,
        );
      }
      const key = `item-${itemKeyRef.current}`;
      itemKeyRef.current += 1;
      return [
        ...current,
        {
          key,
          kind: "product",
          name: product.name,
          unitPrice: String(product.price),
          quantity: 1,
          serviceId: null,
          productId: product.id,
          staffId,
          commissionCategory: null,
          commissionCategoryManual: false,
        },
      ];
    });
  };

  const updateProductQuantity = (key: string, delta: number) => {
    setItems((current) =>
      current.map((item) =>
        item.key === key
          ? {
              ...item,
              quantity: Math.min(999, Math.max(1, item.quantity + delta)),
            }
          : item,
      ),
    );
  };

  const updateItem = (
    key: string,
    patch: Partial<
      Pick<
        EditableItem,
        | "name"
        | "unitPrice"
        | "staffId"
        | "commissionCategory"
        | "commissionCategoryManual"
      >
    >,
  ) => {
    setItems((current) =>
      current.map((item) => {
        if (item.key !== key) return item;
        const next = { ...item, ...patch };
        // 自訂項目依名稱關鍵字只做預選；店家手動改過歸類後不再覆蓋
        if (
          item.kind === "manual" &&
          patch.name !== undefined &&
          !item.commissionCategoryManual
        ) {
          next.commissionCategory = inferCommissionCategoryFromName(
            patch.name,
          );
        }
        return next;
      }),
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
    if (staffOptions.length === 0) {
      setError("目前沒有可選的美容師。");
      return;
    }
    if (items.some((item) => !item.staffId)) {
      setError("請為每個項目選擇施作美容師。");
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
    if (overpaidDeposit > 0) {
      if (!isDepositOverpaymentDisposition(overpayAction)) {
        setError(
          `訂金多付 ${formatMoney(overpaidDeposit)}，請先選擇處理方式（退現金／轉入儲值金／保留下次抵用）才能完成結帳。`,
        );
        return;
      }
      if (overpayAction === "refund" && !DEPOSIT_REFUND_METHODS.includes(refundMethod)) {
        setError("請選擇訂金多付的退款方式（現金／轉帳／LINE Pay）。");
        return;
      }
      if (overpayAction !== "refund" && !hasCustomer) {
        setError(
          "此結帳沒有客人資料，無法轉入儲值金或保留下次抵用，請選擇退現金。",
        );
        return;
      }
    }

    if (walletReady) {
      if (storedInputValue > remainingAfterDeposit) {
        setError(
          `儲值金扣抵不可超過扣除訂金後的剩餘應付金額（最多 ${formatTwd(remainingAfterDeposit)}）。`,
        );
        return;
      }
      if (storedInputValue > balances.stored_value) {
        setError(`儲值金餘額不足（可用 ${formatTwd(balances.stored_value)}）。`);
        return;
      }
      const voucherRemaining = Math.max(0, remainingAfterDeposit - storedUsed);
      if (voucherInputValue > voucherRemaining) {
        setError(
          `商品券扣抵不可超過扣除訂金後的剩餘應付金額（最多 ${formatTwd(voucherRemaining)}）。`,
        );
        return;
      }
      if (voucherInputValue > balances.product_voucher) {
        setError(
          `商品券餘額不足（可用 ${formatTwd(balances.product_voucher)}）。`,
        );
        return;
      }
      if (voucherInputValue > voucherEligible) {
        setError(
          voucherAllowService
            ? `商品券扣抵不可超過項目合計（可扣 ${formatTwd(voucherEligible)}）。`
            : `商品券預設僅能扣抵產品項目（可扣 ${formatTwd(voucherEligible)}）；如需扣服務請勾選例外。`,
        );
        return;
      }
      if (courseVoucherAllowed && courseDeduction && !courseDeductionDisabled) {
        if (!firstServiceItem) {
          setError("沒有可扣堂的服務項目。");
          return;
        }
        if (balances.course_sessions < 1) {
          setError(
            `課程堂數不足（目前 ${balances.course_sessions} 堂）。`,
          );
          return;
        }
        if (remainingAfterVoucher <= 0) {
          setError("應付金額已為 0，不需扣課程堂數。");
          return;
        }
        if (serviceItemAmount <= 0) {
          setError("此服務金額為 0，不需扣課程堂數。");
          return;
        }
      }
    }

    const itemPayload: CheckoutItemInput[] = items.map((item) => ({
      kind: item.kind,
      name: item.name.trim(),
      unitPrice: parseAmount(item.unitPrice),
      quantity: item.quantity,
      serviceId: item.serviceId,
      productId: item.kind === "product" ? item.productId ?? null : null,
      staffId: item.staffId || staffId,
      commissionCategory:
        item.kind === "manual" ? item.commissionCategory : null,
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
        staffId:
          mode === "walkin"
            ? staffId
            : items.find((item) => item.kind === "service")?.staffId ||
              staffId,
        items: itemPayload,
        discount: discountValue,
        payments: paymentPayload,
        note: note.trim(),
        storedValueDeduction: walletReady ? storedInputValue : 0,
        voucherDeduction: walletReady ? voucherInputValue : 0,
        voucherAllowService:
          walletReady && courseVoucherAllowed ? voucherAllowService : false,
        courseSessionDeduction:
          walletReady && courseVoucherAllowed && !courseDeductionDisabled
            ? courseDeduction
            : false,
        includeAftercare: showAftercare && aftercareChoice === "include",
        peakOverrideStoredValue: peakStoredBlocked && peakOverrideStored,
        peakOverrideCourseVoucher:
          peakCourseVoucherBlocked && peakOverrideCourseVoucher,
        stockOverride: insufficientProducts.length > 0 ? stockOverride : false,
        stockOverrideNote: insufficientProducts.length > 0 ? stockOverrideNote : "",
        depositOverpayAction:
          overpaidDeposit > 0 && isDepositOverpaymentDisposition(overpayAction)
            ? overpayAction
            : null,
        depositRefundMethod:
          overpaidDeposit > 0 &&
          overpayAction === "refund" &&
          DEPOSIT_REFUND_METHODS.includes(refundMethod)
            ? refundMethod
            : null,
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
          {mode === "appointment" && appointment
            ? `${appointment.timeLabel}・${appointment.customerName}・${appointment.staffName}`
            : "散客結帳：新增項目、選擇美容師並完成付款。"}
        </p>
      </header>

      {mode === "walkin" && (
        <label className={styles.field}>
          <span className={styles.fieldLabel}>施作美容師</span>
          <select
            className={styles.select}
            value={staffId}
            onChange={(event) => {
              const nextStaffId = event.target.value;
              setStaffId(nextStaffId);
              setItems((current) =>
                current.map((item) => ({ ...item, staffId: nextStaffId })),
              );
            }}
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
      {mode === "appointment" && (
        <p className={styles.attributionHint}>
          施作美容師已依預約指定帶入，可於下方各項目調整；更改歸屬會留下紀錄。
        </p>
      )}

      {wallet && (
        <section className={styles.section} aria-label="客人錢包">
          <h2 className={styles.sectionTitle}>客人錢包</h2>
          <div className={styles.walletGrid}>
            {WALLET_ACCOUNTS.map((account) => (
              <div key={account} className={styles.walletCard}>
                <p className={styles.walletCardLabel}>
                  {WALLET_ACCOUNT_LABELS[account]}
                </p>
                <p className={styles.walletCardNumber}>
                  {wallet.balances[account].toLocaleString("zh-TW")}
                </p>
                <p className={styles.walletCardUnit}>
                  {account === "course_sessions" ? "堂" : "NT$"}
                </p>
              </div>
            ))}
          </div>
          {wallet.error && (
            <p className={styles.walletError} role="alert">
              {wallet.error}
            </p>
          )}
        </section>
      )}

      {products.length > 0 && (
        <section className={styles.section} aria-label="加入商品">
          <h2 className={styles.sectionTitle}>加入商品</h2>
          <p className={styles.productModeHint}>
            {productMode === "simple"
              ? "簡單模式：加入商品只累計售出數量，不扣減庫存。"
              : "選擇商品與數量，金額會併入應收；結帳完成後自動扣減庫存。"}
          </p>
          <div className={styles.productPickerList}>
            {products.map((product) => {
              const inCheckout = productQuantities.get(product.id) ?? 0;
              const soldOut =
                productMode === "inventory" && product.stockQuantity <= 0;
              return (
                <div key={product.id} className={styles.productPickerCard}>
                  <span className={styles.productPickerThumb}>
                    {product.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={product.imageUrl}
                        alt=""
                        className={styles.productPickerImage}
                      />
                    ) : (
                      <span aria-hidden="true">
                        {Array.from(product.name.trim())[0] ?? "商"}
                      </span>
                    )}
                  </span>
                  <span className={styles.productPickerInfo}>
                    <span className={styles.productPickerName}>
                      {product.name}
                    </span>
                    <span
                      className={
                        soldOut
                          ? `${styles.productPickerMeta} ${styles.productPickerMetaDanger}`
                          : styles.productPickerMeta
                      }
                    >
                      {formatMoney(product.price)}・
                      {productMode === "inventory"
                        ? soldOut
                          ? "已售完"
                          : `庫存 ${product.stockQuantity}`
                        : "現貨供應"}
                      {inCheckout > 0 ? `・已加 ${inCheckout}` : ""}
                    </span>
                  </span>
                  <button
                    type="button"
                    className={styles.productAddButton}
                    onClick={() => addProductItem(product)}
                  >
                    ＋ 加入
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className={styles.section} aria-label="結帳項目">
        <h2 className={styles.sectionTitle}>項目</h2>
        <div className={styles.detailCard}>
          <div className={styles.itemList}>
            {items.map((item) => {
              const staffSelect = (
                <label className={styles.itemStaffField}>
                  <span className={styles.itemStaffLabel}>施作美容師</span>
                  <select
                    className={styles.staffSelect}
                    value={item.staffId || staffId}
                    onChange={(event) =>
                      updateItem(item.key, { staffId: event.target.value })
                    }
                    aria-label={`${item.name || "項目"} 施作美容師`}
                  >
                    {staffOptions.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.name}
                      </option>
                    ))}
                  </select>
                </label>
              );
              const categorySelect =
                item.kind === "manual" ? (
                  <label className={styles.itemStaffField}>
                    <span className={styles.itemStaffLabel}>抽成歸類</span>
                    <select
                      className={styles.staffSelect}
                      value={item.commissionCategory ?? ""}
                      onChange={(event) =>
                        updateItem(item.key, {
                          commissionCategory: event.target.value
                            ? (event.target.value as CommissionCategoryKey)
                            : null,
                          commissionCategoryManual: true,
                        })
                      }
                      aria-label={`${item.name || "項目"} 抽成歸類`}
                    >
                      <option value="">{COMMISSION_OTHER_LABEL}</option>
                      {COMMISSION_CATEGORY_KEYS.map((key) => (
                        <option key={key} value={key}>
                          {COMMISSION_CATEGORY_LABELS[key]}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null;
              if (item.kind === "product") {
                return (
                  <div key={item.key} className={styles.itemBlock}>
                    <div className={styles.productItemRow}>
                      <div className={styles.productItemInfo}>
                        <span className={styles.productItemBadge}>商品</span>
                        <p className={styles.productItemName}>{item.name}</p>
                        <p className={styles.productItemPrice}>
                          {formatMoney(parseAmount(item.unitPrice))}
                          {item.quantity > 1 ? ` × ${item.quantity}` : ""}
                        </p>
                      </div>
                      <div className={styles.qtyControl}>
                        <button
                          type="button"
                          className={styles.qtyButton}
                          onClick={() => updateProductQuantity(item.key, -1)}
                          disabled={item.quantity <= 1}
                          aria-label={`減少 ${item.name} 數量`}
                        >
                          −
                        </button>
                        <span className={styles.qtyValue}>{item.quantity}</span>
                        <button
                          type="button"
                          className={styles.qtyButton}
                          onClick={() => updateProductQuantity(item.key, 1)}
                          disabled={item.quantity >= 999}
                          aria-label={`增加 ${item.name} 數量`}
                        >
                          ＋
                        </button>
                      </div>
                      <button
                        type="button"
                        className={styles.removeButton}
                        onClick={() => removeItem(item.key)}
                        disabled={items.length <= 1}
                        aria-label="移除商品"
                      >
                        ×
                      </button>
                    </div>
                    {staffSelect}
                  </div>
                );
              }
              return (
                <div key={item.key} className={styles.itemBlock}>
                  <div className={styles.itemRow}>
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
                  {staffSelect}
                  {categorySelect}
                </div>
              );
            })}
          </div>
          <button type="button" className={styles.addButton} onClick={addItem}>
            ＋ 新增項目
          </button>
        </div>
      </section>

      {insufficientProducts.length > 0 && (
        <section className={styles.stockWarningCard} aria-label="庫存不足提示">
          <p className={styles.stockWarningTitle}>庫存不足</p>
          <p className={styles.stockWarningText}>
            {insufficientProducts
              .map(
                (entry) =>
                  `${entry.name}：需要 ${entry.requested} 件，目前庫存 ${entry.available} 件`,
              )
              .join("；")}
            。可改數量或勾選覆寫後仍完成結帳，覆寫會留下紀錄。
          </p>
          <label className={styles.checkboxRow}>
            <input
              type="checkbox"
              className={styles.checkbox}
              checked={stockOverride}
              onChange={(event) => setStockOverride(event.target.checked)}
            />
            <span>庫存不足，仍要覆寫結帳（將留下覆寫紀錄）</span>
          </label>
          {stockOverride && (
            <input
              className={styles.stockOverrideInput}
              value={stockOverrideNote}
              onChange={(event) => setStockOverrideNote(event.target.value)}
              maxLength={200}
              placeholder="覆寫原因（選填），例如：客人已預訂補貨"
              aria-label="庫存覆寫原因"
            />
          )}
        </section>
      )}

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
        {depositDeduction > 0 && (
          <div className={styles.summaryRow}>
            <span>已付訂金</span>
            <span className={`${styles.summaryValue} ${styles.deductionValue}`}>
              -{formatMoney(depositApplied)}
            </span>
          </div>
        )}
        {testOnlyDeposit && (
          <p className={styles.depositTestNote}>
            此預約的訂金為綠界測試交易，不計入結帳抵扣。
          </p>
        )}
        {creditBalance > 0 && (
          <div className={styles.summaryRow}>
            <span>
              未消費訂金餘額
              <span className={styles.walletHint}>
                餘額 {formatTwd(creditBalance)}
                {depositCreditApplied === 0 ? "・本次未抵用" : "・自動帶入抵用"}
              </span>
            </span>
            <span className={`${styles.summaryValue} ${styles.deductionValue}`}>
              -{formatMoney(depositCreditApplied)}
            </span>
          </div>
        )}
        {walletReady && (
          <>
            <div
              className={
                storedAllowed && !walletDeductionDisabled
                  ? styles.summaryRow
                  : `${styles.summaryRow} ${styles.summaryRowBlocked}`
              }
            >
              <span>
                儲值金扣抵
                <span className={styles.walletHint}>
                  餘額 {formatTwd(balances.stored_value)}
                  {walletDeductionDisabled
                    ? "・訂金已足額，本次扣抵自動歸 0 並停用"
                    : ""}
                </span>
              </span>
              <div className={`${styles.discountWrap} ${styles.deductionWrap}`}>
                <span className={styles.deductionSign} aria-hidden="true">
                  −
                </span>
                <span className={styles.currency}>NT$</span>
                <input
                  id="checkout-stored"
                  className={styles.discountInput}
                  value={
                    !storedAllowed
                      ? ""
                      : walletDeductionDisabled
                        ? "0"
                        : storedDeduction
                  }
                  onChange={(event) =>
                    setStoredDeduction(digitsOnly(event.target.value))
                  }
                  disabled={!storedAllowed || walletDeductionDisabled}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  placeholder="0"
                  aria-label="儲值金扣抵"
                />
              </div>
            </div>
            {peakStoredBlocked && (
              <>
                <p className={styles.peakPausedNote}>
                  旺季期間儲值金暫停使用
                </p>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    className={styles.checkbox}
                    checked={peakOverrideStored}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setPeakOverrideStored(checked);
                      if (!checked) setStoredDeduction("");
                    }}
                  />
                  <span>手動覆寫：旺季期間允許使用儲值金（將記錄覆寫）</span>
                </label>
              </>
            )}
            <div
              className={
                !voucherDeductionDisabled
                  ? styles.summaryRow
                  : `${styles.summaryRow} ${styles.summaryRowBlocked}`
              }
            >
              <span>
                商品券扣抵
                <span className={styles.walletHint}>
                  餘額 {formatTwd(balances.product_voucher)}
                  {!courseVoucherAllowed
                    ? ""
                    : walletDeductionDisabled
                      ? "・訂金已足額，本次扣抵自動歸 0 並停用"
                      : remainingAfterStored <= 0
                        ? "・本次無可扣抵剩餘，自動歸 0 並停用"
                        : ""}
                </span>
              </span>
              <div className={`${styles.discountWrap} ${styles.deductionWrap}`}>
                <span className={styles.deductionSign} aria-hidden="true">
                  −
                </span>
                <span className={styles.currency}>NT$</span>
                <input
                  id="checkout-voucher"
                  className={styles.discountInput}
                  value={
                    !courseVoucherAllowed
                      ? ""
                      : voucherDeductionDisabled
                        ? "0"
                        : voucherDeduction
                  }
                  onChange={(event) =>
                    setVoucherDeduction(digitsOnly(event.target.value))
                  }
                  disabled={voucherDeductionDisabled}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  placeholder="0"
                  aria-label="商品券扣抵"
                />
              </div>
            </div>
            {peakCourseVoucherBlocked && (
              <>
                <p className={styles.peakPausedNote}>
                  旺季期間課程/商品券暫停使用
                </p>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    className={styles.checkbox}
                    checked={peakOverrideCourseVoucher}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setPeakOverrideCourseVoucher(checked);
                      if (!checked) {
                        setVoucherDeduction("");
                        setVoucherAllowService(false);
                        setCourseDeduction(false);
                      }
                    }}
                  />
                  <span>手動覆寫：旺季期間允許使用課程堂數／商品券（將記錄覆寫）</span>
                </label>
              </>
            )}
            {serviceSubtotal > 0 && (
              <label
                className={
                  courseVoucherAllowed
                    ? styles.checkboxRow
                    : `${styles.checkboxRow} ${styles.checkboxRowDisabled}`
                }
              >
                <input
                  type="checkbox"
                  className={styles.checkbox}
                  checked={voucherAllowService}
                  onChange={(event) =>
                    setVoucherAllowService(event.target.checked)
                  }
                  disabled={!courseVoucherAllowed}
                />
                <span>例外：商品券可扣服務項目（預設僅扣產品）</span>
              </label>
            )}
            {firstServiceItem && (
              <label
                className={
                  courseVoucherAllowed && !courseDeductionDisabled
                    ? styles.checkboxRow
                    : `${styles.checkboxRow} ${styles.checkboxRowDisabled}`
                }
              >
                <input
                  type="checkbox"
                  className={styles.checkbox}
                  checked={courseDeduction && !courseDeductionDisabled}
                  onChange={(event) => setCourseDeduction(event.target.checked)}
                  disabled={!courseVoucherAllowed || courseDeductionDisabled}
                />
                <span>
                  扣課程 1 堂（餘額 {balances.course_sessions} 堂
                  {courseCoverage > 0
                    ? `，折抵 ${formatTwd(courseCoverage)}`
                    : ""}
                  ）
                </span>
              </label>
            )}
          </>
        )}
        {courseCoverage > 0 && (
          <div className={styles.summaryRow}>
            <span>課程扣抵</span>
            <span className={`${styles.summaryValue} ${styles.deductionValue}`}>
              -{formatMoney(courseCoverage)}
            </span>
          </div>
        )}
        <div className={styles.totalRow}>
          <span>應付合計</span>
          <span className={styles.totalAmount}>{formatMoney(total)}</span>
        </div>
      </section>

      {overpaidDeposit > 0 && (
        <section className={styles.overpayCard} aria-label="訂金多付處理">
          <div className={styles.overpayHead}>
            <h2 className={styles.overpayTitle}>
              訂金多付 {formatMoney(overpaidDeposit)}
            </h2>
            <p className={styles.overpayText}>
              已付訂金大於應付合計（折扣與扣抵後），請必選一項處理方式才能完成結帳。
            </p>
          </div>
          <div
            className={styles.overpayOptions}
            role="radiogroup"
            aria-label="訂金多付處理方式"
          >
            <label
              className={
                overpayAction === "refund"
                  ? `${styles.overpayOption} ${styles.overpayOptionActive}`
                  : styles.overpayOption
              }
            >
              <input
                type="radio"
                name="depositOverpayAction"
                value="refund"
                className={styles.overpayRadio}
                checked={overpayAction === "refund"}
                onChange={() => setOverpayAction("refund")}
              />
              <span className={styles.overpayOptionBody}>
                <span className={styles.overpayOptionTitle}>
                  {DEPOSIT_OVERPAYMENT_LABELS.refund}
                </span>
                <span className={styles.overpayOptionDesc}>
                  記錄退款方式（現金／轉帳／LINE Pay），金額預填多付額
                </span>
              </span>
            </label>
            <label
              className={
                !hasCustomer
                  ? styles.overpayOptionDisabled
                  : overpayAction === "stored_value"
                    ? `${styles.overpayOption} ${styles.overpayOptionActive}`
                    : styles.overpayOption
              }
            >
              <input
                type="radio"
                name="depositOverpayAction"
                value="stored_value"
                className={styles.overpayRadio}
                checked={overpayAction === "stored_value"}
                disabled={!hasCustomer}
                onChange={() => setOverpayAction("stored_value")}
              />
              <span className={styles.overpayOptionBody}>
                <span className={styles.overpayOptionTitle}>
                  {DEPOSIT_OVERPAYMENT_LABELS.stored_value}
                </span>
                <span className={styles.overpayOptionDesc}>
                  {hasCustomer
                    ? "寫入客人錢包儲值金，流水備註「訂金轉儲值」"
                    : "此結帳沒有客人資料，無法轉入儲值金"}
                </span>
              </span>
            </label>
            <label
              className={
                !hasCustomer
                  ? styles.overpayOptionDisabled
                  : overpayAction === "keep_credit"
                    ? `${styles.overpayOption} ${styles.overpayOptionActive}`
                    : styles.overpayOption
              }
            >
              <input
                type="radio"
                name="depositOverpayAction"
                value="keep_credit"
                className={styles.overpayRadio}
                checked={overpayAction === "keep_credit"}
                disabled={!hasCustomer}
                onChange={() => setOverpayAction("keep_credit")}
              />
              <span className={styles.overpayOptionBody}>
                <span className={styles.overpayOptionTitle}>
                  {DEPOSIT_OVERPAYMENT_LABELS.keep_credit}
                </span>
                <span className={styles.overpayOptionDesc}>
                  {hasCustomer
                    ? "建立未消費訂金餘額，下次客人結帳自動帶入抵用"
                    : "此結帳沒有客人資料，無法保留抵用"}
                </span>
              </span>
            </label>
          </div>

          {overpayAction === "refund" && (
            <div className={styles.overpayDetail}>
              <div className={styles.overpayField}>
                <span className={styles.overpayFieldLabel}>退款方式</span>
                <div
                  className={`${styles.methodPills} ${styles.overpayMethodPills}`}
                  role="group"
                  aria-label="退款方式"
                >
                  {DEPOSIT_REFUND_METHODS.map((method) => (
                    <button
                      key={method}
                      type="button"
                      aria-pressed={refundMethod === method}
                      className={
                        refundMethod === method
                          ? styles.methodPillActive
                          : styles.methodPill
                      }
                      onClick={() => setRefundMethod(method)}
                    >
                      {DEPOSIT_REFUND_METHOD_LABELS[method]}
                    </button>
                  ))}
                </div>
              </div>
              <label className={styles.overpayAmountField}>
                <span className={styles.overpayFieldLabel}>退款金額</span>
                <div className={styles.overpayAmountWrap}>
                  <span className={styles.overpayCurrency}>NT$</span>
                  <input
                    className={styles.overpayAmountInput}
                    value={String(overpaidDeposit)}
                    readOnly
                    inputMode="numeric"
                    aria-label="退款金額"
                  />
                </div>
              </label>
              <p className={styles.overpayHint}>
                金額已預填多付額；退款將於現金流入報表以負數沖回。
              </p>
            </div>
          )}
          {overpayAction === "stored_value" && (
            <p className={styles.overpayHint}>
              完成結帳後將寫入客人儲值金 {formatMoney(overpaidDeposit)}
              ，流水備註「訂金轉儲值」，並計入未消費餘額。
            </p>
          )}
          {overpayAction === "keep_credit" && (
            <p className={styles.overpayHint}>
              完成結帳後將建立未消費訂金 {formatMoney(overpaidDeposit)}
              ，下次結帳自動帶入抵用。
            </p>
          )}
          <p className={styles.overpayOperator}>操作者：管理員</p>
        </section>
      )}

      <section
        className={`${styles.section} ${styles.paymentSection}`}
        aria-label="付款方式"
      >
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

      {showAftercare && (
        <section className={styles.aftercareCard} aria-label="售後服務">
          <div className={styles.aftercareHeader}>
            <div className={styles.aftercareInfo}>
              <h2 className={styles.aftercareTitle}>含免費補</h2>
              <p className={styles.aftercareText}>
                此服務含 {aftercareDays} 天售後（免費補色），是否提供給客人？
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={aftercareChoice === "include"}
              aria-label="含免費補"
              className={
                aftercareChoice === "include"
                  ? styles.switchOn
                  : styles.switchOff
              }
              onClick={() =>
                setAftercareChoice(
                  aftercareChoice === "include" ? "exclude" : "include",
                )
              }
            >
              <span className={styles.switchThumb} />
            </button>
          </div>
          <div className={styles.aftercareOptions} role="group" aria-label="是否含免費補">
            <button
              type="button"
              aria-pressed={aftercareChoice === "exclude"}
              className={
                aftercareChoice === "exclude"
                  ? styles.aftercareExcludeActive
                  : styles.aftercareExclude
              }
              onClick={() => setAftercareChoice("exclude")}
            >
              不含（折價或單次）
            </button>
          </div>
        </section>
      )}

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
        <BusyButton
          type="submit"
          className={styles.completeButton}
          busy={pending}
        >
          {`完成結帳 · 應收 ${formatMoney(total)}`}
        </BusyButton>
      </div>
    </form>
  );
}
