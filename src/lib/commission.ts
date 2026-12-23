import { parseDateString } from "./calendar";

export type CommissionCategoryKey =
  | "wax"
  | "embroidery"
  | "lash"
  | "nail"
  | "skincare"
  | "product";

export const COMMISSION_CATEGORY_KEYS: CommissionCategoryKey[] = [
  "wax",
  "embroidery",
  "lash",
  "nail",
  "skincare",
  "product",
];

export const COMMISSION_CATEGORY_LABELS: Record<CommissionCategoryKey, string> = {
  wax: "熱蠟美肌",
  embroidery: "半永久紋繡",
  lash: "美睫",
  nail: "美甲",
  skincare: "美容護膚",
  product: "商品",
};

export type CommissionReportCategoryKey = CommissionCategoryKey | "other";
export const COMMISSION_OTHER_LABEL = "其他／預設";
export const COMMISSION_REPORT_CATEGORY_KEYS: CommissionReportCategoryKey[] = [
  ...COMMISSION_CATEGORY_KEYS,
  "other",
];
export const COMMISSION_REPORT_CATEGORY_LABELS: Record<
  CommissionReportCategoryKey,
  string
> = {
  ...COMMISSION_CATEGORY_LABELS,
  other: COMMISSION_OTHER_LABEL,
};

export function commissionCategoryLabel(
  key: CommissionCategoryKey | string | null | undefined,
): string {
  return isCommissionCategoryKey(key)
    ? COMMISSION_CATEGORY_LABELS[key]
    : COMMISSION_OTHER_LABEL;
}

export const DEFAULT_COMMISSION_RATE = 30;
export const MAX_COMMISSION_RANGE_DAYS = 366;

export const COMMISSION_MIGRATION_HINT =
  "資料庫尚未套用抽成 migration，請先執行 supabase/migrations/20261223_0026_commissions.sql。";

export const STAFF_LOG_SOURCE_LABELS: Record<string, string> = {
  appointment_default: "預約指定帶入",
  checkout_change: "結帳更改歸屬",
  walkin: "散客結帳",
  owner_fallback: "無指定歸店主",
};

export function isCommissionCategoryKey(
  value: unknown,
): value is CommissionCategoryKey {
  return (
    typeof value === "string" &&
    (COMMISSION_CATEGORY_KEYS as string[]).includes(value)
  );
}

export function isValidCommissionRate(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 100
  );
}

export function normalizeCommissionRate(
  value: unknown,
  fallback = DEFAULT_COMMISSION_RATE,
): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return isValidCommissionRate(parsed) ? parsed : fallback;
}

export function categoryKeyFromRootName(
  name: string | null | undefined,
): CommissionCategoryKey | null {
  const text = String(name ?? "").trim();
  if (!text) return null;
  if (text.includes("熱蠟")) return "wax";
  if (text.includes("紋繡") || text.includes("繡")) return "embroidery";
  if (text.includes("美睫") || text.includes("睫毛")) return "lash";
  if (text.includes("美甲")) return "nail";
  if (text.includes("護膚") || text.includes("美容") || text.includes("保養")) {
    return "skincare";
  }
  if (text.includes("商品")) return "product";
  return null;
}

export function categoryKeyFromItemName(
  name: string,
): CommissionCategoryKey | null {
  const text = name.trim();
  if (!text) return null;
  if (text.startsWith("儲值")) return null;
  if (text.startsWith("課程販售")) return null;
  if (text.includes("美甲") || text.includes("凝膠") || text.includes("卸甲")) {
    return "nail";
  }
  if (text.includes("美睫") || text.includes("睫毛") || text.includes("翹睫")) {
    return "lash";
  }
  if (text.includes("紋繡") || text.includes("霧眉") || text.includes("繡眉")) {
    return "embroidery";
  }
  if (text.includes("熱蠟") || text.includes("除毛")) return "wax";
  if (text.includes("護膚") || text.includes("美容") || text.includes("保養")) {
    return "skincare";
  }
  if (text.includes("商品")) return "product";
  return null;
}

// 僅供結帳畫面預選自訂項目的抽成歸類；店家可自行改選，伺服器以送出的歸類為準
export function inferCommissionCategoryFromName(
  name: string,
): CommissionCategoryKey | null {
  return categoryKeyFromItemName(name);
}

type StaffLike = {
  id: string;
  is_active?: boolean | null;
  permissions?: unknown;
};

function hasManageShops(permissions: unknown): boolean {
  if (!permissions || typeof permissions !== "object") return false;
  const record = permissions as Record<string, unknown>;
  return record.manage_shops === true || record.all === true;
}

// 店主判定：具備店家管理權限者優先，其次建立時間最早的在職人員
export function pickOwnerStaffId(staffList: StaffLike[]): string | null {
  if (staffList.length === 0) return null;
  const active = staffList.filter((staff) => staff.is_active !== false);
  const pool = active.length > 0 ? active : staffList;
  const owner = pool.find((staff) => hasManageShops(staff.permissions));
  return (owner ?? pool[0]).id;
}

export function pickOwnerStaffName(
  staffList: { id: string; display_name?: string | null }[],
  ownerId: string | null,
): string | null {
  if (!ownerId) return null;
  return (
    staffList.find((staff) => staff.id === ownerId)?.display_name ??
    null
  );
}

export function commissionRateForStaffCategory(input: {
  staffId: string | null;
  category: CommissionCategoryKey | null;
  rates: { staff_id: string; category_key: string; rate: number }[];
  defaultRate: number;
}): number {
  if (!input.staffId || !input.category) {
    return normalizeCommissionRate(input.defaultRate);
  }
  const match = input.rates.find(
    (row) =>
      row.staff_id === input.staffId && row.category_key === input.category,
  );
  return match ? normalizeCommissionRate(match.rate) : normalizeCommissionRate(input.defaultRate);
}

export function calcCommissionAmount(base: number, rate: number): number {
  const safeBase = Math.max(0, Math.round(base));
  const safeRate = normalizeCommissionRate(rate);
  return Math.round((safeBase * safeRate) / 100);
}

// 依原價占比分配折扣後淨額，確保總和精準等於業績總額
export function allocateDiscountedAmounts(
  amounts: number[],
  subtotal: number,
  manualDiscount: number,
): number[] {
  if (amounts.length === 0) return [];
  const safeSubtotal = Math.max(0, Math.round(subtotal));
  const netTotal = Math.max(
    0,
    safeSubtotal - Math.max(0, Math.round(manualDiscount)),
  );
  if (safeSubtotal === 0) return amounts.map(() => 0);

  const raw = amounts.map((amount) =>
    safeSubtotal > 0 ? (netTotal * Math.max(0, amount)) / safeSubtotal : 0,
  );
  const floors = raw.map((value) => Math.floor(value));
  let remainder = netTotal - floors.reduce((sum, value) => sum + value, 0);
  if (remainder > 0) {
    const order = raw
      .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
      .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
    for (const entry of order) {
      if (remainder <= 0) break;
      floors[entry.index] += 1;
      remainder -= 1;
    }
  }
  return floors;
}

// 抽成業績：折扣後金額，儲值扣款／商品券照算、定金抵用計入服務；
// 課程堂數換算不計，先自服務項目依序扣掉課程覆蓋金額，不足再由其他項目扣除。
export function allocateCommissionBases(input: {
  items: { amount: number; kind: string }[];
  subtotal: number;
  manualDiscount: number;
  courseCoverage: number;
}): number[] {
  const amounts = input.items.map((item) => Math.max(0, item.amount));
  const bases = allocateDiscountedAmounts(
    amounts,
    input.subtotal,
    input.manualDiscount,
  );
  let coverageLeft = Math.max(0, Math.round(input.courseCoverage));
  if (coverageLeft <= 0) return bases;

  const order: number[] = [];
  input.items.forEach((item, index) => {
    if (item.kind === "service") order.push(index);
  });
  input.items.forEach((item, index) => {
    if (item.kind !== "service") order.push(index);
  });

  for (const index of order) {
    if (coverageLeft <= 0) break;
    const deduct = Math.min(bases[index], coverageLeft);
    bases[index] -= deduct;
    coverageLeft -= deduct;
  }
  return bases;
}

export type CommissionPeriod = "month" | "last_month" | "custom";

export type CommissionRangeResult =
  | { ok: true; from: string; to: string; days: number }
  | { ok: false; error: string };

function formatDateParts(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function dateDiffInclusive(from: string, to: string): number {
  const a = parseDateString(from);
  const b = parseDateString(to);
  if (!a || !b) return 0;
  const start = Date.UTC(a.year, a.month - 1, a.day);
  const end = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((end - start) / 86_400_000) + 1;
}

export function resolveCommissionRange(
  period: CommissionPeriod,
  today: string,
  fromInput?: string | null,
  toInput?: string | null,
): CommissionRangeResult {
  const todayParsed = parseDateString(today);
  if (!todayParsed) {
    return { ok: false, error: "無法判斷今天日期。" };
  }

  if (period === "month") {
    const from = formatDateParts(todayParsed.year, todayParsed.month, 1);
    return { ok: true, from, to: today, days: dateDiffInclusive(from, today) };
  }

  if (period === "last_month") {
    const prevYear = todayParsed.month === 1 ? todayParsed.year - 1 : todayParsed.year;
    const prevMonth = todayParsed.month === 1 ? 12 : todayParsed.month - 1;
    const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
    const from = formatDateParts(prevYear, prevMonth, 1);
    const to = formatDateParts(prevYear, prevMonth, lastDay);
    return { ok: true, from, to, days: dateDiffInclusive(from, to) };
  }

  const fromParsed = fromInput ? parseDateString(fromInput) : null;
  const toParsed = toInput ? parseDateString(toInput) : null;
  if (!fromParsed || !toParsed) {
    return { ok: false, error: "請選擇有效的起訖日期。" };
  }
  if (fromParsed.date > toParsed.date) {
    return { ok: false, error: "迄日不可早於起日。" };
  }
  const days = dateDiffInclusive(fromParsed.date, toParsed.date);
  if (days > MAX_COMMISSION_RANGE_DAYS) {
    return {
      ok: false,
      error: `自訂區間不可超過 ${MAX_COMMISSION_RANGE_DAYS} 天。`,
    };
  }
  return { ok: true, from: fromParsed.date, to: toParsed.date, days };
}
