import type { SupabaseClient } from "@supabase/supabase-js";

export type WalletAccount =
  | "stored_value"
  | "product_voucher"
  | "course_sessions";

export const WALLET_ACCOUNTS: WalletAccount[] = [
  "stored_value",
  "product_voucher",
  "course_sessions",
];

export const WALLET_ACCOUNT_LABELS: Record<WalletAccount, string> = {
  stored_value: "儲值金",
  product_voucher: "商品券",
  course_sessions: "課程堂數",
};

export type WalletLedgerKind =
  | "topup"
  | "gift"
  | "deduct"
  | "refund"
  | "adjust"
  | "opening";

export const WALLET_LEDGER_KINDS: WalletLedgerKind[] = [
  "opening",
  "topup",
  "gift",
  "deduct",
  "refund",
  "adjust",
];

export const WALLET_LEDGER_KIND_LABELS: Record<WalletLedgerKind, string> = {
  opening: "期初餘額",
  topup: "儲值",
  gift: "贈送",
  deduct: "扣款",
  refund: "退款",
  adjust: "調整",
};

export type EntitlementKind = "free_touchup" | "half_refill" | "free_repair";

export const ENTITLEMENT_KIND_LABELS: Record<EntitlementKind, string> = {
  free_touchup: "免費補色",
  half_refill: "半價補色",
  free_repair: "免費修復",
};

export type EntitlementStatus = "active" | "used" | "expired";

export const ENTITLEMENT_STATUS_LABELS: Record<EntitlementStatus, string> = {
  active: "有效",
  used: "已使用",
  expired: "已過期",
};

export type WalletBalances = Record<WalletAccount, number>;

export type TopupBonusType = "cash" | "voucher";

export type TopupPlan = {
  amount: number;
  bonusType: TopupBonusType;
  bonus: number;
};

export const TOPUP_BONUS_TYPE_LABELS: Record<TopupBonusType, string> = {
  cash: "現金",
  voucher: "商品券",
};

// 新店家預設完全沒有儲值方案，由後台自行新增
export const DEFAULT_TOPUP_PLANS: TopupPlan[] = [];

function normalizeTopupBonusType(value: unknown): TopupBonusType {
  return value === "cash" ? "cash" : "voucher";
}

// 相容舊格式：{ amount, bonus }（舊三檔固定是贈送商品券）轉為補上 bonusType: "voucher" 的新格式
export function normalizeTopupPlans(value: unknown): TopupPlan[] {
  if (!Array.isArray(value)) return [];
  const plans: TopupPlan[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const source = row as {
      amount?: unknown;
      bonus?: unknown;
      bonusType?: unknown;
    };
    const amount = Number(source.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) continue;
    const bonus = Number(source.bonus);
    plans.push({
      amount,
      bonusType: normalizeTopupBonusType(source.bonusType),
      bonus: Number.isSafeInteger(bonus) && bonus >= 0 ? bonus : 0,
    });
  }
  return plans;
}

export function formatTopupPlanBonus(plan: TopupPlan): string {
  if (plan.bonus <= 0) return "不贈送";
  return `送${TOPUP_BONUS_TYPE_LABELS[plan.bonusType]} NT$ ${plan.bonus.toLocaleString("zh-TW")}`;
}

export function formatTopupPlanLabel(plan: TopupPlan): string {
  return `儲 ${plan.amount.toLocaleString("zh-TW")} ${formatTopupPlanBonus(plan)}`;
}

export function emptyWalletBalances(): WalletBalances {
  return { stored_value: 0, product_voucher: 0, course_sessions: 0 };
}

export function sumWalletLedger(
  rows: { account: string; change_amount: number | string }[],
): WalletBalances {
  const balances = emptyWalletBalances();
  for (const row of rows) {
    const account = row.account as WalletAccount;
    if (!(account in balances)) continue;
    balances[account] += Number(row.change_amount) || 0;
  }
  return balances;
}

export function isMissingWalletTable(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /relation .* does not exist|could not find the table/i.test(
    error.message ?? "",
  );
}

export const WALLET_MIGRATION_HINT =
  "資料庫尚未套用錢包 migration，請先執行 supabase/migrations/20261221_0009_topup_plans.sql（含錢包資料表）。";

export async function getWalletBalances(
  supabase: SupabaseClient,
  shopId: string,
  customerId: string,
): Promise<
  | { ok: true; balances: WalletBalances }
  | { ok: false; error: string; missingTable: boolean }
> {
  const { data, error } = await supabase
    .from("wallet_ledger")
    .select("account, change_amount")
    .eq("shop_id", shopId)
    .eq("customer_id", customerId);

  if (error) {
    if (isMissingWalletTable(error)) {
      return { ok: false, error: WALLET_MIGRATION_HINT, missingTable: true };
    }
    return {
      ok: false,
      error: "讀取錢包餘額失敗，請稍後再試。",
      missingTable: false,
    };
  }

  return {
    ok: true,
    balances: sumWalletLedger(
      (data ?? []) as { account: string; change_amount: number | string }[],
    ),
  };
}

export function formatTwd(value: number): string {
  return `NT$ ${Math.round(value).toLocaleString("zh-TW")}`;
}

export function formatWalletAmount(
  account: WalletAccount,
  value: number,
): string {
  return account === "course_sessions"
    ? `${value.toLocaleString("zh-TW")} 堂`
    : formatTwd(value);
}

export function formatLedgerChange(
  account: WalletAccount,
  changeAmount: number,
): string {
  const absolute = Math.abs(changeAmount).toLocaleString("zh-TW");
  const sign = changeAmount >= 0 ? "+" : "−";
  return account === "course_sessions"
    ? `${sign}${absolute} 堂`
    : `${sign}NT$ ${absolute}`;
}
