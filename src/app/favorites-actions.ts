"use server";

import { getCurrentCustomer } from "@/lib/customer-session";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type FavoriteItemType = "portfolio" | "service";

export type ToggleFavoriteResult =
  | { ok: true; liked: boolean }
  | { ok: false; error: string; code?: "unauthenticated" | "invalid" | "system" };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 收藏一律以 session 客人為準，前端只能傳收藏項目的類型與 id
export async function toggleFavoriteAction(input: {
  type: unknown;
  id: unknown;
}): Promise<ToggleFavoriteResult> {
  const customer = await getCurrentCustomer();
  if (!customer) {
    return {
      ok: false,
      code: "unauthenticated",
      error: "請先使用 LINE 登入，即可永久收藏作品。",
    };
  }
  const type = input?.type === "portfolio" || input?.type === "service"
    ? input.type
    : null;
  const id = String(input?.id ?? "");
  if (!type || !UUID_PATTERN.test(id)) {
    return { ok: false, code: "invalid", error: "收藏項目不正確。" };
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, code: "system", error: "系統尚未完成設定，請稍後再試。" };
  }

  // 確認項目屬於目前店家，避免寫入任意 id
  const sourceTable = type === "portfolio" ? "portfolio_items" : "services";
  const { data: item, error: itemError } = await supabase
    .from(sourceTable)
    .select("id")
    .eq("id", id)
    .eq("shop_id", customer.shopId)
    .maybeSingle();
  if (itemError || !item) {
    return { ok: false, code: "invalid", error: "找不到這個收藏項目。" };
  }

  const { data: existing, error: existingError } = await supabase
    .from("customer_favorites")
    .select("id")
    .eq("shop_id", customer.shopId)
    .eq("customer_id", customer.id)
    .eq("item_type", type)
    .eq("item_id", id)
    .maybeSingle();
  if (existingError) {
    return { ok: false, code: "system", error: "收藏功能尚未完成設定，請稍後再試。" };
  }

  if (existing) {
    const { error: deleteError } = await supabase
      .from("customer_favorites")
      .delete()
      .eq("id", (existing as { id: string }).id)
      .eq("customer_id", customer.id)
      .eq("shop_id", customer.shopId);
    if (deleteError) {
      return { ok: false, code: "system", error: "取消收藏失敗，請稍後再試。" };
    }
    return { ok: true, liked: false };
  }

  const { error: insertError } = await supabase
    .from("customer_favorites")
    .insert({
      shop_id: customer.shopId,
      customer_id: customer.id,
      item_type: type,
      item_id: id,
    });
  if (insertError && insertError.code !== "23505") {
    return { ok: false, code: "system", error: "收藏失敗，請稍後再試。" };
  }
  return { ok: true, liked: true };
}
