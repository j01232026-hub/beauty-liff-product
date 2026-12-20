"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

type NoticeType = "success" | "error";

function back(type: NoticeType, message: string): never {
  redirect(
    `/admin/categories?type=${type}&notice=${encodeURIComponent(message)}`,
  );
}

async function ensureAdmin(): Promise<void> {
  if (!(await isAdminAuthenticated())) {
    redirect("/admin/login");
  }
}

async function getShopId(supabase: SupabaseClient): Promise<string | null> {
  const { data, error } = await supabase
    .from("shops")
    .select("id")
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;
  return data.id as string;
}

function parseSortOrder(value: FormDataEntryValue | null): number {
  const parsed = Number.parseInt(String(value ?? "0"), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function createCategoryAction(formData: FormData): Promise<void> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    back("error", "尚未設定 Supabase 環境變數，無法儲存。");
  }

  const shopId = await getShopId(supabase);
  if (!shopId) {
    back("error", "找不到目前店家資料，請確認資料庫已有店家。");
  }

  const name = String(formData.get("name") ?? "").trim();
  if (!name) {
    back("error", "請輸入分類名稱。");
  }

  const sortOrder = parseSortOrder(formData.get("sortOrder"));
  const parentIdRaw = String(formData.get("parentId") ?? "").trim();
  let parentId: string | null = null;

  if (parentIdRaw) {
    const { data: parent, error: parentError } = await supabase
      .from("service_categories")
      .select("id, parent_id")
      .eq("id", parentIdRaw)
      .eq("shop_id", shopId)
      .maybeSingle();

    if (parentError || !parent) {
      back("error", "找不到所選的父層分類，請重新整理後再試。");
    }

    if (parent.parent_id) {
      const { data: grandparent, error: grandparentError } = await supabase
        .from("service_categories")
        .select("id, parent_id")
        .eq("id", parent.parent_id)
        .eq("shop_id", shopId)
        .maybeSingle();

      if (grandparentError || !grandparent || grandparent.parent_id) {
        back("error", "分類最多三層，第三層分類下不可再新增子分類。");
      }
    }

    parentId = parent.id as string;
  }

  const { error } = await supabase.from("service_categories").insert({
    shop_id: shopId,
    parent_id: parentId,
    name,
    sort_order: sortOrder,
  });

  if (error) {
    back("error", "新增分類失敗，請稍後再試。");
  }

  revalidatePath("/admin/categories");
  revalidatePath("/admin");
  back("success", `已新增分類「${name}」。`);
}

export async function updateCategoryAction(formData: FormData): Promise<void> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    back("error", "尚未設定 Supabase 環境變數，無法儲存。");
  }

  const shopId = await getShopId(supabase);
  if (!shopId) {
    back("error", "找不到目前店家資料，請確認資料庫已有店家。");
  }

  const categoryId = String(formData.get("categoryId") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  if (!categoryId) {
    back("error", "缺少分類資訊，請重新整理後再試。");
  }
  if (!name) {
    back("error", "分類名稱不可空白。");
  }

  const sortOrder = parseSortOrder(formData.get("sortOrder"));

  const { data: existing, error: existingError } = await supabase
    .from("service_categories")
    .select("id")
    .eq("id", categoryId)
    .eq("shop_id", shopId)
    .maybeSingle();

  if (existingError || !existing) {
    back("error", "找不到要更新的分類，請重新整理後再試。");
  }

  const { error } = await supabase
    .from("service_categories")
    .update({
      name,
      sort_order: sortOrder,
      updated_at: new Date().toISOString(),
    })
    .eq("id", categoryId)
    .eq("shop_id", shopId);

  if (error) {
    back("error", "更新分類失敗，請稍後再試。");
  }

  revalidatePath("/admin/categories");
  revalidatePath("/admin");
  back("success", `已更新分類「${name}」。`);
}

export async function toggleCategoryAction(formData: FormData): Promise<void> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    back("error", "尚未設定 Supabase 環境變數，無法儲存。");
  }

  const shopId = await getShopId(supabase);
  if (!shopId) {
    back("error", "找不到目前店家資料，請確認資料庫已有店家。");
  }

  const categoryId = String(formData.get("categoryId") ?? "").trim();
  const nextActive = String(formData.get("nextActive") ?? "") === "true";

  if (!categoryId) {
    back("error", "缺少分類資訊，請重新整理後再試。");
  }

  const { data: existing, error: existingError } = await supabase
    .from("service_categories")
    .select("name")
    .eq("id", categoryId)
    .eq("shop_id", shopId)
    .maybeSingle();

  if (existingError || !existing) {
    back("error", "找不到要更新的分類，請重新整理後再試。");
  }

  const { error } = await supabase
    .from("service_categories")
    .update({
      is_active: nextActive,
      updated_at: new Date().toISOString(),
    })
    .eq("id", categoryId)
    .eq("shop_id", shopId);

  if (error) {
    back("error", "更新啟用狀態失敗，請稍後再試。");
  }

  revalidatePath("/admin/categories");
  revalidatePath("/admin");
  back(
    "success",
    `已${nextActive ? "啟用" : "停用"}分類「${String(existing.name)}」。`,
  );
}

export async function deleteCategoryAction(formData: FormData): Promise<void> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    back("error", "尚未設定 Supabase 環境變數，無法儲存。");
  }

  const shopId = await getShopId(supabase);
  if (!shopId) {
    back("error", "找不到目前店家資料，請確認資料庫已有店家。");
  }

  const categoryId = String(formData.get("categoryId") ?? "").trim();
  if (!categoryId) {
    back("error", "缺少分類資訊，請重新整理後再試。");
  }

  const { data: existing, error: existingError } = await supabase
    .from("service_categories")
    .select("id, name")
    .eq("id", categoryId)
    .eq("shop_id", shopId)
    .maybeSingle();

  if (existingError || !existing) {
    back("error", "找不到要刪除的分類，請重新整理後再試。");
  }

  const categoryName = String(existing.name);

  const { count: childCount, error: childError } = await supabase
    .from("service_categories")
    .select("id", { count: "exact", head: true })
    .eq("shop_id", shopId)
    .eq("parent_id", categoryId);

  if (childError) {
    back("error", "檢查子分類時發生錯誤，請稍後再試。");
  }

  if ((childCount ?? 0) > 0) {
    back(
      "error",
      `無法刪除「${categoryName}」：底下還有 ${childCount} 個子分類，請先刪除子分類後再試。`,
    );
  }

  const { count: serviceCount, error: serviceError } = await supabase
    .from("services")
    .select("id", { count: "exact", head: true })
    .eq("shop_id", shopId)
    .eq("category_id", categoryId);

  if (serviceError) {
    back("error", "檢查服務項目時發生錯誤，請稍後再試。");
  }

  if ((serviceCount ?? 0) > 0) {
    back(
      "error",
      `無法刪除「${categoryName}」：底下還有 ${serviceCount} 個服務項目，請先移除或調整這些服務項目後再試。`,
    );
  }

  const { error } = await supabase
    .from("service_categories")
    .delete()
    .eq("id", categoryId)
    .eq("shop_id", shopId);

  if (error) {
    back("error", "刪除分類失敗，可能仍有子分類或服務項目使用中。");
  }

  revalidatePath("/admin/categories");
  revalidatePath("/admin");
  back("success", `已刪除分類「${categoryName}」。`);
}
