"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  WALLET_ACCOUNT_LABELS,
  WALLET_ACCOUNTS,
  WALLET_LEDGER_KINDS,
  WALLET_MIGRATION_HINT,
  formatWalletAmount,
  getWalletBalances,
  isMissingWalletTable,
  type WalletAccount,
  type WalletLedgerKind,
} from "@/lib/wallet";

export type CustomerActionResult =
  | { ok: true }
  | { ok: false; error: string };

export type UpdateCustomerInput = {
  customerId: string;
  name: string;
  phone: string;
  email: string;
  note: string;
  birthday: string;
};

export type AdjustWalletInput = {
  customerId: string;
  account: WalletAccount;
  direction: "increase" | "decrease";
  amount: number;
  kind: WalletLedgerKind;
  note: string;
};

async function requireAdminOrRedirect() {
  if (!(await isAdminAuthenticated())) {
    redirect("/admin/login");
  }
}

export async function updateCustomerAction(
  input: UpdateCustomerInput,
): Promise<CustomerActionResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shop = await getCurrentShopSettings();
  if (!shop) return { ok: false, error: "找不到目前店家資料。" };

  const customerId =
    typeof input.customerId === "string" ? input.customerId.trim() : "";
  if (!customerId) return { ok: false, error: "缺少客人編號。" };

  const name = String(input.name ?? "").trim();
  if (!name) return { ok: false, error: "請填寫客人姓名。" };
  if (name.length > 80) return { ok: false, error: "姓名不可超過 80 個字。" };

  const phone = String(input.phone ?? "").trim();
  if (phone.length > 30) return { ok: false, error: "手機號碼過長。" };

  const email = String(input.email ?? "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "Email 格式不正確。" };
  }

  const note = String(input.note ?? "").trim().slice(0, 500);

  const birthday = String(input.birthday ?? "").trim();
  if (birthday) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthday)) {
      return { ok: false, error: "生日格式需為 YYYY-MM-DD。" };
    }
    const parsed = new Date(`${birthday}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, error: "生日日期不正確。" };
    }
  }

  const { data: updated, error } = await supabase
    .from("customers")
    .update({
      name,
      phone: phone || null,
      email: email || null,
      note: note || null,
      birthday: birthday || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", customerId)
    .eq("shop_id", shop.id)
    .select("id")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      return { ok: false, error: "此手機號碼已有其他客人使用。" };
    }
    return { ok: false, error: "更新客人資料失敗，請稍後再試。" };
  }
  if (!updated) return { ok: false, error: "找不到這筆客人資料。" };

  revalidatePath("/admin/customers");
  revalidatePath(`/admin/customers/${customerId}`);
  return { ok: true };
}

export async function adjustWalletAction(
  input: AdjustWalletInput,
): Promise<CustomerActionResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shop = await getCurrentShopSettings();
  if (!shop) return { ok: false, error: "找不到目前店家資料。" };

  const customerId =
    typeof input.customerId === "string" ? input.customerId.trim() : "";
  if (!customerId) return { ok: false, error: "缺少客人編號。" };

  if (!WALLET_ACCOUNTS.includes(input.account)) {
    return { ok: false, error: "帳戶不正確。" };
  }
  const account = input.account;
  const accountLabel = WALLET_ACCOUNT_LABELS[account];

  if (input.direction !== "increase" && input.direction !== "decrease") {
    return { ok: false, error: "增減方向不正確。" };
  }
  if (!WALLET_LEDGER_KINDS.includes(input.kind)) {
    return { ok: false, error: "異動類型不正確。" };
  }
  const kind = input.kind;

  if (
    typeof input.amount !== "number" ||
    !Number.isSafeInteger(input.amount) ||
    input.amount <= 0
  ) {
    return {
      ok: false,
      error:
        account === "course_sessions"
          ? "堂數需為大於 0 的整數。"
          : "金額需為大於 0 的整數。",
    };
  }
  if (input.amount > 99_999_999) {
    return { ok: false, error: "數值過大，請確認後再試。" };
  }

  const note = String(input.note ?? "").trim();
  if (!note) return { ok: false, error: "請填寫備註。" };
  if (note.length > 200) return { ok: false, error: "備註不可超過 200 個字。" };

  if (kind === "opening" && input.direction === "decrease") {
    return { ok: false, error: "期初餘額僅能為增加。" };
  }

  const { data: customer, error: customerError } = await supabase
    .from("customers")
    .select("id")
    .eq("id", customerId)
    .eq("shop_id", shop.id)
    .maybeSingle();
  if (customerError) {
    return { ok: false, error: "讀取客人資料失敗，請稍後再試。" };
  }
  if (!customer) return { ok: false, error: "找不到這筆客人資料。" };

  const balancesResult = await getWalletBalances(supabase, shop.id, customerId);
  if (!balancesResult.ok) {
    return { ok: false, error: balancesResult.error };
  }

  const currentBalance = balancesResult.balances[account];
  const changeAmount =
    input.direction === "decrease" ? -input.amount : input.amount;
  const newBalance = currentBalance + changeAmount;
  if (newBalance < 0) {
    return {
      ok: false,
      error: `${accountLabel}餘額不足（目前 ${formatWalletAmount(account, currentBalance)}），不可扣成負數。`,
    };
  }

  const { error: insertError } = await supabase.from("wallet_ledger").insert({
    shop_id: shop.id,
    customer_id: customerId,
    account,
    change_amount: changeAmount,
    balance_after: newBalance,
    kind,
    note,
    checkout_id: null,
    operator_staff_id: null,
  });

  if (insertError) {
    if (isMissingWalletTable(insertError)) {
      return { ok: false, error: WALLET_MIGRATION_HINT };
    }
    return { ok: false, error: "寫入錢包流水失敗，請稍後再試。" };
  }

  revalidatePath("/admin/customers");
  revalidatePath(`/admin/customers/${customerId}`);
  return { ok: true };
}
