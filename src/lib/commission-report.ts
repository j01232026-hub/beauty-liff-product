import {
  COMMISSION_CATEGORY_KEYS,
  COMMISSION_CATEGORY_LABELS,
  COMMISSION_MIGRATION_HINT,
  STAFF_LOG_SOURCE_LABELS,
  inferCommissionCategory,
  isCommissionCategoryKey,
  normalizeCommissionRate,
  pickOwnerStaffId,
  type CommissionCategoryKey,
  type CommissionPeriod,
} from "./commission";
import { isoToTaipeiParts, taipeiDayRange } from "./calendar";
import { getSupabaseAdmin } from "./supabase-admin";

const PAYMENT_LABELS: Record<string, string> = {
  cash: "現金",
  line_pay: "LINE Pay",
  transfer: "轉帳",
  card: "刷卡",
};

export type CommissionStaffOption = {
  id: string;
  name: string;
  isOwner: boolean;
};

export type CommissionCategorySummary = {
  key: CommissionCategoryKey;
  label: string;
  count: number;
  business: number;
  commission: number;
};

export type CommissionDetailRow = {
  id: string;
  checkoutId: string;
  date: string;
  time: string;
  itemName: string;
  categoryKey: CommissionCategoryKey;
  categoryLabel: string;
  business: number;
  rate: number;
  commission: number;
};

export type CommissionReport = {
  staff: CommissionStaffOption | null;
  staffList: CommissionStaffOption[];
  period: CommissionPeriod;
  from: string;
  to: string;
  commissionEnabled: boolean;
  defaultRate: number;
  totals: {
    business: number;
    commission: number;
    count: number;
  };
  categories: CommissionCategorySummary[];
  details: CommissionDetailRow[];
  empty: boolean;
};

type StaffRow = {
  id: string;
  display_name: string | null;
  is_active: boolean | null;
  is_service_provider: boolean | null;
  permissions: unknown;
};

type CheckoutRow = {
  id: string;
  created_at: string;
  customer_id: string | null;
  appointment_id: string | null;
  status: string;
};

type SnapshotItemRow = {
  id: string;
  checkout_id: string;
  staff_id: string | null;
  name: string;
  kind: string;
  commission_category: string | null;
  commission_base: number | null;
  commission_rate: number | null;
  commission_amount: number | null;
  commission_excluded: boolean | null;
};

type ShopCommissionConfig = {
  defaultRate: number;
  enabled: boolean;
};

function isMissingCommissionError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  return /commission_|checkout_staff_logs|staff_commission_rates|relation .* does not exist|could not find the (table|column)|column .* does not exist/i.test(
    error.message ?? "",
  );
}

async function loadShopCommissionConfig(
  shopId: string,
): Promise<{ ok: true; config: ShopCommissionConfig } | { ok: false; error: string }> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  const { data, error } = await supabase
    .from("shops")
    .select("commission_default_rate, commission_enabled")
    .eq("id", shopId)
    .maybeSingle();
  if (error) {
    return {
      ok: false,
      error: isMissingCommissionError(error)
        ? COMMISSION_MIGRATION_HINT
        : "讀取店家抽成設定失敗，請稍後再試。",
    };
  }
  const row = (data ?? {}) as {
    commission_default_rate?: number | null;
    commission_enabled?: boolean | null;
  };
  return {
    ok: true,
    config: {
      defaultRate: normalizeCommissionRate(row.commission_default_rate),
      enabled: row.commission_enabled !== false,
    },
  };
}

function buildStaffList(rows: StaffRow[]): CommissionStaffOption[] {
  const ownerId = pickOwnerStaffId(
    rows.map((row) => ({
      id: row.id,
      is_active: row.is_active,
      permissions: row.permissions,
    })),
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.display_name || "未命名人員",
    isOwner: row.id === ownerId,
  }));
}

export async function loadCommissionReport(input: {
  shopId: string;
  period: CommissionPeriod;
  from: string;
  to: string;
  staffId?: string | null;
}): Promise<{ ok: true; report: CommissionReport } | { ok: false; error: string }> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const configResult = await loadShopCommissionConfig(input.shopId);
  if (!configResult.ok) return configResult;

  const { data: staffData, error: staffError } = await supabase
    .from("staff_members")
    .select("id, display_name, is_active, is_service_provider, permissions")
    .eq("shop_id", input.shopId)
    .order("created_at", { ascending: true });
  if (staffError) {
    return { ok: false, error: "讀取美容師資料失敗，請稍後再試。" };
  }
  const staffRows = (staffData ?? []) as unknown as StaffRow[];
  const staffList = buildStaffList(staffRows);
  const owner = staffList.find((staff) => staff.isOwner) ?? staffList[0] ?? null;
  const requestedStaff = input.staffId
    ? staffList.find((staff) => staff.id === input.staffId) ?? null
    : null;
  const selectedStaff = requestedStaff ?? owner;

  const startIso = taipeiDayRange(input.from).startIso;
  const endIso = taipeiDayRange(input.to).endIso;

  const { data: checkoutData, error: checkoutError } = await supabase
    .from("checkouts")
    .select("id, created_at, customer_id, appointment_id, status")
    .eq("shop_id", input.shopId)
    .eq("status", "completed")
    .gte("created_at", startIso)
    .lt("created_at", endIso);
  if (checkoutError) {
    return { ok: false, error: "讀取結帳資料失敗，請稍後再試。" };
  }
  const checkouts = (checkoutData ?? []) as unknown as CheckoutRow[];
  const checkoutById = new Map(checkouts.map((row) => [row.id, row]));

  let items: SnapshotItemRow[] = [];
  if (checkouts.length > 0) {
    const { data: itemData, error: itemError } = await supabase
      .from("checkout_items")
      .select(
        "id, checkout_id, staff_id, name, kind, commission_category, commission_base, commission_rate, commission_amount, commission_excluded",
      )
      .eq("shop_id", input.shopId)
      .in(
        "checkout_id",
        checkouts.map((row) => row.id),
      );
    if (itemError) {
      return {
        ok: false,
        error: isMissingCommissionError(itemError)
          ? COMMISSION_MIGRATION_HINT
          : "讀取抽成明細失敗，請稍後再試。",
      };
    }
    items = (itemData ?? []) as unknown as SnapshotItemRow[];
  }

  const categoryMap = new Map<
    CommissionCategoryKey,
    CommissionCategorySummary
  >();
  for (const key of COMMISSION_CATEGORY_KEYS) {
    categoryMap.set(key, {
      key,
      label: COMMISSION_CATEGORY_LABELS[key],
      count: 0,
      business: 0,
      commission: 0,
    });
  }

  const details: CommissionDetailRow[] = [];
  let totalBusiness = 0;
  let totalCommission = 0;

  const sortedItems = [...items].sort((a, b) => {
    const aCheckout = checkoutById.get(a.checkout_id);
    const bCheckout = checkoutById.get(b.checkout_id);
    return (
      Date.parse(bCheckout?.created_at ?? "") -
      Date.parse(aCheckout?.created_at ?? "")
    );
  });

  for (const item of sortedItems) {
    if (!selectedStaff || item.staff_id !== selectedStaff.id) continue;
    if (item.commission_excluded) continue;
    if (item.commission_base === null || item.commission_base === undefined) {
      continue;
    }
    const business = Math.max(0, Math.round(Number(item.commission_base) || 0));
    if (business <= 0) continue;
    const checkout = checkoutById.get(item.checkout_id);
    if (!checkout) continue;
    const categoryKey: CommissionCategoryKey = isCommissionCategoryKey(
      item.commission_category,
    )
      ? item.commission_category
      : inferCommissionCategory({ kind: item.kind, name: item.name });
    const rate = normalizeCommissionRate(item.commission_rate);
    const commission = Math.max(
      0,
      Math.round(Number(item.commission_amount) || 0),
    );
    const parts = isoToTaipeiParts(checkout.created_at);
    details.push({
      id: item.id,
      checkoutId: item.checkout_id,
      date: parts.date,
      time: parts.time,
      itemName: item.name,
      categoryKey,
      categoryLabel: COMMISSION_CATEGORY_LABELS[categoryKey],
      business,
      rate,
      commission,
    });
    totalBusiness += business;
    totalCommission += commission;
    const summary = categoryMap.get(categoryKey);
    if (summary) {
      summary.count += 1;
      summary.business += business;
      summary.commission += commission;
    }
  }

  const categories = COMMISSION_CATEGORY_KEYS.map(
    (key) => categoryMap.get(key) as CommissionCategorySummary,
  ).filter((row) => row.count > 0);

  const report: CommissionReport = {
    staff: selectedStaff,
    staffList,
    period: input.period,
    from: input.from,
    to: input.to,
    commissionEnabled: configResult.config.enabled,
    defaultRate: configResult.config.defaultRate,
    totals: {
      business: totalBusiness,
      commission: totalCommission,
      count: details.length,
    },
    categories,
    details,
    empty: details.length === 0,
  };

  return { ok: true, report };
}

export async function loadCommissionSetup(shopId: string): Promise<
  | {
      ok: true;
      defaultRate: number;
      enabled: boolean;
      staffList: CommissionStaffOption[];
      rates: { staff_id: string; category_key: CommissionCategoryKey; rate: number }[];
    }
  | { ok: false; error: string }
> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const configResult = await loadShopCommissionConfig(shopId);
  if (!configResult.ok) return configResult;

  const [staffResult, ratesResult] = await Promise.all([
    supabase
      .from("staff_members")
      .select("id, display_name, is_active, is_service_provider, permissions")
      .eq("shop_id", shopId)
      .eq("is_active", true)
      .order("created_at", { ascending: true }),
    supabase
      .from("staff_commission_rates")
      .select("staff_id, category_key, rate")
      .eq("shop_id", shopId),
  ]);

  if (staffResult.error) {
    return { ok: false, error: "讀取美容師資料失敗，請稍後再試。" };
  }
  if (ratesResult.error) {
    return {
      ok: false,
      error: isMissingCommissionError(ratesResult.error)
        ? COMMISSION_MIGRATION_HINT
        : "讀取抽成比例失敗，請稍後再試。",
    };
  }

  const allStaff = (staffResult.data ?? []) as unknown as StaffRow[];
  const serviceProviders = allStaff.filter(
    (row) => row.is_service_provider !== false,
  );
  const staffList = buildStaffList(
    serviceProviders.length > 0 ? serviceProviders : allStaff,
  );
  const rates = ((ratesResult.data ?? []) as {
    staff_id: string;
    category_key: string;
    rate: number;
  }[])
    .filter((row) => isCommissionCategoryKey(row.category_key))
    .map((row) => ({
      staff_id: row.staff_id,
      category_key: row.category_key as CommissionCategoryKey,
      rate: normalizeCommissionRate(row.rate),
    }));

  return {
    ok: true,
    defaultRate: configResult.config.defaultRate,
    enabled: configResult.config.enabled,
    staffList,
    rates,
  };
}

export type CommissionCheckoutDetail = {
  checkout: {
    id: string;
    date: string;
    time: string;
    status: "completed" | "voided" | string;
    customerName: string;
    subtotal: number;
    discount: number;
    total: number;
    note: string | null;
  };
  commissionEnabled: boolean;
  items: {
    id: string;
    name: string;
    kind: string;
    quantity: number;
    amount: number;
    staffName: string;
    categoryLabel: string;
    business: number | null;
    rate: number | null;
    commission: number | null;
    hasSnapshot: boolean;
  }[];
  payments: { id: string; methodLabel: string; amount: number }[];
  logs: {
    id: string;
    itemName: string;
    fromName: string;
    toName: string;
    sourceLabel: string;
    date: string;
    time: string;
  }[];
  totals: { business: number; commission: number };
};

export async function loadCommissionCheckoutDetail(
  shopId: string,
  checkoutId: string,
): Promise<{ ok: true; detail: CommissionCheckoutDetail } | { ok: false; error: string }> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const configResult = await loadShopCommissionConfig(shopId);
  if (!configResult.ok) return configResult;

  const { data: checkoutData, error: checkoutError } = await supabase
    .from("checkouts")
    .select(
      "id, appointment_id, customer_id, staff_id, subtotal, discount, total, status, note, created_at",
    )
    .eq("id", checkoutId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (checkoutError) {
    return { ok: false, error: "讀取結帳單失敗，請稍後再試。" };
  }
  const checkout = checkoutData as {
    id: string;
    appointment_id: string | null;
    customer_id: string | null;
    staff_id: string | null;
    subtotal: number;
    discount: number;
    total: number;
    status: string;
    note: string | null;
    created_at: string;
  } | null;
  if (!checkout) return { ok: false, error: "找不到這筆結帳單。" };

  const [itemsResult, paymentsResult, logsResult, staffResult] =
    await Promise.all([
      supabase
        .from("checkout_items")
        .select(
          "id, name, kind, quantity, amount, staff_id, commission_category, commission_base, commission_rate, commission_amount",
        )
        .eq("shop_id", shopId)
        .eq("checkout_id", checkoutId),
      supabase
        .from("checkout_payments")
        .select("id, method, amount")
        .eq("shop_id", shopId)
        .eq("checkout_id", checkoutId),
      supabase
        .from("checkout_staff_logs")
        .select("id, item_name, from_staff_id, to_staff_id, source, created_at")
        .eq("shop_id", shopId)
        .eq("checkout_id", checkoutId)
        .order("created_at", { ascending: true }),
      supabase
        .from("staff_members")
        .select("id, display_name")
        .eq("shop_id", shopId),
    ]);

  if (itemsResult.error) {
    return {
      ok: false,
      error: isMissingCommissionError(itemsResult.error)
        ? COMMISSION_MIGRATION_HINT
        : "讀取結帳項目失敗，請稍後再試。",
    };
  }
  if (paymentsResult.error || logsResult.error || staffResult.error) {
    return {
      ok: false,
      error: logsResult.error && isMissingCommissionError(logsResult.error)
        ? COMMISSION_MIGRATION_HINT
        : "讀取結帳單資料失敗，請稍後再試。",
    };
  }

  const staffNameById = new Map(
    ((staffResult.data ?? []) as { id: string; display_name: string | null }[]).map(
      (row) => [row.id, row.display_name || "未命名人員"],
    ),
  );

  let customerName = "散客";
  if (checkout.appointment_id) {
    const { data: appointment } = await supabase
      .from("appointments")
      .select("customer_name")
      .eq("id", checkout.appointment_id)
      .eq("shop_id", shopId)
      .maybeSingle();
    const appointmentName = (appointment as { customer_name?: string | null } | null)
      ?.customer_name?.trim();
    if (appointmentName) customerName = appointmentName;
  }
  if (customerName === "散客" && checkout.customer_id) {
    const { data: customer } = await supabase
      .from("customers")
      .select("id, name")
      .eq("id", checkout.customer_id)
      .eq("shop_id", shopId)
      .maybeSingle();
    const name = (customer as { name?: string | null } | null)?.name?.trim();
    if (name) customerName = name;
  }

  let totalBusiness = 0;
  let totalCommission = 0;
  const items = ((itemsResult.data ?? []) as {
    id: string;
    name: string;
    kind: string;
    quantity: number;
    amount: number;
    staff_id: string | null;
    commission_category: string | null;
    commission_base: number | null;
    commission_rate: number | null;
    commission_amount: number | null;
  }[]).map((item) => {
    const hasSnapshot =
      item.commission_base !== null && item.commission_base !== undefined;
    const business = hasSnapshot
      ? Math.max(0, Math.round(Number(item.commission_base) || 0))
      : null;
    const rate = hasSnapshot
      ? normalizeCommissionRate(item.commission_rate)
      : null;
    const commission = hasSnapshot
      ? Math.max(0, Math.round(Number(item.commission_amount) || 0))
      : null;
    if (business !== null) totalBusiness += business;
    if (commission !== null) totalCommission += commission;
    const categoryKey = isCommissionCategoryKey(item.commission_category)
      ? item.commission_category
      : inferCommissionCategory({ kind: item.kind, name: item.name });
    return {
      id: item.id,
      name: item.name,
      kind: item.kind,
      quantity: Math.max(1, Number(item.quantity) || 1),
      amount: Math.max(0, Math.round(Number(item.amount) || 0)),
      staffName:
        (item.staff_id ? staffNameById.get(item.staff_id) : null) ??
        (checkout.staff_id ? staffNameById.get(checkout.staff_id) : null) ??
        "未指定",
      categoryLabel: COMMISSION_CATEGORY_LABELS[categoryKey],
      business,
      rate,
      commission,
      hasSnapshot,
    };
  });

  const parts = isoToTaipeiParts(checkout.created_at);
  const payments = ((paymentsResult.data ?? []) as {
    id: string;
    method: string;
    amount: number;
  }[]).map((row) => ({
    id: row.id,
    methodLabel: PAYMENT_LABELS[row.method] ?? row.method,
    amount: Math.round(Number(row.amount) || 0),
  }));

  const logs = ((logsResult.data ?? []) as {
    id: string;
    item_name: string;
    from_staff_id: string | null;
    to_staff_id: string | null;
    source: string;
    created_at: string;
  }[]).map((row) => {
    const logParts = isoToTaipeiParts(row.created_at);
    return {
      id: row.id,
      itemName: row.item_name || "—",
      fromName: (row.from_staff_id ? staffNameById.get(row.from_staff_id) : null) ?? "未指定",
      toName: (row.to_staff_id ? staffNameById.get(row.to_staff_id) : null) ?? "未指定",
      sourceLabel: STAFF_LOG_SOURCE_LABELS[row.source] ?? "結帳歸屬",
      date: logParts.date,
      time: logParts.time,
    };
  });

  return {
    ok: true,
    detail: {
      checkout: {
        id: checkout.id,
        date: parts.date,
        time: parts.time,
        status: checkout.status,
        customerName,
        subtotal: Math.round(Number(checkout.subtotal) || 0),
        discount: Math.round(Number(checkout.discount) || 0),
        total: Math.round(Number(checkout.total) || 0),
        note: checkout.note,
      },
      commissionEnabled: configResult.config.enabled,
      items,
      payments,
      logs,
      totals: { business: totalBusiness, commission: totalCommission },
    },
  };
}
