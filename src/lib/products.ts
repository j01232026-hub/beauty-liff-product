import type { SupabaseClient } from "@supabase/supabase-js";

export const PRODUCT_MODE_OPTIONS = ["inventory", "simple", "off"] as const;
export type ProductMode = (typeof PRODUCT_MODE_OPTIONS)[number];

export const PRODUCT_MODE_LABELS: Record<ProductMode, string> = {
  inventory: "庫存模式",
  simple: "簡單模式",
  off: "關閉商品",
};

export const PRODUCT_MODE_HINTS: Record<ProductMode, string> = {
  inventory: "結帳自動扣減庫存，作廢自動回補，並保留庫存異動紀錄。",
  simple: "只記售出數量，不扣庫存數量；適合不需要盤點的商品。",
  off: "客人端不顯示商品，結帳也不提供加入商品。",
};

export function normalizeProductMode(value: unknown): ProductMode {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (PRODUCT_MODE_OPTIONS as readonly string[]).includes(normalized)
    ? (normalized as ProductMode)
    : "inventory";
}

export type ProductStockStatus = "in_stock" | "low" | "sold_out" | "simple";

export function getProductStockStatus(
  product: { stockQuantity: number; lowStockThreshold: number },
  mode: ProductMode,
): ProductStockStatus {
  if (mode === "simple") return "simple";
  if (product.stockQuantity <= 0) return "sold_out";
  if (product.stockQuantity <= product.lowStockThreshold) return "low";
  return "in_stock";
}

export function getProductStockLabel(status: ProductStockStatus): string {
  switch (status) {
    case "sold_out":
      return "已售完";
    case "low":
      return "剩少量";
    case "simple":
      return "現貨供應";
    default:
      return "有貨";
  }
}

export function formatProductPrice(price: number): string {
  return `NT$ ${Math.max(0, Math.round(price)).toLocaleString("zh-TW")}`;
}

export type ProductStockLogReason =
  | "restock"
  | "stocktake"
  | "sale"
  | "void_return"
  | "adjust";

export const STOCK_LOG_REASON_LABELS: Record<ProductStockLogReason, string> = {
  restock: "進貨",
  stocktake: "盤點",
  sale: "售出",
  void_return: "作廢回補",
  adjust: "其他調整",
};

export const PRODUCT_MIGRATION_HINT =
  "資料庫尚未套用商品 migration，請先執行 supabase/migrations/20261222_0025_products_inventory.sql。";

export type ProductRecord = {
  id: string;
  shopId: string;
  name: string;
  price: number;
  cost: number | null;
  imageUrl: string | null;
  description: string | null;
  stockQuantity: number;
  lowStockThreshold: number;
  isActive: boolean;
  sortOrder: number;
  soldCount: number;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
};

export type PublicProduct = {
  id: string;
  name: string;
  price: number;
  imageUrl: string | null;
  description: string;
  stockStatus: ProductStockStatus;
  stockLabel: string;
};

export type ProductStockLog = {
  id: string;
  productId: string;
  changeQty: number;
  balanceAfter: number;
  reason: ProductStockLogReason;
  note: string | null;
  operator: string;
  checkoutId: string | null;
  createdAt: string;
};

type ProductRow = Record<string, unknown>;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : fallback;
}

export function isMissingProductsError(
  error: { code?: string | null; message?: string | null } | null,
): boolean {
  if (!error) return false;
  if (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "42703" ||
    error.code === "PGRST204"
  ) {
    return true;
  }
  return /relation .* does not exist|could not find the table|column .* does not exist|could not find the .* column|schema cache/i.test(
    error.message ?? "",
  );
}

export function mapProductRow(row: ProductRow): ProductRecord {
  return {
    id: String(row.id ?? ""),
    shopId: String(row.shop_id ?? ""),
    name: text(row.name),
    price: Math.max(0, num(row.price)),
    cost:
      row.cost === null || row.cost === undefined || row.cost === ""
        ? null
        : Math.max(0, num(row.cost)),
    imageUrl: text(row.image_url) || null,
    description: text(row.description) || null,
    stockQuantity: Math.max(0, num(row.stock_quantity)),
    lowStockThreshold: Math.max(0, num(row.low_stock_threshold, 3)),
    isActive: row.is_active !== false,
    sortOrder: num(row.sort_order),
    soldCount: Math.max(0, num(row.sold_count)),
    isDemo: row.is_demo === true,
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

export function mapStockLogRow(row: ProductRow): ProductStockLog {
  const reason = text(row.reason) as ProductStockLogReason;
  return {
    id: String(row.id ?? ""),
    productId: String(row.product_id ?? ""),
    changeQty: num(row.change_qty),
    balanceAfter: Math.max(0, num(row.balance_after)),
    reason: reason in STOCK_LOG_REASON_LABELS ? reason : "adjust",
    note: text(row.note) || null,
    operator: text(row.operator) || "admin",
    checkoutId: text(row.checkout_id) || null,
    createdAt: text(row.created_at),
  };
}

export function toPublicProduct(
  product: ProductRecord,
  mode: ProductMode,
): PublicProduct {
  const stockStatus = getProductStockStatus(product, mode);
  return {
    id: product.id,
    name: product.name,
    price: product.price,
    imageUrl: product.imageUrl,
    description: product.description ?? "",
    stockStatus,
    stockLabel: getProductStockLabel(stockStatus),
  };
}

const PRODUCT_SELECT =
  "id, shop_id, name, price, cost, image_url, description, stock_quantity, low_stock_threshold, is_active, sort_order, sold_count, is_demo, created_at, updated_at";

export async function loadAllProducts(
  supabase: SupabaseClient,
  shopId: string,
): Promise<{ ok: true; products: ProductRecord[] } | { ok: false; missing: boolean }> {
  const { data, error } = await supabase
    .from("products")
    .select(PRODUCT_SELECT)
    .eq("shop_id", shopId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) return { ok: false, missing: isMissingProductsError(error) };
  return {
    ok: true,
    products: ((data ?? []) as ProductRow[]).map(mapProductRow),
  };
}

export const PUBLIC_PRODUCT_SELECT =
  "id, name, price, image_url, description, stock_quantity, low_stock_threshold, is_active, sort_order, created_at";

// 客人端只查畫面需要的公開欄位（不撈成本、售出數、店家 id 等內部欄位），並直接由資料庫過濾上架
export async function loadPublicProducts(
  supabase: SupabaseClient,
  shopId: string,
  mode: ProductMode,
): Promise<PublicProduct[]> {
  if (mode === "off") return [];
  const { data, error } = await supabase
    .from("products")
    .select(PUBLIC_PRODUCT_SELECT)
    .eq("shop_id", shopId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return (data as ProductRow[])
    .filter((row) => row.is_active !== false)
    .map((row) => toPublicProduct(mapProductRow(row), mode));
}

export type CheckoutProductOption = PublicProduct & {
  stockQuantity: number;
  soldCount: number;
};

export async function loadCheckoutProducts(
  supabase: SupabaseClient,
  shopId: string,
  mode: ProductMode,
): Promise<CheckoutProductOption[]> {
  if (mode === "off") return [];
  const result = await loadAllProducts(supabase, shopId);
  if (!result.ok) return [];
  return result.products
    .filter((product) => product.isActive)
    .map((product) => ({
      ...toPublicProduct(product, mode),
      stockQuantity: product.stockQuantity,
      soldCount: product.soldCount,
    }));
}

export async function loadProductStockLogs(
  supabase: SupabaseClient,
  shopId: string,
  productId: string,
  limit = 30,
): Promise<ProductStockLog[]> {
  const { data, error } = await supabase
    .from("product_stock_logs")
    .select(
      "id, product_id, change_qty, balance_after, reason, note, operator, checkout_id, created_at",
    )
    .eq("shop_id", shopId)
    .eq("product_id", productId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  return (data as ProductRow[]).map(mapStockLogRow);
}

// ---- 商品照片上傳 ----
export const PRODUCT_IMAGE_BUCKET = "product-images";
export const PRODUCT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const PRODUCT_IMAGE_ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export function isProductImagePublicUrl(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 2000 &&
    /^https?:\/\//i.test(trimmed) &&
    trimmed.includes(`/storage/v1/object/public/${PRODUCT_IMAGE_BUCKET}/`)
  );
}

export async function deleteProductImageByUrl(
  supabase: SupabaseClient,
  imageUrl: string | null | undefined,
): Promise<void> {
  if (!imageUrl) return;
  const marker = `/storage/v1/object/public/${PRODUCT_IMAGE_BUCKET}/`;
  const index = imageUrl.indexOf(marker);
  if (index < 0) return;
  const path = decodeURIComponent(
    imageUrl.slice(index + marker.length).split("?")[0] ?? "",
  );
  if (!path) return;
  try {
    await supabase.storage.from(PRODUCT_IMAGE_BUCKET).remove([path]);
  } catch {
    // 清除舊圖失敗不影響主流程
  }
}
