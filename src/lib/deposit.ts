import { isoToTaipeiParts } from "./calendar";

export const DEPOSIT_STATUSES = [
  "none",
  "pending",
  "submitted",
  "confirmed",
  "waived",
  "expired",
  "refunded",
  "forfeited",
] as const;

export type DepositStatus = (typeof DEPOSIT_STATUSES)[number];

export const DEPOSIT_STATUS_LABELS: Record<DepositStatus, string> = {
  none: "無訂金",
  pending: "待匯款",
  submitted: "待核對",
  confirmed: "已確認",
  waived: "免付訂金",
  expired: "已逾期取消",
  refunded: "已退款",
  forfeited: "已沒收",
};

export function normalizeDepositStatus(value: unknown): DepositStatus {
  return typeof value === "string" &&
    (DEPOSIT_STATUSES as readonly string[]).includes(value)
    ? (value as DepositStatus)
    : "none";
}

export type PeakDepositConfig = {
  peakMode: boolean;
  peakStartDate: string;
  peakEndDate: string;
  depositAmount: number;
  dueHours: number;
  waiveMembers: boolean;
};

export function isPeakDate(
  config: Pick<
    PeakDepositConfig,
    "peakMode" | "peakStartDate" | "peakEndDate"
  >,
  dateStr: string,
): boolean {
  if (!config.peakMode || !config.peakStartDate || !config.peakEndDate) {
    return false;
  }
  return dateStr >= config.peakStartDate && dateStr <= config.peakEndDate;
}

export function peakDepositNotice(amount: number, dueHours: number): string {
  return `旺季期間需付訂金 NT$${amount.toLocaleString("zh-TW")}，${dueHours} 小時內匯款，逾時自動取消；訂金到店全額折抵，48 小時前取消全額退還`;
}

export function formatTaipeiDateTime(iso: string): string {
  const parts = isoToTaipeiParts(iso);
  const [, month, day] = parts.date.split("-");
  return `${Number(month)}/${Number(day)} ${parts.time}`;
}

export function isDepositActiveStatus(status: unknown): boolean {
  return ["pending", "submitted", "confirmed"].includes(
    normalizeDepositStatus(status),
  );
}

export function depositStatusTagText(status: unknown): string {
  const normalized = normalizeDepositStatus(status);
  return DEPOSIT_STATUS_LABELS[normalized] ?? "無訂金";
}
