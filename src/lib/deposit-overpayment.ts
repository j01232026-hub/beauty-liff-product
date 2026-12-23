import type { SupabaseClient } from "@supabase/supabase-js";

export type DepositOverpaymentDisposition =
  | "refund"
  | "stored_value"
  | "keep_credit";

export type DepositRefundMethod = "cash" | "transfer" | "line_pay";

export const DEPOSIT_OVERPAYMENT_DISPOSITIONS: DepositOverpaymentDisposition[] =
  ["refund", "stored_value", "keep_credit"];

export const DEPOSIT_REFUND_METHODS: DepositRefundMethod[] = [
  "cash",
  "transfer",
  "line_pay",
];

export const DEPOSIT_OVERPAYMENT_LABELS: Record<
  DepositOverpaymentDisposition,
  string
> = {
  refund: "退現金",
  stored_value: "轉入儲值金",
  keep_credit: "保留下次抵用",
};

export const DEPOSIT_REFUND_METHOD_LABELS: Record<
  DepositRefundMethod,
  string
> = {
  cash: "現金",
  transfer: "轉帳",
  line_pay: "LINE Pay",
};

export const DEPOSIT_OVERPAYMENT_MIGRATION_HINT =
  "資料庫尚未套用訂金多付 migration，請先執行 supabase/migrations/20261223_0027_deposit_overpayment.sql。";

export function isDepositOverpaymentDisposition(
  value: unknown,
): value is DepositOverpaymentDisposition {
  return (
    typeof value === "string" &&
    (DEPOSIT_OVERPAYMENT_DISPOSITIONS as string[]).includes(value)
  );
}

export function isDepositRefundMethod(
  value: unknown,
): value is DepositRefundMethod {
  return (
    typeof value === "string" &&
    (DEPOSIT_REFUND_METHODS as string[]).includes(value)
  );
}

export function isMissingDepositOverpaymentError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  return /deposit_overpayment_actions|deposit_credit_ledger|relation .* does not exist|could not find the (table|column)|column .* does not exist/i.test(
    error.message ?? "",
  );
}

export async function getDepositCreditBalance(
  supabase: SupabaseClient,
  shopId: string,
  customerId: string,
): Promise<
  | { ok: true; balance: number }
  | { ok: false; error: string; missingTable: boolean }
> {
  const { data, error } = await supabase
    .from("deposit_credit_ledger")
    .select("change_amount")
    .eq("shop_id", shopId)
    .eq("customer_id", customerId);
  if (error) {
    if (isMissingDepositOverpaymentError(error)) {
      return {
        ok: false,
        error: DEPOSIT_OVERPAYMENT_MIGRATION_HINT,
        missingTable: true,
      };
    }
    return {
      ok: false,
      error: "讀取未消費訂金餘額失敗，請稍後再試。",
      missingTable: false,
    };
  }
  const balance = (data ?? []).reduce(
    (sum, row) =>
      sum + Math.round(Number((row as { change_amount?: number }).change_amount) || 0),
    0,
  );
  return { ok: true, balance: Math.max(0, balance) };
}
