"use server";

import { revalidatePath } from "next/cache";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { uploadProductImage } from "@/lib/product-images-server";
import {
  deleteProductImageByUrl,
  isMissingProductsError,
  isProductImagePublicUrl,
  mapProductRow,
  PRODUCT_MIGRATION_HINT,
  type ProductRecord,
} from "@/lib/products";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const OPERATOR = "管理員";

export type ProductUploadResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

export type ProductSaveInput = {
  id?: string | null;
  name: string;
  price: number;
  cost: number | null;
  imageUrl: string | null;
  description: string;
  stockQuantity: number;
  lowStockThreshold: number;
  isActive: boolean;
  sortOrder?: number;
  stockReason?: "restock" | "stocktake" | "adjust";
  stockNote?: string;
};

export type ProductSaveResult =
  | { ok: true; productId: string; notice: string }
  | { ok: false; error: string };

export type ProductSimpleResult = { ok: true } | { ok: false; error: string };

function isNonNegInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export async function uploadProductImageAction(
  formData: FormData,
): Promise<ProductUploadResult> {
  if (!(await isAdminAuthenticated())) {
    return { ok: false, error: "登入已逾時，請重新登入後再上傳。" };
  }
  const supabase = getSupabaseAdmin();
  const shop = await getAdminShopSettings();
  if (!supabase || !shop) {
    return { ok: false, error: "尚未設定 Supabase 環境或店家資料。" };
  }
  const fileValue = formData.get("file");
  if (!fileValue || typeof fileValue === "string") {
    return { ok: false, error: "沒有收到圖片檔案，請重新選擇。" };
  }
  const result = await uploadProductImage(supabase, shop.id, fileValue as File);
  if (!result.ok) return result;
  return { ok: true, url: result.url };
}

export async function saveProductAction(
  input: ProductSaveInput,
): Promise<ProductSaveResult> {
  if (!(await isAdminAuthenticated())) {
    return { ok: false, error: "登入已逾時，請重新登入後再試。" };
  }
  const supabase = getSupabaseAdmin();
  const shop = await getAdminShopSettings();
  if (!supabase || !shop) {
    return { ok: false, error: "尚未設定 Supabase 環境或店家資料。" };
  }

  const name = String(input.name ?? "").trim();
  if (!name) return { ok: false, error: "請輸入商品名稱。" };
  if (name.length > 100) return { ok: false, error: "商品名稱不可超過 100 個字。" };
  if (!isNonNegInt(input.price) || input.price > 9_999_999) {
    return { ok: false, error: "售價需為 0 以上的整數。" };
  }
  if (
    input.cost !== null &&
    input.cost !== undefined &&
    (!isNonNegInt(input.cost) || input.cost > 9_999_999)
  ) {
    return { ok: false, error: "成本需為 0 以上的整數或留空。" };
  }
  if (!isNonNegInt(input.stockQuantity) || input.stockQuantity > 1_000_000) {
    return { ok: false, error: "庫存數量需為 0 以上的整數。" };
  }
  if (
    !isNonNegInt(input.lowStockThreshold) ||
    input.lowStockThreshold > 1_000_000
  ) {
    return { ok: false, error: "低庫存門檻需為 0 以上的整數。" };
  }
  const description = String(input.description ?? "").trim().slice(0, 2000);
  const imageUrl = input.imageUrl ? String(input.imageUrl).trim() : null;
  if (imageUrl && !isProductImagePublicUrl(imageUrl)) {
    return { ok: false, error: "商品照片網址不正確，請重新上傳。" };
  }
  const sortOrder = Number.isFinite(input.sortOrder)
    ? Math.round(Number(input.sortOrder))
    : 0;
  const stockReason =
    input.stockReason === "restock" ||
    input.stockReason === "stocktake" ||
    input.stockReason === "adjust"
      ? input.stockReason
      : "stocktake";
  const stockNote = String(input.stockNote ?? "").trim().slice(0, 200) || null;

  const nowIso = new Date().toISOString();
  const productId =
    typeof input.id === "string" && input.id.trim() ? input.id.trim() : null;

  if (!productId) {
    const { data, error } = await supabase
      .from("products")
      .insert({
        shop_id: shop.id,
        name,
        price: input.price,
        cost: input.cost ?? null,
        image_url: imageUrl,
        description: description || null,
        stock_quantity: input.stockQuantity,
        low_stock_threshold: input.lowStockThreshold,
        is_active: input.isActive,
        sort_order: sortOrder,
        updated_at: nowIso,
      })
      .select("id")
      .single();
    if (error || !data) {
      return {
        ok: false,
        error: isMissingProductsError(error)
          ? PRODUCT_MIGRATION_HINT
          : "新增商品失敗，請稍後再試。",
      };
    }
    const newId = String(data.id);
    if (input.stockQuantity > 0) {
      const { error: logError } = await supabase
        .from("product_stock_logs")
        .insert({
          shop_id: shop.id,
          product_id: newId,
          change_qty: input.stockQuantity,
          balance_after: input.stockQuantity,
          reason: "restock",
          note: stockNote || "建立商品初始庫存",
          operator: OPERATOR,
        });
      if (logError) {
        return {
          ok: false,
          error: isMissingProductsError(logError)
            ? PRODUCT_MIGRATION_HINT
            : "商品已建立，但寫入庫存紀錄失敗，請重新整理後檢查。",
        };
      }
    }
    revalidatePath("/admin/products");
    revalidatePath("/");
    return { ok: true, productId: newId, notice: "已新增商品。" };
  }

  const { data: existingData, error: existingError } = await supabase
    .from("products")
    .select(
      "id, shop_id, name, price, cost, image_url, description, stock_quantity, low_stock_threshold, is_active, sort_order, sold_count, is_demo, created_at, updated_at",
    )
    .eq("id", productId)
    .eq("shop_id", shop.id)
    .maybeSingle();
  if (existingError) {
    return {
      ok: false,
      error: isMissingProductsError(existingError)
        ? PRODUCT_MIGRATION_HINT
        : "讀取商品資料失敗，請稍後再試。",
    };
  }
  if (!existingData) return { ok: false, error: "找不到此商品。" };
  const existing: ProductRecord = mapProductRow(
    existingData as Record<string, unknown>,
  );

  const { error } = await supabase
    .from("products")
    .update({
      name,
      price: input.price,
      cost: input.cost ?? null,
      image_url: imageUrl,
      description: description || null,
      stock_quantity: input.stockQuantity,
      low_stock_threshold: input.lowStockThreshold,
      is_active: input.isActive,
      sort_order: sortOrder,
      updated_at: nowIso,
    })
    .eq("id", productId)
    .eq("shop_id", shop.id);
  if (error) {
    return {
      ok: false,
      error: isMissingProductsError(error)
        ? PRODUCT_MIGRATION_HINT
        : "儲存商品失敗，請稍後再試。",
    };
  }

  const delta = input.stockQuantity - existing.stockQuantity;
  if (delta !== 0) {
    const { error: logError } = await supabase
      .from("product_stock_logs")
      .insert({
        shop_id: shop.id,
        product_id: productId,
        change_qty: delta,
        balance_after: input.stockQuantity,
        reason: stockReason,
        note: stockNote || "編輯商品庫存",
        operator: OPERATOR,
      });
    if (logError) {
      return {
        ok: false,
        error: "商品已儲存，但庫存紀錄寫入失敗，請確認 migration 是否完整。",
      };
    }
  }

  if (existing.imageUrl && existing.imageUrl !== imageUrl) {
    await deleteProductImageByUrl(supabase, existing.imageUrl).catch(() => {});
  }

  revalidatePath("/admin/products");
  revalidatePath(`/admin/products/${productId}`);
  revalidatePath("/");
  revalidatePath(`/products/${productId}`);
  return { ok: true, productId, notice: "已儲存商品。" };
}

export async function setProductActiveAction(input: {
  id: string;
  isActive: boolean;
}): Promise<ProductSimpleResult> {
  if (!(await isAdminAuthenticated())) {
    return { ok: false, error: "登入已逾時，請重新登入後再試。" };
  }
  const supabase = getSupabaseAdmin();
  const shop = await getAdminShopSettings();
  if (!supabase || !shop) return { ok: false, error: "尚未設定 Supabase 環境或店家資料。" };
  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (!id) return { ok: false, error: "缺少商品編號。" };
  const { error } = await supabase
    .from("products")
    .update({ is_active: Boolean(input.isActive), updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("shop_id", shop.id);
  if (error) {
    return {
      ok: false,
      error: isMissingProductsError(error)
        ? PRODUCT_MIGRATION_HINT
        : "更新上架狀態失敗，請稍後再試。",
    };
  }
  revalidatePath("/admin/products");
  revalidatePath("/");
  revalidatePath(`/products/${id}`);
  return { ok: true };
}

export async function deleteProductAction(input: {
  id: string;
}): Promise<ProductSimpleResult> {
  if (!(await isAdminAuthenticated())) {
    return { ok: false, error: "登入已逾時，請重新登入後再試。" };
  }
  const supabase = getSupabaseAdmin();
  const shop = await getAdminShopSettings();
  if (!supabase || !shop) return { ok: false, error: "尚未設定 Supabase 環境或店家資料。" };
  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (!id) return { ok: false, error: "缺少商品編號。" };

  const { data: existing } = await supabase
    .from("products")
    .select("id, image_url")
    .eq("id", id)
    .eq("shop_id", shop.id)
    .maybeSingle();
  if (!existing) return { ok: false, error: "找不到此商品。" };

  const { error } = await supabase
    .from("products")
    .delete()
    .eq("id", id)
    .eq("shop_id", shop.id);
  if (error) {
    return { ok: false, error: "刪除商品失敗，請稍後再試。" };
  }
  const imageUrl = (existing as { image_url?: string | null }).image_url;
  await deleteProductImageByUrl(supabase, imageUrl).catch(() => {});
  revalidatePath("/admin/products");
  revalidatePath("/");
  return { ok: true };
}
