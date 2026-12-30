"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { loadCourseServices } from "@/lib/course";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { scheduleWalletChangeNotification } from "@/lib/notifications";
import {
  WALLET_MIGRATION_HINT,
  getWalletBalances,
  isMissingWalletTable,
} from "@/lib/wallet";
import {
  PAYMENT_METHODS,
  type PaymentMethod,
} from "../checkout/types";
import type {
  SalePaymentMethod,
  WalletSaleInput,
  WalletSaleResult,
} from "./wallet-sale-types";

async function requireAdminOrRedirect() {
  if (!(await isAdminAuthenticated())) {
    redirect("/admin/login");
  }
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isMissingTable(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /relation .* does not exist|could not find the table/i.test(
    error.message ?? "",
  );
}

type SaleContext = {
  supabase: SupabaseClient;
  shopId: string;
  customerId: string;
  staffId: string;
};

async function createSaleCheckout(
  context: SaleContext,
  params: {
    total: number;
    itemName: string;
    unitPrice: number;
    quantity: number;
    serviceId: string | null;
    paymentMethod: PaymentMethod;
    note: string;
  },
): Promise<{ ok: true; checkoutId: string } | { ok: false; error: string }> {
  const { supabase, shopId, customerId, staffId } = context;

  const { data: checkoutRow, error: checkoutError } = await supabase
    .from("checkouts")
    .insert({
      shop_id: shopId,
      appointment_id: null,
      customer_id: customerId,
      staff_id: staffId,
      subtotal: params.total,
      discount: 0,
      total: params.total,
      status: "completed",
      note: params.note,
    })
    .select("id")
    .single();

  if (checkoutError || !checkoutRow) {
    if (isMissingTable(checkoutError)) {
      return {
        ok: false,
        error:
          "資料庫尚未套用結帳 migration，請先執行 supabase/migrations/20261221_0007_checkout.sql。",
      };
    }
    return { ok: false, error: "建立收款紀錄失敗，請稍後再試。" };
  }

  const checkoutId = String(checkoutRow.id);
  const [itemResult, paymentResult] = await Promise.all([
    supabase.from("checkout_items").insert({
      checkout_id: checkoutId,
      shop_id: shopId,
      kind: "manual",
      name: params.itemName,
      unit_price: params.unitPrice,
      quantity: params.quantity,
      amount: params.total,
      service_id: params.serviceId,
    }),
    supabase.from("checkout_payments").insert({
      checkout_id: checkoutId,
      shop_id: shopId,
      method: params.paymentMethod,
      amount: params.total,
    }),
  ]);

  if (itemResult.error || paymentResult.error) {
    await supabase
      .from("checkouts")
      .delete()
      .eq("shop_id", shopId)
      .eq("id", checkoutId);
    return { ok: false, error: "建立收款紀錄失敗，請稍後再試。" };
  }

  return { ok: true, checkoutId };
}

async function rollbackCheckout(
  supabase: SupabaseClient,
  shopId: string,
  checkoutId: string,
) {
  await supabase
    .from("wallet_ledger")
    .delete()
    .eq("shop_id", shopId)
    .eq("checkout_id", checkoutId);
  await supabase
    .from("checkouts")
    .delete()
    .eq("shop_id", shopId)
    .eq("id", checkoutId);
}

function revalidateCustomerPaths(customerId: string) {
  revalidatePath("/admin/customers");
  revalidatePath(`/admin/customers/${customerId}`);
  revalidatePath("/admin/reports/daily");
}

export async function createWalletSaleAction(
  input: WalletSaleInput,
): Promise<WalletSaleResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shop = await getAdminShopSettings();
  if (!shop) return { ok: false, error: "找不到目前店家資料。" };

  const customerId =
    typeof input.customerId === "string" ? input.customerId.trim() : "";
  if (!customerId) return { ok: false, error: "缺少客人編號。" };

  const { data: customer, error: customerError } = await supabase
    .from("customers")
    .select("id, name")
    .eq("id", customerId)
    .eq("shop_id", shop.id)
    .maybeSingle();
  if (customerError) {
    return { ok: false, error: "讀取客人資料失敗，請稍後再試。" };
  }
  if (!customer) return { ok: false, error: "找不到這筆客人資料。" };

  if (input.mode === "opening") {
    const { storedValue, productVoucher, courseSessions } = input;
    if (!isNonNegativeInt(storedValue)) {
      return { ok: false, error: "儲值金期初餘額需為 0 以上的整數。" };
    }
    if (!isNonNegativeInt(productVoucher)) {
      return { ok: false, error: "商品券期初餘額需為 0 以上的整數。" };
    }
    if (!isNonNegativeInt(courseSessions)) {
      return { ok: false, error: "課程堂數期初餘額需為 0 以上的整數。" };
    }
    if (storedValue === 0 && productVoucher === 0 && courseSessions === 0) {
      return { ok: false, error: "請至少填寫一個帳戶的期初餘額。" };
    }
    if (
      storedValue > 99_999_999 ||
      productVoucher > 99_999_999 ||
      courseSessions > 99_999
    ) {
      return { ok: false, error: "數值過大，請確認後再試。" };
    }
    const note = String(input.note ?? "").trim();
    if (!note) return { ok: false, error: "請填寫備註。" };
    if (note.length > 200) {
      return { ok: false, error: "備註不可超過 200 個字。" };
    }

    const balancesResult = await getWalletBalances(
      supabase,
      shop.id,
      customerId,
    );
    if (!balancesResult.ok) {
      return { ok: false, error: balancesResult.error };
    }
    const balances = balancesResult.balances;

    const rows: {
      shop_id: string;
      customer_id: string;
      account: "stored_value" | "product_voucher" | "course_sessions";
      change_amount: number;
      balance_after: number;
      kind: "opening";
      note: string;
      checkout_id: null;
      operator_staff_id: null;
    }[] = [];

    if (storedValue > 0) {
      rows.push({
        shop_id: shop.id,
        customer_id: customerId,
        account: "stored_value",
        change_amount: storedValue,
        balance_after: balances.stored_value + storedValue,
        kind: "opening",
        note,
        checkout_id: null,
        operator_staff_id: null,
      });
    }
    if (productVoucher > 0) {
      rows.push({
        shop_id: shop.id,
        customer_id: customerId,
        account: "product_voucher",
        change_amount: productVoucher,
        balance_after: balances.product_voucher + productVoucher,
        kind: "opening",
        note,
        checkout_id: null,
        operator_staff_id: null,
      });
    }
    if (courseSessions > 0) {
      rows.push({
        shop_id: shop.id,
        customer_id: customerId,
        account: "course_sessions",
        change_amount: courseSessions,
        balance_after: balances.course_sessions + courseSessions,
        kind: "opening",
        note,
        checkout_id: null,
        operator_staff_id: null,
      });
    }

    const { error: ledgerError } = await supabase
      .from("wallet_ledger")
      .insert(rows);
    if (ledgerError) {
      if (isMissingWalletTable(ledgerError)) {
        return { ok: false, error: WALLET_MIGRATION_HINT };
      }
      return { ok: false, error: "寫入期初餘額失敗，請稍後再試。" };
    }

    try {
      await scheduleWalletChangeNotification(supabase, {
        shopId: shop.id,
        customerId,
        changes: rows.map((row) => ({
          account: row.account,
          changeAmount: row.change_amount,
          balanceAfter: row.balance_after,
        })),
        note: `期初餘額：${note}`,
      });
    } catch {
      // 通知錯誤不影響錢包異動結果
    }

    revalidateCustomerPaths(customerId);
    return { ok: true, checkoutId: null };
  }

  // 儲值與購課需要收款方式，並建立一筆 checkout 讓每日對帳認列
  if (!PAYMENT_METHODS.includes(input.paymentMethod as SalePaymentMethod)) {
    return { ok: false, error: "收款方式不正確。" };
  }
  const paymentMethod = input.paymentMethod as PaymentMethod;

  let topupPayload: {
    amount: number;
    bonusType: "cash" | "voucher";
    bonus: number;
    planLabel: string;
  } | null = null;
  let coursePayload: {
    serviceId: string;
    serviceName: string;
    purchasedSessions: number;
    giftSessions: number;
    unitPrice: number;
    total: number;
  } | null = null;

  if (input.mode === "topup") {
    const amount = input.amount;
    const bonus = input.bonus;
    if (!isPositiveInt(amount) || amount > 99_999_999) {
      return { ok: false, error: "儲值金額需為大於 0 的整數。" };
    }
    if (input.bonusType !== "cash" && input.bonusType !== "voucher") {
      return { ok: false, error: "贈送方式需為現金或商品券。" };
    }
    if (!isNonNegativeInt(bonus) || bonus > 99_999_999) {
      return { ok: false, error: "贈送金額需為 0 以上的整數。" };
    }
    const planLabel =
      typeof input.planLabel === "string"
        ? input.planLabel.trim().slice(0, 80)
        : "";
    topupPayload = { amount, bonusType: input.bonusType, bonus, planLabel };
  } else {
    const serviceId =
      typeof input.serviceId === "string" ? input.serviceId.trim() : "";
    if (!serviceId) return { ok: false, error: "請選擇課程服務。" };
    if (
      !isPositiveInt(input.purchasedSessions) ||
      input.purchasedSessions > 999
    ) {
      return { ok: false, error: "購買堂數需為大於 0 的整數。" };
    }
    if (!isPositiveInt(input.giftSessions) || input.giftSessions > 999) {
      return { ok: false, error: "贈送堂數需為大於 0 的整數。" };
    }
    if (!isPositiveInt(input.unitPrice) || input.unitPrice > 99_999_999) {
      return { ok: false, error: "課程單價需為大於 0 的整數。" };
    }

    const courseServices = await loadCourseServices(supabase, shop.id);
    const service = courseServices.find((item) => item.id === serviceId);
    if (!service) {
      return { ok: false, error: "請選擇美容護膚課程類的服務項目。" };
    }

    const total = input.unitPrice * input.purchasedSessions;
    if (!Number.isSafeInteger(total)) {
      return { ok: false, error: "金額過大，請確認後再試。" };
    }
    coursePayload = {
      serviceId: service.id,
      serviceName: service.name,
      purchasedSessions: input.purchasedSessions,
      giftSessions: input.giftSessions,
      unitPrice: input.unitPrice,
      total,
    };
  }

  const { data: staffData, error: staffError } = await supabase
    .from("staff_members")
    .select("id")
    .eq("shop_id", shop.id)
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (staffError) {
    return { ok: false, error: "讀取人員資料失敗，請稍後再試。" };
  }
  if (!staffData) {
    return { ok: false, error: "尚未建立人員資料，無法建立收款紀錄。" };
  }
  const staffId = String((staffData as { id: string }).id);

  const balancesResult = await getWalletBalances(
    supabase,
    shop.id,
    customerId,
  );
  if (!balancesResult.ok) {
    return { ok: false, error: balancesResult.error };
  }
  const balances = balancesResult.balances;

  if (topupPayload) {
    const { amount, bonusType, bonus, planLabel } = topupPayload;

    const checkout = await createSaleCheckout(
      { supabase, shopId: shop.id, customerId, staffId },
      {
        total: amount,
        itemName: "儲值金販售",
        unitPrice: amount,
        quantity: 1,
        serviceId: null,
        paymentMethod,
        note: planLabel ? `儲值方案：${planLabel}` : "儲值金販售",
      },
    );
    if (!checkout.ok) return checkout;

    const ledgerRows: {
      shop_id: string;
      customer_id: string;
      account: "stored_value" | "product_voucher";
      change_amount: number;
      balance_after: number;
      kind: "topup" | "gift";
      note: string;
      checkout_id: string;
      operator_staff_id: string;
    }[] = [
      {
        shop_id: shop.id,
        customer_id: customerId,
        account: "stored_value",
        change_amount: amount,
        balance_after: balances.stored_value + amount,
        kind: "topup",
        note: planLabel ? `儲值方案（${planLabel}）` : "儲值金",
        checkout_id: checkout.checkoutId,
        operator_staff_id: staffId,
      },
    ];
    if (bonus > 0) {
      if (bonusType === "cash") {
        ledgerRows.push({
          shop_id: shop.id,
          customer_id: customerId,
          account: "stored_value",
          change_amount: bonus,
          balance_after: balances.stored_value + amount + bonus,
          kind: "gift",
          note: planLabel ? `儲值贈現金（${planLabel}）` : "儲值贈現金",
          checkout_id: checkout.checkoutId,
          operator_staff_id: staffId,
        });
      } else {
        ledgerRows.push({
          shop_id: shop.id,
          customer_id: customerId,
          account: "product_voucher",
          change_amount: bonus,
          balance_after: balances.product_voucher + bonus,
          kind: "gift",
          note: planLabel ? `儲值贈商品券（${planLabel}）` : "儲值贈商品券",
          checkout_id: checkout.checkoutId,
          operator_staff_id: staffId,
        });
      }
    }

    const { error: ledgerError } = await supabase
      .from("wallet_ledger")
      .insert(ledgerRows);
    if (ledgerError) {
      await rollbackCheckout(supabase, shop.id, checkout.checkoutId);
      if (isMissingWalletTable(ledgerError)) {
        return { ok: false, error: WALLET_MIGRATION_HINT };
      }
      return { ok: false, error: "寫入儲值流水失敗，請稍後再試。" };
    }

    try {
      await scheduleWalletChangeNotification(supabase, {
        shopId: shop.id,
        customerId,
        changes: ledgerRows.map((row) => ({
          account: row.account,
          changeAmount: row.change_amount,
          balanceAfter: row.balance_after,
        })),
        note: "儲值與贈送入帳",
      });
    } catch {
      // 通知錯誤不影響錢包異動結果
    }

    revalidateCustomerPaths(customerId);
    return { ok: true, checkoutId: checkout.checkoutId };
  }

  if (!coursePayload) {
    return { ok: false, error: "資料格式不正確。" };
  }
  const {
    serviceId,
    serviceName,
    purchasedSessions,
    giftSessions,
    unitPrice,
    total,
  } = coursePayload;

  const checkout = await createSaleCheckout(
    { supabase, shopId: shop.id, customerId, staffId },
    {
      total,
      itemName: `課程販售：${serviceName}`,
      unitPrice,
      quantity: purchasedSessions,
      serviceId,
      paymentMethod,
      note: `課程販售：${serviceName}（購買 ${purchasedSessions} 堂，贈送 ${giftSessions} 堂）`,
    },
  );
  if (!checkout.ok) return checkout;

  const ledgerRows: {
    shop_id: string;
    customer_id: string;
    account: "course_sessions";
    change_amount: number;
    balance_after: number;
    kind: "topup" | "gift";
    note: string;
    checkout_id: string;
    operator_staff_id: string;
  }[] = [
    {
      shop_id: shop.id,
      customer_id: customerId,
      account: "course_sessions",
      change_amount: purchasedSessions,
      balance_after: balances.course_sessions + purchasedSessions,
      kind: "topup",
      note: `${serviceName}（購買 ${purchasedSessions} 堂）`,
      checkout_id: checkout.checkoutId,
      operator_staff_id: staffId,
    },
    {
      shop_id: shop.id,
      customer_id: customerId,
      account: "course_sessions",
      change_amount: giftSessions,
      balance_after:
        balances.course_sessions + purchasedSessions + giftSessions,
      kind: "gift",
      note: `${serviceName}（贈送 ${giftSessions} 堂）`,
      checkout_id: checkout.checkoutId,
      operator_staff_id: staffId,
    },
  ];

  const { error: ledgerError } = await supabase
    .from("wallet_ledger")
    .insert(ledgerRows);
  if (ledgerError) {
    await rollbackCheckout(supabase, shop.id, checkout.checkoutId);
    if (isMissingWalletTable(ledgerError)) {
      return { ok: false, error: WALLET_MIGRATION_HINT };
    }
    return { ok: false, error: "寫入課程堂數流水失敗，請稍後再試。" };
  }

  try {
    await scheduleWalletChangeNotification(supabase, {
      shopId: shop.id,
      customerId,
      changes: ledgerRows.map((row) => ({
        account: row.account,
        changeAmount: row.change_amount,
        balanceAfter: row.balance_after,
      })),
      note: `課程購買：${serviceName}`,
    });
  } catch {
    // 通知錯誤不影響錢包異動結果
  }

  revalidateCustomerPaths(customerId);
  return { ok: true, checkoutId: checkout.checkoutId };
}
