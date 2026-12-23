export type RevenuePeriod = "today" | "week" | "month" | "custom";

export type RevenuePaymentMethod = "cash" | "line_pay" | "transfer" | "card";

export const REVENUE_PAYMENT_METHODS: RevenuePaymentMethod[] = [
  "cash",
  "line_pay",
  "transfer",
  "card",
];

export const REVENUE_PAYMENT_METHOD_LABELS: Record<
  RevenuePaymentMethod,
  string
> = {
  cash: "現金",
  line_pay: "LINE Pay",
  transfer: "轉帳",
  card: "刷卡",
};

export type RevenueSource = "checkout" | "topup" | "course" | "deposit";

export const REVENUE_SOURCE_LABELS: Record<RevenueSource, string> = {
  checkout: "結帳",
  topup: "儲值",
  course: "課程",
  deposit: "定金",
};

export type CashDetailRow = {
  id: string;
  occurredAt: string;
  date: string;
  time: string;
  customerName: string;
  source: RevenueSource;
  methodLabel: string;
  amount: number;
  voided: boolean;
  note?: string | null;
};

export type RevenueDetailRow = {
  id: string;
  occurredAt: string;
  date: string;
  time: string;
  customerName: string;
  staffName: string;
  methodLabel: string;
  note: string;
  amount: number;
  voided: boolean;
};

export type StaffPerformanceRow = {
  staffId: string;
  staffName: string;
  revenue: number;
  serviceCount: number;
  productAmount: number;
};

export type DailyRevenuePoint = {
  date: string;
  label: string;
  revenue: number;
  isMax: boolean;
};

export type TodayCheckoutRow = {
  id: string;
  time: string;
  customerName: string;
  itemsSummary: string;
  total: number;
  voided: boolean;
  source: RevenueSource;
};

export type RevenueReport = {
  period: RevenuePeriod;
  today: string;
  range: { from: string; to: string; days: number };
  generatedAt: string;
  cashInflow: {
    total: number;
    byMethod: {
      method: RevenuePaymentMethod;
      label: string;
      amount: number;
    }[];
    topupAndCourseIncluded: number;
    detail: CashDetailRow[];
  };
  actualRevenue: {
    total: number;
    service: number;
    product: number;
    hasCompleted: boolean;
    detail: RevenueDetailRow[];
  };
  unspentBalance: {
    storedValue: number;
    productVoucher: number;
    depositCredit: number;
    total: number;
    course: {
      totalSessions: number;
      purchased: number;
      gifted: number;
      opening: number;
    };
  };
  staff: StaffPerformanceRow[];
  daily: DailyRevenuePoint[];
  todayCheckouts: TodayCheckoutRow[];
  empty: boolean;
};
