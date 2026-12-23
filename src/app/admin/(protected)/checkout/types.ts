export type PaymentMethod = "cash" | "line_pay" | "transfer" | "card";

export type CheckoutItemKind = "service" | "product" | "manual";

export const PAYMENT_METHODS: PaymentMethod[] = [
  "cash",
  "line_pay",
  "transfer",
  "card",
];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "現金",
  line_pay: "LINE Pay",
  transfer: "轉帳",
  card: "刷卡",
};

export const ITEM_KIND_LABELS: Record<CheckoutItemKind, string> = {
  service: "服務",
  product: "商品",
  manual: "手動",
};

export type CheckoutItemInput = {
  kind: CheckoutItemKind;
  name: string;
  unitPrice: number;
  quantity: number;
  serviceId?: string | null;
  productId?: string | null;
  staffId?: string | null;
  commissionCategory?: string | null;
};

export type CheckoutPaymentInput = {
  method: PaymentMethod;
  amount: number;
};

export type CreateCheckoutInput = {
  appointmentId?: string | null;
  staffId?: string | null;
  items: CheckoutItemInput[];
  discount: number;
  payments: CheckoutPaymentInput[];
  note?: string;
  storedValueDeduction?: number;
  voucherDeduction?: number;
  voucherAllowService?: boolean;
  courseSessionDeduction?: boolean;
  includeAftercare?: boolean;
  peakOverrideStoredValue?: boolean;
  peakOverrideCourseVoucher?: boolean;
  stockOverride?: boolean;
  stockOverrideNote?: string;
  depositOverpayAction?: string | null;
  depositRefundMethod?: string | null;
};

export type CheckoutActionResult =
  | { ok: true; checkoutId: string; date: string }
  | { ok: false; error: string };
