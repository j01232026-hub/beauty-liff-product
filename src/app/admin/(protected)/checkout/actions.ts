"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { addDays, isoToTaipeiParts, todayInTaipei } from "@/lib/calendar";
import {
  COMMISSION_MIGRATION_HINT,
  allocateCommissionBases,
  calcCommissionAmount,
  categoryKeyFromRootName,
  commissionRateForStaffCategory,
  isCommissionCategoryKey,
  pickOwnerStaffId,
  type CommissionCategoryKey,
} from "@/lib/commission";
import { isPeakDate } from "@/lib/deposit";
import { isTestOnlyEcpayDeposit } from "@/lib/ecpay-server";
import {
  DEPOSIT_OVERPAYMENT_MIGRATION_HINT,
  getDepositCreditBalance,
  isDepositOverpaymentDisposition,
  isDepositRefundMethod,
  isMissingDepositOverpaymentError,
  type DepositOverpaymentDisposition,
  type DepositRefundMethod,
} from "@/lib/deposit-overpayment";
import {
  isMissingProductsError,
  PRODUCT_MIGRATION_HINT,
} from "@/lib/products";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  scheduleCheckoutNotifications,
  scheduleWalletChangeNotification,
} from "@/lib/notifications";
import {
  WALLET_ACCOUNT_LABELS,
  WALLET_MIGRATION_HINT,
  formatTwd,
  formatWalletAmount,
  getWalletBalances,
  isMissingWalletTable,
  type WalletAccount,
  type WalletBalances,
} from "@/lib/wallet";
import {
  PAYMENT_METHODS,
  type CheckoutActionResult,
  type CheckoutItemInput,
  type CheckoutPaymentInput,
  type CreateCheckoutInput,
  type PaymentMethod,
} from "./types";

const ITEM_KINDS = ["service", "product", "manual"] as const;

export type VoidCheckoutResult = { ok: true } | { ok: false; error: string };

async function requireAdminOrRedirect() {
  if (!(await isAdminAuthenticated())) {
    redirect("/admin/login");
  }
}

function isMissingCheckoutTable(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /relation .* does not exist|could not find the table/i.test(
    error.message ?? "",
  );
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

type ValidatedItem = {
  kind: CheckoutItemInput["kind"];
  name: string;
  unit_price: number;
  quantity: number;
  amount: number;
  service_id: string | null;
  product_id: string | null;
  staff_id: string | null;
  commission_category: CommissionCategoryKey | null;
};

type StaffRow = {
  id: string;
  display_name: string | null;
  is_active: boolean | null;
  is_service_provider: boolean | null;
  permissions: unknown;
};

type CommissionRateRow = {
  staff_id: string;
  category_key: string;
  rate: number;
};

function isMissingCommissionSchema(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const message = error.message ?? "";
  return /commission_|checkout_staff_logs|staff_commission_rates|relation .* does not exist|could not find the (table|column)|column .* does not exist/i.test(
    message,
  );
}

type CheckoutProductRow = {
  id: string;
  name: string;
  price: number;
  stock_quantity: number;
  sold_count: number;
  is_active: boolean;
  low_stock_threshold: number;
};

function validateItems(
  rawItems: CheckoutItemInput[] | undefined,
): { ok: true; items: ValidatedItem[] } | { ok: false; error: string } {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { ok: false, error: "請至少新增一個結帳項目。" };
  }
  if (rawItems.length > 50) {
    return { ok: false, error: "結帳項目過多，請分批處理。" };
  }

  const items: ValidatedItem[] = [];
  for (let index = 0; index < rawItems.length; index += 1) {
    const raw = rawItems[index];
    const label = `第 ${index + 1} 個項目`;
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: `${label}格式不正確。` };
    }
    const kind = raw.kind;
    if (!ITEM_KINDS.includes(kind)) {
      return { ok: false, error: `${label}的類型不正確。` };
    }
    const name = String(raw.name ?? "").trim();
    if (!name) {
      return { ok: false, error: `${label}缺少名稱。` };
    }
    if (name.length > 120) {
      return { ok: false, error: `${label}名稱不可超過 120 個字。` };
    }
    if (!isNonNegativeInt(raw.unitPrice)) {
      return { ok: false, error: `${label}的金額需為 0 以上的整數。` };
    }
    const quantity = raw.quantity ?? 1;
    if (!isPositiveInt(quantity) || quantity > 999) {
      return { ok: false, error: `${label}的數量不正確。` };
    }
    const amount = raw.unitPrice * quantity;
    if (!Number.isSafeInteger(amount)) {
      return { ok: false, error: `${label}的金額過大。` };
    }
    const serviceId =
      kind === "service" && typeof raw.serviceId === "string" && raw.serviceId
        ? raw.serviceId
        : null;
    const productId =
      kind === "product" && typeof raw.productId === "string" && raw.productId
        ? raw.productId
        : null;
    const staffId =
      typeof raw.staffId === "string" && raw.staffId.trim()
        ? raw.staffId.trim()
        : null;
    let commissionCategory: CommissionCategoryKey | null = null;
    if (kind === "manual") {
      const rawCategory =
        typeof raw.commissionCategory === "string"
          ? raw.commissionCategory.trim()
          : "";
      if (rawCategory) {
        if (!isCommissionCategoryKey(rawCategory)) {
          return { ok: false, error: `${label}的抽成歸類不正確。` };
        }
        commissionCategory = rawCategory;
      }
    }
    items.push({
      kind,
      name,
      unit_price: raw.unitPrice,
      quantity,
      amount,
      service_id: serviceId,
      product_id: productId,
      staff_id: staffId,
      commission_category: commissionCategory,
    });
  }

  return { ok: true, items };
}

function validatePayments(
  rawPayments: CheckoutPaymentInput[] | undefined,
  total: number,
): { ok: true; payments: { method: PaymentMethod; amount: number }[] } | { ok: false; error: string } {
  const list = Array.isArray(rawPayments) ? rawPayments : [];
  const payments: { method: PaymentMethod; amount: number }[] = [];

  for (let index = 0; index < list.length; index += 1) {
    const raw = list[index];
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: "付款資料格式不正確。" };
    }
    if (!PAYMENT_METHODS.includes(raw.method)) {
      return { ok: false, error: "付款方式不正確。" };
    }
    if (!isNonNegativeInt(raw.amount)) {
      return { ok: false, error: "付款金額需為 0 以上的整數。" };
    }
    // 金額 0 的付款列視為未填；應付 0 元時允許完全沒有付款方式
    if (raw.amount === 0) continue;
    payments.push({ method: raw.method, amount: raw.amount });
  }

  if (payments.length > 20) {
    return { ok: false, error: "付款筆數過多。" };
  }

  const paid = payments.reduce((sum, payment) => sum + payment.amount, 0);
  if (paid !== total) {
    const diff = total - paid;
    return {
      ok: false,
      error:
        diff > 0
          ? `付款合計 NT$ ${paid.toLocaleString("zh-TW")}，尚差 NT$ ${diff.toLocaleString("zh-TW")}（應付 NT$ ${total.toLocaleString("zh-TW")}）。`
          : `付款合計 NT$ ${paid.toLocaleString("zh-TW")}，超出應付 NT$ ${(-diff).toLocaleString("zh-TW")}（應付 NT$ ${total.toLocaleString("zh-TW")}）。`,
    };
  }

  return { ok: true, payments };
}

async function resolveServiceIds(
  supabase: SupabaseClient,
  shopId: string,
  items: ValidatedItem[],
): Promise<{ ok: true; items: ValidatedItem[] } | { ok: false; error: string }> {
  const requested = Array.from(
    new Set(
      items
        .map((item) => item.service_id)
        .filter((value): value is string => Boolean(value)),
    ),
  );
  if (requested.length === 0) return { ok: true, items };

  const { data, error } = await supabase
    .from("services")
    .select("id")
    .eq("shop_id", shopId)
    .in("id", requested);
  if (error) {
    return { ok: false, error: "讀取服務資料失敗，請稍後再試。" };
  }
  const validIds = new Set(
    ((data ?? []) as { id: string }[]).map((row) => row.id),
  );
  return {
    ok: true,
    items: items.map((item) => ({
      ...item,
      service_id:
        item.service_id && validIds.has(item.service_id)
          ? item.service_id
          : null,
    })),
  };
}

async function resolveItemCategories(
  supabase: SupabaseClient,
  shopId: string,
  items: ValidatedItem[],
): Promise<
  | { ok: true; keys: (CommissionCategoryKey | null)[] }
  | { ok: false; error: string }
> {
  const serviceIds = Array.from(
    new Set(
      items
        .filter((item) => item.kind === "service" && item.service_id)
        .map((item) => item.service_id as string),
    ),
  );

  const [servicesResult, categoriesResult] = await Promise.all([
    serviceIds.length > 0
      ? supabase
          .from("services")
          .select("id, category_id")
          .eq("shop_id", shopId)
          .in("id", serviceIds)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("service_categories")
      .select("id, parent_id, name")
      .eq("shop_id", shopId),
  ]);

  if (servicesResult.error || categoriesResult.error) {
    return { ok: false, error: "讀取服務分類失敗，請稍後再試。" };
  }

  const categoryRows = (categoriesResult.data ?? []) as {
    id: string;
    parent_id: string | null;
    name: string;
  }[];
  const categoryById = new Map(categoryRows.map((row) => [row.id, row]));
  const rootNameFor = (categoryId: string | null): string | null => {
    if (!categoryId) return null;
    let current = categoryById.get(categoryId);
    const visited = new Set<string>();
    while (current && current.parent_id && !visited.has(current.id)) {
      visited.add(current.id);
      const parent = categoryById.get(current.parent_id);
      if (!parent) break;
      current = parent;
    }
    return current?.name ?? null;
  };

  const serviceRootNameById = new Map<string, string>();
  for (const row of (servicesResult.data ?? []) as {
    id: string;
    category_id: string | null;
  }[]) {
    const rootName = rootNameFor(row.category_id);
    if (rootName) serviceRootNameById.set(row.id, rootName);
  }

  const keys = items.map((item): CommissionCategoryKey | null => {
    if (item.kind === "product") return "product";
    if (item.kind === "service") {
      const rootName = item.service_id
        ? serviceRootNameById.get(item.service_id) ?? null
        : null;
      return categoryKeyFromRootName(rootName);
    }
    // 自訂項目以店家在結帳畫面選的抽成歸類為準；null 代表「其他／預設」
    return item.commission_category;
  });
  return { ok: true, keys };
}

async function resolveProductItems(
  supabase: SupabaseClient,
  shopId: string,
  mode: string,
  items: ValidatedItem[],
): Promise<
  | {
      ok: true;
      items: ValidatedItem[];
      products: Map<string, CheckoutProductRow>;
    }
  | { ok: false; error: string }
> {
  const requested = Array.from(
    new Set(
      items
        .filter((item) => item.kind === "product")
        .map((item) => item.product_id)
        .filter((value): value is string => Boolean(value)),
    ),
  );
  if (requested.length === 0) {
    if (items.some((item) => item.kind === "product")) {
      return { ok: false, error: "商品項目缺少商品編號，請重新從商品清單加入。" };
    }
    return { ok: true, items, products: new Map() };
  }
  if (mode === "off") {
    return { ok: false, error: "商品模式已關閉，請重新整理結帳頁後再試。" };
  }

  const { data, error } = await supabase
    .from("products")
    .select(
      "id, name, price, stock_quantity, sold_count, is_active, low_stock_threshold",
    )
    .eq("shop_id", shopId)
    .in("id", requested);
  if (error) {
    return {
      ok: false,
      error: isMissingProductsError(error)
        ? PRODUCT_MIGRATION_HINT
        : "讀取商品資料失敗，請稍後再試。",
    };
  }
  const products = new Map<string, CheckoutProductRow>();
  for (const row of (data ?? []) as CheckoutProductRow[]) {
    products.set(row.id, {
      ...row,
      price: Math.max(0, Number(row.price) || 0),
      stock_quantity: Math.max(0, Number(row.stock_quantity) || 0),
      sold_count: Math.max(0, Number(row.sold_count) || 0),
      low_stock_threshold: Math.max(0, Number(row.low_stock_threshold) || 0),
    });
  }

  const resolvedItems: ValidatedItem[] = [];
  for (const item of items) {
    if (item.kind !== "product") {
      resolvedItems.push(item);
      continue;
    }
    const product = item.product_id ? products.get(item.product_id) : undefined;
    if (!product) {
      return {
        ok: false,
        error: `找不到商品「${item.name}」，請重新整理結帳頁後再試。`,
      };
    }
    if (product.is_active === false) {
      return {
        ok: false,
        error: `商品「${product.name}」已下架，請重新整理結帳頁後再試。`,
      };
    }
    const amount = product.price * item.quantity;
    if (!Number.isSafeInteger(amount)) {
      return { ok: false, error: "商品金額過大。" };
    }
    resolvedItems.push({
      ...item,
      name: product.name,
      unit_price: product.price,
      amount,
      product_id: product.id,
    });
  }
  return { ok: true, items: resolvedItems, products };
}

export async function createCheckoutAction(
  input: CreateCheckoutInput,
): Promise<CheckoutActionResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  }

  const shop = await getAdminShopSettings();
  if (!shop) {
    return { ok: false, error: "找不到目前店家資料。" };
  }

  const appointmentId =
    typeof input.appointmentId === "string" && input.appointmentId.trim()
      ? input.appointmentId.trim()
      : null;

  let staffId: string;
  let appointmentDefaultStaffId: string | null = null;
  let customerId: string | null = null;
  let appointmentServiceId: string | null = null;
  let appointmentStartsAt: string | null = null;
  let depositDeductionCap = 0;

  const staffInputId =
    typeof input.staffId === "string" ? input.staffId.trim() : "";

  const { data: staffData, error: staffError } = await supabase
    .from("staff_members")
    .select("id, display_name, is_active, is_service_provider, permissions")
    .eq("shop_id", shop.id)
    .order("created_at", { ascending: true });
  if (staffError) {
    return { ok: false, error: "讀取人員資料失敗，請稍後再試。" };
  }
  const staffRows = (staffData ?? []) as unknown as StaffRow[];
  const validStaffIds = new Set(staffRows.map((row) => row.id));
  const ownerStaffId = pickOwnerStaffId(staffRows);

  if (appointmentId) {
    const { data: appointment, error: appointmentError } = await supabase
      .from("appointments")
      .select(
        "id, staff_id, customer_id, service_id, status, starts_at, deposit_amount, deposit_status",
      )
      .eq("id", appointmentId)
      .eq("shop_id", shop.id)
      .maybeSingle();

    if (appointmentError) {
      return { ok: false, error: "讀取預約資料失敗，請稍後再試。" };
    }
    if (!appointment) {
      return { ok: false, error: "找不到這筆預約。" };
    }
    if (appointment.status === "completed") {
      return { ok: false, error: "這筆已結帳，不可重複結帳。" };
    }
    if (appointment.status !== "confirmed") {
      return { ok: false, error: "只有已確認的預約可以結帳。" };
    }
    if (
      (appointment as { deposit_status?: string | null }).deposit_status ===
        "confirmed" &&
      !(await isTestOnlyEcpayDeposit(supabase, shop.id, appointment.id))
    ) {
      depositDeductionCap = Math.max(
        0,
        Number(
          (appointment as { deposit_amount?: number | null }).deposit_amount ??
            0,
        ),
      );
    }

    // 伺服器端再確認一次：預約就算被改回 confirmed，只要已有 completed 結帳就擋下
    const { data: existingCheckout, error: existingCheckoutError } =
      await supabase
        .from("checkouts")
        .select("id")
        .eq("shop_id", shop.id)
        .eq("appointment_id", appointmentId)
        .eq("status", "completed")
        .limit(1)
        .maybeSingle();

    if (existingCheckoutError) {
      if (isMissingCheckoutTable(existingCheckoutError)) {
        return {
          ok: false,
          error:
            "資料庫尚未套用結帳 migration，請先執行 supabase/migrations/20261221_0007_checkout.sql。",
        };
      }
      return { ok: false, error: "讀取結帳紀錄失敗，請稍後再試。" };
    }
    if (existingCheckout) {
      return { ok: false, error: "這筆已結帳，不可重複結帳。" };
    }

    const appointmentStaffId = (appointment.staff_id ?? null) as string | null;
    if (appointmentStaffId && validStaffIds.has(appointmentStaffId)) {
      appointmentDefaultStaffId = appointmentStaffId;
    }
    const fallbackStaffId = appointmentDefaultStaffId ?? ownerStaffId;
    if (!fallbackStaffId) {
      return { ok: false, error: "找不到可歸屬的美容師或店主。" };
    }
    if (staffInputId && !validStaffIds.has(staffInputId)) {
      return { ok: false, error: "找不到指定的美容師。" };
    }
    staffId = staffInputId || fallbackStaffId;
    customerId = appointment.customer_id ?? null;
    appointmentServiceId = appointment.service_id ?? null;
    appointmentStartsAt =
      (appointment as { starts_at?: string | null }).starts_at ?? null;
  } else {
    const fallbackStaffId = ownerStaffId ?? staffRows[0]?.id ?? null;
    if (!fallbackStaffId) {
      return { ok: false, error: "尚未建立可歸屬的人員，請先新增店主或美容師。" };
    }
    if (staffInputId && !validStaffIds.has(staffInputId)) {
      return { ok: false, error: "找不到指定的美容師。" };
    }
    staffId = staffInputId || fallbackStaffId;
  }

  const validatedItems = validateItems(input.items);
  if (!validatedItems.ok) return validatedItems;
  const resolvedItems = await resolveServiceIds(
    supabase,
    shop.id,
    validatedItems.items,
  );
  if (!resolvedItems.ok) return resolvedItems;
  const resolvedProducts = await resolveProductItems(
    supabase,
    shop.id,
    shop.productMode,
    resolvedItems.items,
  );
  if (!resolvedProducts.ok) return resolvedProducts;
  const items = resolvedProducts.items;
  const productRows = resolvedProducts.products;

  const categoriesResult = await resolveItemCategories(
    supabase,
    shop.id,
    items,
  );
  if (!categoriesResult.ok) return categoriesResult;
  const itemCategories = categoriesResult.keys;
  const itemStaffIds = items.map((item) =>
    item.staff_id && validStaffIds.has(item.staff_id)
      ? item.staff_id
      : staffId,
  );

  const productQuantities = new Map<string, number>();
  for (const item of items) {
    if (item.kind === "product" && item.product_id) {
      productQuantities.set(
        item.product_id,
        (productQuantities.get(item.product_id) ?? 0) + item.quantity,
      );
    }
  }

  let inventoryOverride = false;
  let inventoryOverrideNote: string | null = null;
  const shortages =
    shop.productMode === "inventory"
      ? Array.from(productQuantities.entries())
          .map(([productId, quantity]) => {
            const product = productRows.get(productId);
            if (!product) return null;
            if (quantity <= product.stock_quantity) return null;
            return {
              name: product.name,
              requested: quantity,
              available: product.stock_quantity,
            };
          })
          .filter(
            (
              entry,
            ): entry is { name: string; requested: number; available: number } =>
              Boolean(entry),
          )
      : [];
  if (shortages.length > 0) {
    if (input.stockOverride !== true) {
      return {
        ok: false,
        error: `庫存不足：${shortages
          .map(
            (entry) =>
              `${entry.name}（需要 ${entry.requested} 件，庫存 ${entry.available} 件）`,
          )
          .join("；")}。如需仍完成結帳，請勾選「庫存不足仍要覆寫結帳」。`,
      };
    }
    inventoryOverride = true;
    const rawNote = String(input.stockOverrideNote ?? "").trim().slice(0, 200);
    inventoryOverrideNote = [
      `庫存不足覆寫：${shortages
        .map(
          (entry) =>
            `${entry.name} 需要 ${entry.requested} 件／庫存 ${entry.available} 件`,
        )
        .join("；")}`,
      rawNote || null,
    ]
      .filter(Boolean)
      .join("；");
  }

  const subtotal = items.reduce((sum, item) => sum + item.amount, 0);
  if (!isNonNegativeInt(input.discount)) {
    return { ok: false, error: "折扣金額需為 0 以上的整數。" };
  }
  const discount = input.discount;
  if (discount > subtotal) {
    return { ok: false, error: "折扣金額不可超過小計。" };
  }
  const afterDiscount = subtotal - discount;

  const storedInput = input.storedValueDeduction ?? 0;
  const voucherInput = input.voucherDeduction ?? 0;
  const voucherAllowService = Boolean(input.voucherAllowService);
  const courseRequested = Boolean(input.courseSessionDeduction);
  const includeAftercare = Boolean(input.includeAftercare);

  if (!isNonNegativeInt(storedInput)) {
    return { ok: false, error: "儲值金扣抵需為 0 以上的整數。" };
  }
  if (!isNonNegativeInt(voucherInput)) {
    return { ok: false, error: "商品券扣抵需為 0 以上的整數。" };
  }
  if (includeAftercare && !appointmentId) {
    return { ok: false, error: "只有預約結帳可以建立售後權益。" };
  }

  // 旺季付款規則以「預約日期」判定，不是結帳當天
  const peakApplies = Boolean(
    appointmentStartsAt &&
      isPeakDate(shop, isoToTaipeiParts(appointmentStartsAt).date),
  );
  const peakStoredBlocked = peakApplies && !shop.peakAllowStoredValue;
  const peakCourseVoucherBlocked =
    peakApplies && !shop.peakAllowCourseVoucher;
  const overrideStored = input.peakOverrideStoredValue === true;
  const overrideCourseVoucher = input.peakOverrideCourseVoucher === true;
  if (peakStoredBlocked && storedInput > 0 && !overrideStored) {
    return {
      ok: false,
      error:
        "旺季期間儲值金暫停使用；如店家要逐筆覆寫，請勾選手動覆寫後再送出。",
    };
  }
  if (
    peakCourseVoucherBlocked &&
    (voucherInput > 0 || courseRequested) &&
    !overrideCourseVoucher
  ) {
    return {
      ok: false,
      error:
        "旺季期間課程堂數／商品券暫停使用；如店家要逐筆覆寫，請勾選手動覆寫後再送出。",
    };
  }
  const peakOverrideStoredUsed =
    peakStoredBlocked && storedInput > 0 && overrideStored;
  const peakOverrideCourseVoucherUsed =
    peakCourseVoucherBlocked &&
    (voucherInput > 0 || courseRequested) &&
    overrideCourseVoucher;
  const peakOverrideUsed =
    peakOverrideStoredUsed || peakOverrideCourseVoucherUsed;
  const peakOverrideNote = peakOverrideUsed
    ? [
        peakOverrideStoredUsed ? "允許使用儲值金" : null,
        peakOverrideCourseVoucherUsed ? "允許使用課程堂數／商品券" : null,
      ]
        .filter(Boolean)
        .join("、")
    : null;

  // 先套用已付訂金，再套用未消費訂金抵用；儲值金／商品券只能扣抵扣除訂金後的剩餘
  const depositApplied = Math.min(depositDeductionCap, afterDiscount);
  const overpaidDeposit = Math.max(0, depositDeductionCap - afterDiscount);

  let depositCreditBalance = 0;
  if (customerId) {
    const creditResult = await getDepositCreditBalance(
      supabase,
      shop.id,
      customerId,
    );
    if (!creditResult.ok) {
      return { ok: false, error: creditResult.error };
    }
    depositCreditBalance = creditResult.balance;
  }
  const depositCreditApplied = Math.min(
    depositCreditBalance,
    Math.max(0, afterDiscount - depositApplied),
  );
  const remainingAfterDeposit = Math.max(
    0,
    afterDiscount - depositApplied - depositCreditApplied,
  );

  let overpayDisposition: DepositOverpaymentDisposition | null = null;
  let overpayRefundMethod: DepositRefundMethod | null = null;
  if (overpaidDeposit > 0) {
    if (!isDepositOverpaymentDisposition(input.depositOverpayAction)) {
      return {
        ok: false,
        error: `訂金多付 ${formatTwd(overpaidDeposit)}，請先選擇處理方式（退現金／轉入儲值金／保留下次抵用）才能完成結帳。`,
      };
    }
    overpayDisposition = input.depositOverpayAction;
    if (overpayDisposition === "refund") {
      if (!isDepositRefundMethod(input.depositRefundMethod)) {
        return {
          ok: false,
          error: "請選擇訂金多付的退款方式（現金／轉帳／LINE Pay）。",
        };
      }
      overpayRefundMethod = input.depositRefundMethod;
    } else if (!customerId) {
      return {
        ok: false,
        error:
          "此結帳沒有客人資料，無法轉入儲值金或保留下次抵用，請選擇退現金。",
      };
    }
  }

  const walletRequested =
    storedInput > 0 || voucherInput > 0 || courseRequested;
  if ((walletRequested || includeAftercare) && !customerId) {
    return {
      ok: false,
      error: "此結帳沒有客人資料，無法使用錢包扣抵或售後權益。",
    };
  }

  let balances: WalletBalances | null = null;
  if (walletRequested && customerId) {
    const balancesResult = await getWalletBalances(
      supabase,
      shop.id,
      customerId,
    );
    if (!balancesResult.ok) {
      return { ok: false, error: balancesResult.error };
    }
    balances = balancesResult.balances;
  }

  let storedUsed = 0;
  let voucherUsed = 0;
  let courseCoverage = 0;
  let courseDeducted = false;
  if (walletRequested && balances) {
    if (storedInput > 0) {
      if (storedInput > remainingAfterDeposit) {
        return {
          ok: false,
          error: `儲值金扣抵不可超過扣除訂金後的剩餘應付金額（最多 ${formatTwd(remainingAfterDeposit)}）。`,
        };
      }
      if (storedInput > balances.stored_value) {
        return {
          ok: false,
          error: `儲值金餘額不足（可用 ${formatTwd(balances.stored_value)}）。`,
        };
      }
      storedUsed = storedInput;
    }

    const serviceAmount = items
      .filter((item) => item.kind === "service")
      .reduce((sum, item) => sum + item.amount, 0);
    const nonServiceAmount = subtotal - serviceAmount;
    const voucherEligible = voucherAllowService ? subtotal : nonServiceAmount;

    if (voucherInput > 0) {
      const voucherRemaining = Math.max(0, remainingAfterDeposit - storedUsed);
      if (voucherInput > voucherRemaining) {
        return {
          ok: false,
          error: `商品券扣抵不可超過扣除訂金後的剩餘應付金額（最多 ${formatTwd(voucherRemaining)}）。`,
        };
      }
      if (voucherInput > balances.product_voucher) {
        return {
          ok: false,
          error: `商品券餘額不足（可用 ${formatTwd(balances.product_voucher)}）。`,
        };
      }
      if (voucherInput > voucherEligible) {
        return {
          ok: false,
          error: voucherAllowService
            ? `商品券扣抵不可超過項目合計（可扣 ${formatTwd(voucherEligible)}）。`
            : `商品券預設僅能扣抵產品項目（可扣 ${formatTwd(voucherEligible)}）；如需扣服務請勾選例外。`,
        };
      }
      voucherUsed = voucherInput;
    }

    if (courseRequested) {
      const firstServiceItem = items.find((item) => item.kind === "service");
      if (!firstServiceItem) {
        return { ok: false, error: "沒有可扣堂的服務項目。" };
      }
      if (balances.course_sessions < 1) {
        return {
          ok: false,
          error: `課程堂數不足（目前 ${balances.course_sessions} 堂）。`,
        };
      }
      const remainingAfterVoucher =
        remainingAfterDeposit - storedUsed - voucherUsed;
      if (remainingAfterVoucher <= 0) {
        return { ok: false, error: "應付金額已為 0，不需扣課程堂數。" };
      }
      if (firstServiceItem.amount <= 0) {
        return { ok: false, error: "此服務金額為 0，不需扣課程堂數。" };
      }
      courseCoverage = Math.min(
        firstServiceItem.amount,
        remainingAfterVoucher,
      );
      courseDeducted = true;
    }
  }

  const total = Math.max(
    0,
    remainingAfterDeposit - storedUsed - voucherUsed - courseCoverage,
  );

  let overpayStoredBefore: number | null = null;
  if (overpayDisposition === "stored_value" && customerId) {
    if (!balances) {
      const balancesResult = await getWalletBalances(
        supabase,
        shop.id,
        customerId,
      );
      if (!balancesResult.ok) {
        return { ok: false, error: balancesResult.error };
      }
      balances = balancesResult.balances;
    }
    overpayStoredBefore = balances.stored_value - storedUsed;
  }

  // checkouts 限制 total = subtotal - discount，錢包、未消費訂金與訂金扣抵合併計入 discount 以維持對帳一致
  const recordDiscount =
    discount +
    storedUsed +
    voucherUsed +
    courseCoverage +
    depositApplied +
    depositCreditApplied;

  const { data: rateData, error: rateError } = await supabase
    .from("staff_commission_rates")
    .select("staff_id, category_key, rate")
    .eq("shop_id", shop.id);
  if (rateError) {
    return {
      ok: false,
      error: isMissingCommissionSchema(rateError)
        ? COMMISSION_MIGRATION_HINT
        : "讀取抽成比例失敗，請稍後再試。",
    };
  }
  const rateRows = (rateData ?? []) as unknown as CommissionRateRow[];
  const commissionBases = allocateCommissionBases({
    items: items.map((item) => ({ amount: item.amount, kind: item.kind })),
    subtotal,
    manualDiscount: discount,
    courseCoverage,
  });
  const commissionSnapshots = items.map((item, index) => {
    const category = itemCategories[index];
    const itemStaffId = itemStaffIds[index];
    const rate = commissionRateForStaffCategory({
      staffId: itemStaffId,
      category,
      rates: rateRows,
      defaultRate: shop.commissionDefaultRate,
    });
    const base = Math.max(0, commissionBases[index] ?? 0);
    return {
      staff_id: itemStaffId,
      commission_category: category,
      commission_base: base,
      commission_rate: rate,
      commission_amount: calcCommissionAmount(base, rate),
      commission_excluded: false,
    };
  });

  const validatedPayments = validatePayments(input.payments, total);
  if (!validatedPayments.ok) return validatedPayments;
  const payments = validatedPayments.payments;

  let aftercareService: { name: string; aftercareDays: number } | null = null;
  if (includeAftercare) {
    if (!appointmentServiceId) {
      return { ok: false, error: "此預約沒有可使用的術後服務。" };
    }
    const { data: serviceRow, error: serviceError } = await supabase
      .from("services")
      .select("name, aftercare_days")
      .eq("id", appointmentServiceId)
      .eq("shop_id", shop.id)
      .maybeSingle();
    if (serviceError) {
      return { ok: false, error: "讀取服務售後資料失敗，請稍後再試。" };
    }
    const aftercareDays = Number(
      (serviceRow as { aftercare_days?: number | null } | null)
        ?.aftercare_days ?? 0,
    );
    if (
      !serviceRow ||
      !Number.isSafeInteger(aftercareDays) ||
      aftercareDays <= 0
    ) {
      return { ok: false, error: "此服務沒有提供售後權益。" };
    }
    aftercareService = {
      name: String((serviceRow as { name: string }).name),
      aftercareDays,
    };
  }

  const note = String(input.note ?? "").trim().slice(0, 500) || null;

  const nowIso = new Date().toISOString();
  const { data: checkoutRow, error: checkoutError } = await supabase
    .from("checkouts")
    .insert({
      shop_id: shop.id,
      appointment_id: appointmentId,
      customer_id: customerId,
      staff_id: staffId,
      subtotal,
      discount: recordDiscount,
      total,
      status: "completed",
      note,
      peak_override: peakOverrideUsed,
      peak_override_by: peakOverrideUsed ? "admin" : null,
      peak_override_at: peakOverrideUsed ? nowIso : null,
      peak_override_note: peakOverrideNote,
      ...(inventoryOverride
        ? {
            inventory_override: true,
            inventory_override_note: inventoryOverrideNote,
          }
        : {}),
    })
    .select("id")
    .single();

  if (checkoutError || !checkoutRow) {
    if (isMissingCheckoutTable(checkoutError)) {
      return {
        ok: false,
        error:
          "資料庫尚未套用結帳 migration，請先執行 supabase/migrations/20261221_0007_checkout.sql。",
      };
    }
    const insertErrorMessage = checkoutError?.message ?? "";
    if (
      checkoutError?.code === "42703" ||
      checkoutError?.code === "PGRST204" ||
      /column .* does not exist|could not find the .* column/i.test(
        insertErrorMessage,
      )
    ) {
      return {
        ok: false,
        error:
          "資料庫尚未套用最新 migration（結帳商品或庫存覆寫欄位），請先執行 supabase/migrations/20261222_0025_products_inventory.sql。",
      };
    }
    if (checkoutError?.code === "23505") {
      return { ok: false, error: "這筆已結帳，不可重複結帳。" };
    }
    return { ok: false, error: "建立結帳紀錄失敗，請稍後再試。" };
  }

  const checkoutId = String(checkoutRow.id);

  const rollback = async () => {
    await supabase
      .from("deposit_credit_ledger")
      .delete()
      .eq("shop_id", shop.id)
      .eq("checkout_id", checkoutId);
    await supabase
      .from("deposit_overpayment_actions")
      .delete()
      .eq("shop_id", shop.id)
      .eq("checkout_id", checkoutId);
    await supabase
      .from("wallet_ledger")
      .delete()
      .eq("shop_id", shop.id)
      .eq("checkout_id", checkoutId);
    await supabase
      .from("entitlements")
      .delete()
      .eq("shop_id", shop.id)
      .eq("checkout_id", checkoutId);
    await supabase
      .from("product_stock_logs")
      .delete()
      .eq("shop_id", shop.id)
      .eq("checkout_id", checkoutId);
    await supabase
      .from("checkout_staff_logs")
      .delete()
      .eq("shop_id", shop.id)
      .eq("checkout_id", checkoutId);
    await supabase
      .from("checkouts")
      .delete()
      .eq("shop_id", shop.id)
      .eq("id", checkoutId);
  };

  const hasProductItems = items.some((item) => item.kind === "product");
  const insertTasks: PromiseLike<{
    error: { code?: string; message?: string } | null;
  }>[] = [];
  insertTasks.push(
    supabase.from("checkout_items").insert(
      items.map((item, index) => ({
        checkout_id: checkoutId,
        shop_id: shop.id,
        kind: item.kind,
        name: item.name,
        unit_price: item.unit_price,
        quantity: item.quantity,
        amount: item.amount,
        service_id: item.service_id,
        ...(hasProductItems ? { product_id: item.product_id } : {}),
        ...commissionSnapshots[index],
      })),
    ),
  );
  insertTasks.push(
    supabase.from("checkout_staff_logs").insert(
      items.map((item, index) => {
        const toStaffId = itemStaffIds[index];
        const fromStaffId = appointmentId
          ? appointmentDefaultStaffId ?? ownerStaffId ?? toStaffId
          : staffInputId || ownerStaffId || toStaffId;
        let source: "appointment_default" | "checkout_change" | "walkin" | "owner_fallback";
        if (appointmentId) {
          if (appointmentDefaultStaffId) {
            source =
              toStaffId === appointmentDefaultStaffId
                ? "appointment_default"
                : "checkout_change";
          } else {
            source =
              toStaffId === ownerStaffId ? "owner_fallback" : "checkout_change";
          }
        } else {
          source = staffInputId ? "walkin" : "owner_fallback";
        }
        return {
          shop_id: shop.id,
          checkout_id: checkoutId,
          item_name: item.name,
          from_staff_id: fromStaffId,
          to_staff_id: toStaffId,
          source,
          changed_by: "admin",
        };
      }),
    ),
  );
  if (payments.length > 0) {
    insertTasks.push(
      supabase.from("checkout_payments").insert(
        payments.map((payment) => ({
          checkout_id: checkoutId,
          shop_id: shop.id,
          method: payment.method,
          amount: payment.amount,
        })),
      ),
    );
  }
  if (storedUsed > 0 && customerId && balances) {
    insertTasks.push(
      supabase.from("wallet_ledger").insert({
        shop_id: shop.id,
        customer_id: customerId,
        account: "stored_value",
        change_amount: -storedUsed,
        balance_after: balances.stored_value - storedUsed,
        kind: "deduct",
        note: "結帳扣抵儲值金",
        checkout_id: checkoutId,
        operator_staff_id: staffId,
      }),
    );
  }
  if (voucherUsed > 0 && customerId && balances) {
    insertTasks.push(
      supabase.from("wallet_ledger").insert({
        shop_id: shop.id,
        customer_id: customerId,
        account: "product_voucher",
        change_amount: -voucherUsed,
        balance_after: balances.product_voucher - voucherUsed,
        kind: "deduct",
        note: "結帳扣抵商品券",
        checkout_id: checkoutId,
        operator_staff_id: staffId,
      }),
    );
  }
  if (courseDeducted && customerId && balances) {
    insertTasks.push(
      supabase.from("wallet_ledger").insert({
        shop_id: shop.id,
        customer_id: customerId,
        account: "course_sessions",
        change_amount: -1,
        balance_after: balances.course_sessions - 1,
        kind: "deduct",
        note: "結帳扣課程 1 堂",
        checkout_id: checkoutId,
        operator_staff_id: staffId,
      }),
    );
  }
  if (
    includeAftercare &&
    customerId &&
    aftercareService &&
    appointmentServiceId
  ) {
    insertTasks.push(
      supabase.from("entitlements").insert({
        shop_id: shop.id,
        customer_id: customerId,
        service_id: appointmentServiceId,
        title: `${aftercareService.name}・免費補色`,
        kind: "free_touchup",
        expires_at: addDays(todayInTaipei(), aftercareService.aftercareDays),
        status: "active",
        checkout_id: checkoutId,
      }),
    );
  }

  if (overpaidDeposit > 0 && overpayDisposition) {
    const overpayNote =
      overpayDisposition === "refund"
        ? `訂金多付退現金（${overpayRefundMethod === "cash" ? "現金" : overpayRefundMethod === "transfer" ? "轉帳" : "LINE Pay"}）`
        : overpayDisposition === "stored_value"
          ? "訂金多付轉入儲值金"
          : "訂金多付保留下次抵用";
    insertTasks.push(
      supabase.from("deposit_overpayment_actions").insert({
        shop_id: shop.id,
        checkout_id: checkoutId,
        appointment_id: appointmentId,
        customer_id: customerId,
        disposition: overpayDisposition,
        refund_method: overpayRefundMethod,
        amount: overpaidDeposit,
        operator_name: "管理員",
        operator_staff_id: staffId,
        note: overpayNote,
        status: "active",
      }),
    );
    if (
      overpayDisposition === "stored_value" &&
      customerId &&
      overpayStoredBefore !== null
    ) {
      insertTasks.push(
        supabase.from("wallet_ledger").insert({
          shop_id: shop.id,
          customer_id: customerId,
          account: "stored_value",
          change_amount: overpaidDeposit,
          balance_after: overpayStoredBefore + overpaidDeposit,
          kind: "adjust",
          note: "訂金轉儲值",
          checkout_id: checkoutId,
          operator_staff_id: staffId,
        }),
      );
    }
    if (overpayDisposition === "keep_credit" && customerId) {
      insertTasks.push(
        supabase.from("deposit_credit_ledger").insert({
          shop_id: shop.id,
          customer_id: customerId,
          checkout_id: checkoutId,
          appointment_id: appointmentId,
          change_amount: overpaidDeposit,
          kind: "keep",
          note: "訂金多付保留下次抵用",
          operator_name: "管理員",
          operator_staff_id: staffId,
        }),
      );
    }
  }
  if (depositCreditApplied > 0 && customerId) {
    insertTasks.push(
      supabase.from("deposit_credit_ledger").insert({
        shop_id: shop.id,
        customer_id: customerId,
        checkout_id: checkoutId,
        appointment_id: appointmentId,
        change_amount: -depositCreditApplied,
        kind: "use",
        note: "結帳抵用未消費訂金",
        operator_name: "管理員",
        operator_staff_id: staffId,
      }),
    );
  }

  const insertResults = await Promise.all(insertTasks);
  const childError = insertResults.find((result) => result.error)?.error ?? null;
  if (childError) {
    await rollback();
    if (isMissingCommissionSchema(childError)) {
      return { ok: false, error: COMMISSION_MIGRATION_HINT };
    }
    if (isMissingProductsError(childError)) {
      return { ok: false, error: PRODUCT_MIGRATION_HINT };
    }
    if (isMissingWalletTable(childError)) {
      return { ok: false, error: WALLET_MIGRATION_HINT };
    }
    if (isMissingDepositOverpaymentError(childError)) {
      return { ok: false, error: DEPOSIT_OVERPAYMENT_MIGRATION_HINT };
    }
    return { ok: false, error: "儲存結帳項目、付款或錢包扣抵失敗，請稍後再試。" };
  }

  // 商品售出：庫存模式扣減庫存並記庫存紀錄；簡單模式只累計售出數量
  const appliedProductSales: {
    productId: string;
    previousStock: number;
    previousSold: number;
  }[] = [];
  const revertProductSales = async () => {
    for (const applied of [...appliedProductSales].reverse()) {
      await supabase
        .from("products")
        .update({
          stock_quantity: applied.previousStock,
          sold_count: applied.previousSold,
          updated_at: nowIso,
        })
        .eq("id", applied.productId)
        .eq("shop_id", shop.id);
    }
    await supabase
      .from("product_stock_logs")
      .delete()
      .eq("shop_id", shop.id)
      .eq("checkout_id", checkoutId);
  };

  if (productQuantities.size > 0 && shop.productMode !== "off") {
    for (const [productId, quantity] of productQuantities) {
      const product = productRows.get(productId);
      if (!product) continue;
      const previousStock = product.stock_quantity;
      const previousSold = product.sold_count;
      const nextStock =
        shop.productMode === "inventory"
          ? Math.max(0, previousStock - quantity)
          : previousStock;
      const deducted =
        shop.productMode === "inventory" ? previousStock - nextStock : 0;

      const { error: updateProductError } = await supabase
        .from("products")
        .update({
          stock_quantity: nextStock,
          sold_count: previousSold + quantity,
          updated_at: nowIso,
        })
        .eq("id", productId)
        .eq("shop_id", shop.id);
      if (updateProductError) {
        await revertProductSales();
        await rollback();
        return {
          ok: false,
          error: isMissingProductsError(updateProductError)
            ? PRODUCT_MIGRATION_HINT
            : "更新商品庫存失敗，請稍後再試。",
        };
      }
      appliedProductSales.push({ productId, previousStock, previousSold });

      if (deducted > 0) {
        const { error: stockLogError } = await supabase
          .from("product_stock_logs")
          .insert({
            shop_id: shop.id,
            product_id: productId,
            change_qty: -deducted,
            balance_after: nextStock,
            reason: "sale",
            note: inventoryOverride
              ? "結帳售出（庫存不足覆寫）"
              : "結帳售出",
            operator: "管理員",
            checkout_id: checkoutId,
          });
        if (stockLogError) {
          await revertProductSales();
          await rollback();
          return {
            ok: false,
            error: isMissingProductsError(stockLogError)
              ? PRODUCT_MIGRATION_HINT
              : "寫入商品庫存紀錄失敗，請稍後再試。",
          };
        }
      }
      product.stock_quantity = nextStock;
      product.sold_count = previousSold + quantity;
    }
  }

  if (appointmentId) {
    const { data: updatedAppointments, error: updateError } = await supabase
      .from("appointments")
      .update({
        status: "completed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", appointmentId)
      .eq("shop_id", shop.id)
      .eq("status", "confirmed")
      .select("id");

    if (updateError || !updatedAppointments || updatedAppointments.length === 0) {
      await revertProductSales();
      await rollback();
      return { ok: false, error: "預約狀態已變更，請重新整理後再試。" };
    }
  }

  const walletChanges: {
    account: WalletAccount;
    changeAmount: number;
    balanceAfter: number;
  }[] = [];
  if (storedUsed > 0 && balances) {
    walletChanges.push({
      account: "stored_value",
      changeAmount: -storedUsed,
      balanceAfter: balances.stored_value - storedUsed,
    });
  }
  if (voucherUsed > 0 && balances) {
    walletChanges.push({
      account: "product_voucher",
      changeAmount: -voucherUsed,
      balanceAfter: balances.product_voucher - voucherUsed,
    });
  }
  if (courseDeducted && balances) {
    walletChanges.push({
      account: "course_sessions",
      changeAmount: -1,
      balanceAfter: balances.course_sessions - 1,
    });
  }
  if (
    overpayDisposition === "stored_value" &&
    overpaidDeposit > 0 &&
    overpayStoredBefore !== null
  ) {
    walletChanges.push({
      account: "stored_value",
      changeAmount: overpaidDeposit,
      balanceAfter: overpayStoredBefore + overpaidDeposit,
    });
  }

  try {
    await scheduleCheckoutNotifications(supabase, {
      shopId: shop.id,
      customerId,
      appointmentId,
      serviceId: appointmentServiceId,
      walletChanges,
      note: "結帳完成",
    });
  } catch {
    // 通知錯誤不影響結帳結果
  }

  revalidatePath("/admin/calendar");
  revalidatePath("/admin/reports/daily");
  revalidatePath("/admin/customers");
  revalidatePath("/admin/products");
  revalidatePath("/");
  if (customerId) revalidatePath(`/admin/customers/${customerId}`);

  return { ok: true, checkoutId, date: todayInTaipei() };
}

export async function voidCheckoutAction(input: {
  checkoutId: string;
}): Promise<VoidCheckoutResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  }

  const shop = await getAdminShopSettings();
  if (!shop) {
    return { ok: false, error: "找不到目前店家資料。" };
  }

  const checkoutId =
    typeof input.checkoutId === "string" ? input.checkoutId.trim() : "";
  if (!checkoutId) {
    return { ok: false, error: "缺少結帳編號。" };
  }

  const { data: checkout, error: checkoutError } = await supabase
    .from("checkouts")
    .select("id, status, appointment_id")
    .eq("id", checkoutId)
    .eq("shop_id", shop.id)
    .maybeSingle();

  if (checkoutError) {
    if (isMissingCheckoutTable(checkoutError)) {
      return {
        ok: false,
        error:
          "資料庫尚未套用結帳 migration，請先執行 supabase/migrations/20261221_0007_checkout.sql。",
      };
    }
    return { ok: false, error: "讀取結帳紀錄失敗，請稍後再試。" };
  }
  if (!checkout) {
    return { ok: false, error: "找不到這筆結帳紀錄。" };
  }
  if (checkout.status !== "completed") {
    return { ok: false, error: "只有已完成的結帳可以作廢。" };
  }

  // 取得此結帳關聯的錢包流水（服務扣抵或儲值/購課），作廢時全部以反向 ledger 沖回
  type CheckoutLedgerRow = {
    id: string;
    customer_id: string;
    account: WalletAccount;
    change_amount: number;
    kind: string;
    operator_staff_id: string | null;
    created_at: string;
  };
  const { data: ledgerData, error: ledgerError } = await supabase
    .from("wallet_ledger")
    .select(
      "id, customer_id, account, change_amount, kind, operator_staff_id, created_at",
    )
    .eq("shop_id", shop.id)
    .eq("checkout_id", checkoutId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });

  let ledgerRows: CheckoutLedgerRow[] = [];
  if (ledgerError) {
    if (!isMissingWalletTable(ledgerError)) {
      return { ok: false, error: "讀取錢包流水失敗，請稍後再試。" };
    }
  } else {
    ledgerRows = (ledgerData ?? []) as CheckoutLedgerRow[];
  }

  const alreadyReversed = ledgerRows.some((row) => row.kind === "refund");
  const originalRows = ledgerRows.filter(
    (row) => row.kind !== "refund" && Number(row.change_amount) !== 0,
  );

  const reverseRows: {
    shop_id: string;
    customer_id: string;
    account: WalletAccount;
    change_amount: number;
    balance_after: number;
    kind: string;
    note: string;
    checkout_id: string;
    operator_staff_id: string | null;
  }[] = [];

  if (originalRows.length > 0 && !alreadyReversed) {
    const customerIds = Array.from(
      new Set(originalRows.map((row) => row.customer_id)),
    );
    for (const custId of customerIds) {
      const balancesResult = await getWalletBalances(supabase, shop.id, custId);
      if (!balancesResult.ok) {
        return { ok: false, error: balancesResult.error };
      }
      const customerRows = originalRows.filter(
        (item) => item.customer_id === custId,
      );

      // 沖回正向流水（儲值／購課）會扣回餘額，先檢查餘額是否足夠，不足就擋下
      for (const account of [
        "stored_value",
        "product_voucher",
        "course_sessions",
      ] as WalletAccount[]) {
        const required = customerRows
          .filter(
            (row) =>
              row.account === account && Number(row.change_amount) > 0,
          )
          .reduce((sum, row) => sum + Number(row.change_amount), 0);
        if (required > 0 && balancesResult.balances[account] < required) {
          return {
            ok: false,
            error: `無法作廢：${WALLET_ACCOUNT_LABELS[account]}餘額不足沖回（需沖回 ${formatWalletAmount(account, required)}，目前餘額 ${formatWalletAmount(account, balancesResult.balances[account])}），請先處理餘額後再作廢。`,
          };
        }
      }

      const running = { ...balancesResult.balances };
      for (const row of customerRows) {
        const account = row.account;
        if (!(account in running)) continue;
        const reverseAmount = -Number(row.change_amount);
        running[account] += reverseAmount;
        if (running[account] < 0) {
          return {
            ok: false,
            error: `無法作廢：${WALLET_ACCOUNT_LABELS[account]}餘額不足沖回，請先處理餘額後再作廢。`,
          };
        }
        reverseRows.push({
          shop_id: shop.id,
          customer_id: custId,
          account,
          change_amount: reverseAmount,
          balance_after: running[account],
          kind: "refund",
          note: `作廢結帳沖回${WALLET_ACCOUNT_LABELS[account] ?? ""}`,
          checkout_id: checkoutId,
          operator_staff_id: row.operator_staff_id ?? null,
        });
      }
    }
  }

  // M49 訂金多付處理與未消費訂金流水，作廢時一併還原
  type OverpayActionRow = {
    id: string;
    disposition: DepositOverpaymentDisposition;
    refund_method: DepositRefundMethod | null;
    amount: number;
    status: "active" | "reversed";
  };
  let overpayAction: OverpayActionRow | null = null;
  const { data: overpayData, error: overpayError } = await supabase
    .from("deposit_overpayment_actions")
    .select("id, disposition, refund_method, amount, status")
    .eq("shop_id", shop.id)
    .eq("checkout_id", checkoutId)
    .maybeSingle();
  if (overpayError) {
    if (!isMissingDepositOverpaymentError(overpayError)) {
      return { ok: false, error: "讀取訂金多付紀錄失敗，請稍後再試。" };
    }
  } else if (overpayData) {
    overpayAction = overpayData as OverpayActionRow;
  }

  type DepositCreditRow = {
    id: string;
    customer_id: string;
    change_amount: number;
    kind: string;
    operator_staff_id: string | null;
  };
  const { data: creditData, error: creditError } = await supabase
    .from("deposit_credit_ledger")
    .select("id, customer_id, change_amount, kind, operator_staff_id")
    .eq("shop_id", shop.id)
    .eq("checkout_id", checkoutId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  let creditRows: DepositCreditRow[] = [];
  if (creditError) {
    if (!isMissingDepositOverpaymentError(creditError)) {
      return { ok: false, error: "讀取未消費訂金流水失敗，請稍後再試。" };
    }
  } else {
    creditRows = (creditData ?? []) as DepositCreditRow[];
  }
  const alreadyCreditReversed = creditRows.some(
    (row) => row.kind === "void_reverse",
  );
  const creditOriginalRows = creditRows.filter(
    (row) => row.kind !== "void_reverse" && Number(row.change_amount) !== 0,
  );
  const creditReverseRows: {
    shop_id: string;
    customer_id: string;
    checkout_id: string;
    appointment_id: string | null;
    change_amount: number;
    kind: "void_reverse";
    note: string;
    operator_name: string;
    operator_staff_id: string | null;
  }[] = [];
  if (creditOriginalRows.length > 0 && !alreadyCreditReversed) {
    const creditCustomerIds = Array.from(
      new Set(creditOriginalRows.map((row) => row.customer_id)),
    );
    for (const custId of creditCustomerIds) {
      const creditBalanceResult = await getDepositCreditBalance(
        supabase,
        shop.id,
        custId,
      );
      if (!creditBalanceResult.ok) {
        return { ok: false, error: creditBalanceResult.error };
      }
      let runningCredit = creditBalanceResult.balance;
      for (const row of creditOriginalRows.filter(
        (item) => item.customer_id === custId,
      )) {
        const reverseAmount = -Number(row.change_amount);
        if (runningCredit + reverseAmount < 0) {
          return {
            ok: false,
            error: `無法作廢：未消費訂金餘額不足沖回（需沖回 ${formatTwd(-reverseAmount)}，目前餘額 ${formatTwd(runningCredit)}），請先處理餘額後再作廢。`,
          };
        }
        runningCredit += reverseAmount;
        creditReverseRows.push({
          shop_id: shop.id,
          customer_id: custId,
          checkout_id: checkoutId,
          appointment_id: checkout.appointment_id ?? null,
          change_amount: reverseAmount,
          kind: "void_reverse",
          note:
            row.kind === "use"
              ? "作廢結帳返還未消費訂金"
              : "作廢結帳沖回保留訂金",
          operator_name: "管理員",
          operator_staff_id: row.operator_staff_id ?? null,
        });
      }
    }
  }

  const nowIso = new Date().toISOString();

  // 作廢商品：依售出時實際扣減的庫存量回補（庫存模式），並把售出數量扣回（含簡單模式）
  const appliedRestores: {
    productId: string;
    previousStock: number;
    previousSold: number;
  }[] = [];
  const revertProductRestores = async () => {
    for (const applied of [...appliedRestores].reverse()) {
      await supabase
        .from("products")
        .update({
          stock_quantity: applied.previousStock,
          sold_count: applied.previousSold,
          updated_at: nowIso,
        })
        .eq("id", applied.productId)
        .eq("shop_id", shop.id);
    }
    await supabase
      .from("product_stock_logs")
      .delete()
      .eq("shop_id", shop.id)
      .eq("checkout_id", checkoutId)
      .eq("reason", "void_return");
  };

  const soldByProduct = new Map<string, number>();
  const restoreByProduct = new Map<string, number>();
  const { data: productItemRows } = await supabase
    .from("checkout_items")
    .select("product_id, quantity")
    .eq("shop_id", shop.id)
    .eq("checkout_id", checkoutId)
    .eq("kind", "product")
    .not("product_id", "is", null);
  for (const row of (productItemRows ?? []) as {
    product_id: string | null;
    quantity: number;
  }[]) {
    if (!row.product_id) continue;
    soldByProduct.set(
      row.product_id,
      (soldByProduct.get(row.product_id) ?? 0) + Math.max(0, Number(row.quantity) || 0),
    );
  }
  const { data: saleLogRows } = await supabase
    .from("product_stock_logs")
    .select("product_id, change_qty")
    .eq("shop_id", shop.id)
    .eq("checkout_id", checkoutId)
    .eq("reason", "sale");
  for (const row of (saleLogRows ?? []) as {
    product_id: string;
    change_qty: number;
  }[]) {
    if (!row.product_id) continue;
    restoreByProduct.set(
      row.product_id,
      (restoreByProduct.get(row.product_id) ?? 0) + Math.abs(Number(row.change_qty) || 0),
    );
  }

  const productRestoreIds = Array.from(
    new Set([...soldByProduct.keys(), ...restoreByProduct.keys()]),
  );
  if (productRestoreIds.length > 0) {
    const { data: productRows, error: productRowsError } = await supabase
      .from("products")
      .select("id, stock_quantity, sold_count")
      .eq("shop_id", shop.id)
      .in("id", productRestoreIds);
    if (productRowsError) {
      return {
        ok: false,
        error: isMissingProductsError(productRowsError)
          ? PRODUCT_MIGRATION_HINT
          : "讀取商品庫存失敗，請稍後再試。",
      };
    }
    const productMap = new Map(
      ((productRows ?? []) as {
        id: string;
        stock_quantity: number;
        sold_count: number;
      }[]).map((row) => [row.id, row]),
    );
    for (const productId of productRestoreIds) {
      const product = productMap.get(productId);
      if (!product) continue;
      const previousStock = Math.max(0, Number(product.stock_quantity) || 0);
      const previousSold = Math.max(0, Number(product.sold_count) || 0);
      const restoreQty = restoreByProduct.get(productId) ?? 0;
      const soldQty = soldByProduct.get(productId) ?? 0;
      if (restoreQty === 0 && soldQty === 0) continue;
      const nextStock = previousStock + restoreQty;
      const nextSold = Math.max(0, previousSold - soldQty);

      const { error: updateProductError } = await supabase
        .from("products")
        .update({
          stock_quantity: nextStock,
          sold_count: nextSold,
          updated_at: nowIso,
        })
        .eq("id", productId)
        .eq("shop_id", shop.id);
      if (updateProductError) {
        await revertProductRestores();
        return {
          ok: false,
          error: isMissingProductsError(updateProductError)
            ? PRODUCT_MIGRATION_HINT
            : "回補商品庫存失敗，請稍後再試。",
        };
      }
      appliedRestores.push({ productId, previousStock, previousSold });

      if (restoreQty > 0) {
        const { error: restoreLogError } = await supabase
          .from("product_stock_logs")
          .insert({
            shop_id: shop.id,
            product_id: productId,
            change_qty: restoreQty,
            balance_after: nextStock,
            reason: "void_return",
            note: "作廢結帳回補",
            operator: "管理員",
            checkout_id: checkoutId,
          });
        if (restoreLogError) {
          await revertProductRestores();
          return {
            ok: false,
            error: isMissingProductsError(restoreLogError)
              ? PRODUCT_MIGRATION_HINT
              : "寫入作廢回補紀錄失敗，請稍後再試。",
          };
        }
      }
    }
  }

  const { data: voidedRows, error: voidError } = await supabase
    .from("checkouts")
    .update({ status: "voided", updated_at: nowIso })
    .eq("id", checkout.id)
    .eq("shop_id", shop.id)
    .eq("status", "completed")
    .select("id");

  if (voidError || !voidedRows || voidedRows.length === 0) {
    await revertProductRestores();
    return { ok: false, error: "作廢結帳失敗，請稍後再試。" };
  }

  if (reverseRows.length > 0) {
    const { error: reverseError } = await supabase
      .from("wallet_ledger")
      .insert(reverseRows);
    if (reverseError) {
      await supabase
        .from("checkouts")
        .update({ status: "completed", updated_at: nowIso })
        .eq("id", checkout.id)
        .eq("shop_id", shop.id);
      await revertProductRestores();
      return { ok: false, error: "沖回錢包扣抵失敗，請稍後再試。" };
    }
  }

  let overpayActionReversed = false;
  const rollbackVoidEffects = async () => {
    if (creditReverseRows.length > 0) {
      await supabase
        .from("deposit_credit_ledger")
        .delete()
        .eq("checkout_id", checkoutId)
        .eq("kind", "void_reverse");
    }
    if (overpayActionReversed && overpayAction) {
      await supabase
        .from("deposit_overpayment_actions")
        .update({ status: "active", reversed_at: null, reversed_by: null })
        .eq("id", overpayAction.id)
        .eq("shop_id", shop.id);
    }
    if (reverseRows.length > 0) {
      await supabase
        .from("wallet_ledger")
        .delete()
        .eq("checkout_id", checkoutId)
        .eq("kind", "refund");
    }
    await supabase
      .from("checkouts")
      .update({ status: "completed", updated_at: nowIso })
      .eq("id", checkout.id)
      .eq("shop_id", shop.id);
    await revertProductRestores();
  };

  if (creditReverseRows.length > 0) {
    const { error: creditReverseError } = await supabase
      .from("deposit_credit_ledger")
      .insert(creditReverseRows);
    if (creditReverseError) {
      await rollbackVoidEffects();
      return {
        ok: false,
        error: isMissingDepositOverpaymentError(creditReverseError)
          ? DEPOSIT_OVERPAYMENT_MIGRATION_HINT
          : "沖回未消費訂金失敗，請稍後再試。",
      };
    }
  }

  if (overpayAction && overpayAction.status === "active") {
    const { data: reversedActions, error: reverseOverpayError } =
      await supabase
        .from("deposit_overpayment_actions")
        .update({
          status: "reversed",
          reversed_at: nowIso,
          reversed_by: "管理員",
        })
        .eq("id", overpayAction.id)
        .eq("shop_id", shop.id)
        .eq("status", "active")
        .select("id");
    if (
      reverseOverpayError ||
      !reversedActions ||
      reversedActions.length === 0
    ) {
      await rollbackVoidEffects();
      return {
        ok: false,
        error: isMissingDepositOverpaymentError(reverseOverpayError)
          ? DEPOSIT_OVERPAYMENT_MIGRATION_HINT
          : "還原訂金多付處理失敗，請稍後再試。",
      };
    }
    overpayActionReversed = true;
  }

  if (checkout.appointment_id) {
    const { error: appointmentError } = await supabase
      .from("appointments")
      .update({ status: "confirmed", updated_at: nowIso })
      .eq("id", checkout.appointment_id)
      .eq("shop_id", shop.id)
      .eq("status", "completed");

    if (appointmentError) {
      await rollbackVoidEffects();
      return { ok: false, error: "更新預約狀態失敗，請稍後再試。" };
    }
  }

  if (reverseRows.length > 0) {
    const changesByCustomer = new Map<
      string,
      { account: WalletAccount; changeAmount: number; balanceAfter: number }[]
    >();
    for (const row of reverseRows) {
      const list = changesByCustomer.get(row.customer_id) ?? [];
      list.push({
        account: row.account,
        changeAmount: row.change_amount,
        balanceAfter: row.balance_after,
      });
      changesByCustomer.set(row.customer_id, list);
    }
    for (const [custId, changes] of changesByCustomer) {
      try {
        await scheduleWalletChangeNotification(supabase, {
          shopId: shop.id,
          customerId: custId,
          changes,
          note: "作廢結帳沖回錢包餘額",
        });
      } catch {
        // 通知錯誤不影響作廢結果
      }
    }
  }

  revalidatePath("/admin/calendar");
  revalidatePath("/admin/reports/daily");
  revalidatePath("/admin/customers");
  revalidatePath("/admin/products");
  revalidatePath("/");
  const affectedCustomerIds = Array.from(
    new Set([
      ...originalRows.map((row) => row.customer_id),
      ...reverseRows.map((row) => row.customer_id),
    ]),
  );
  for (const custId of affectedCustomerIds) {
    revalidatePath(`/admin/customers/${custId}`);
  }

  return { ok: true };
}
