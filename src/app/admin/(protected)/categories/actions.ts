"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  deleteServiceImageByUrl,
  parseServiceImageField,
} from "@/lib/service-images";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

type NoticeType = "success" | "error";

type CategoryRow = {
  id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  image_url: string | null;
  created_at?: string;
};

function revalidateCategoryPages() {
  revalidatePath("/admin/services");
  revalidatePath("/admin/services/[id]", "page");
  revalidatePath("/admin/categories");
  revalidatePath("/admin");
  revalidatePath("/services");
  revalidatePath("/services/[categoryId]", "page");
  revalidatePath("/");
}

function back(type: NoticeType, message: string): never {
  redirect(
    `/admin/services?type=${type}&notice=${encodeURIComponent(message)}&t=${Date.now()}`,
  );
}

async function countDirectServices(
  supabase: SupabaseClient,
  shopId: string,
  categoryId: string,
): Promise<number | null> {
  const { count, error } = await supabase
    .from("services")
    .select("id", { count: "exact", head: true })
    .eq("shop_id", shopId)
    .eq("category_id", categoryId);

  if (error) return null;
  return count ?? 0;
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

async function loadCategories(
  supabase: SupabaseClient,
  shopId: string,
): Promise<CategoryRow[] | null> {
  const { data, error } = await supabase
    .from("service_categories")
    .select("id, parent_id, name, sort_order, image_url, created_at")
    .eq("shop_id", shopId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) return null;
  return (data ?? []) as CategoryRow[];
}

async function nextSortOrder(
  supabase: SupabaseClient,
  shopId: string,
  parentId: string | null,
): Promise<number> {
  let query = supabase
    .from("service_categories")
    .select("sort_order")
    .eq("shop_id", shopId);

  query = parentId
    ? query.eq("parent_id", parentId)
    : query.is("parent_id", null);

  const { data, error } = await query;
  if (error || !data || data.length === 0) return 1;

  return Math.max(...data.map((row) => Number(row.sort_order) || 0)) + 1;
}

function getLevel(
  byId: Map<string, CategoryRow>,
  id: string,
): number {
  let level = 1;
  let current = byId.get(id);
  const seen = new Set<string>();

  while (
    current &&
    current.parent_id &&
    byId.has(current.parent_id) &&
    !seen.has(current.id)
  ) {
    seen.add(current.id);
    level += 1;
    current = byId.get(current.parent_id);
  }

  return level;
}

function getSubtreeHeight(rows: CategoryRow[], id: string): number {
  const children = rows.filter((row) => row.parent_id === id);
  if (children.length === 0) return 0;
  return 1 + Math.max(...children.map((child) => getSubtreeHeight(rows, child.id)));
}

function isDescendant(
  byId: Map<string, CategoryRow>,
  candidateId: string,
  ancestorId: string,
): boolean {
  let current = byId.get(candidateId);
  const seen = new Set<string>();

  while (current && current.parent_id) {
    if (current.parent_id === ancestorId) return true;
    if (seen.has(current.id)) return false;
    seen.add(current.id);
    current = byId.get(current.parent_id);
  }

  return false;
}

function getParentKey(
  byId: Map<string, CategoryRow>,
  row: CategoryRow,
): string | null {
  return row.parent_id && byId.has(row.parent_id) ? row.parent_id : null;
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

  const rows = await loadCategories(supabase, shopId);
  if (!rows) {
    back("error", "讀取分類資料時發生錯誤，請稍後再試。");
  }

  const byId = new Map(rows.map((row) => [row.id, row]));
  const parentIdRaw = String(formData.get("parentId") ?? "").trim();
  let parentId: string | null = null;

  if (parentIdRaw) {
    const parent = byId.get(parentIdRaw);
    if (!parent) {
      back("error", "找不到所選的父層分類，請重新整理後再試。");
    }
    if (getLevel(byId, parent.id) >= 2) {
      back("error", "分類只支援大分類與次分類兩層，次分類下不可再新增子分類。");
    }
    const directServices = await countDirectServices(
      supabase,
      shopId,
      parent.id,
    );
    if (directServices === null) {
      back("error", "檢查服務項目時發生錯誤，請稍後再試。");
    }
    if (directServices > 0) {
      back(
        "error",
        `「${parent.name}」目前有直接掛載的服務項目，請先將項目歸入次分類或搬移後，再新增次分類。`,
      );
    }
    parentId = parent.id;
  }

  const imageField = parseServiceImageField(formData);
  if ("error" in imageField) {
    back("error", imageField.error);
  }
  const imageUrl = "value" in imageField ? imageField.value : null;

  const sortOrder = await nextSortOrder(supabase, shopId, parentId);
  const isActive = formData.has("activeFieldPresent")
    ? formData.get("isActive") === "true"
    : true;

  const { error } = await supabase.from("service_categories").insert({
    shop_id: shopId,
    parent_id: parentId,
    name,
    image_url: imageUrl,
    sort_order: sortOrder,
    is_active: isActive,
  });

  if (error) {
    back("error", "新增分類失敗，請稍後再試。");
  }

  revalidateCategoryPages();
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
  const parentIdRaw = String(formData.get("parentId") ?? "").trim();
  const isActive = formData.get("isActive") === "true";

  if (!categoryId) {
    back("error", "缺少分類資訊，請重新整理後再試。");
  }
  if (!name) {
    back("error", "分類名稱不可空白。");
  }

  const rows = await loadCategories(supabase, shopId);
  if (!rows) {
    back("error", "讀取分類資料時發生錯誤，請稍後再試。");
  }

  const byId = new Map(rows.map((row) => [row.id, row]));
  const current = byId.get(categoryId);
  if (!current) {
    back("error", "找不到要更新的分類，請重新整理後再試。");
  }

  let newParentId: string | null = null;

  if (parentIdRaw) {
    const parent = byId.get(parentIdRaw);
    if (!parent) {
      back("error", "找不到所選的父層分類，請重新整理後再試。");
    }
    if (parent.id === current.id) {
      back("error", "不可將分類設為自己的父層。");
    }
    if (isDescendant(byId, parent.id, current.id)) {
      back("error", "不可將分類移到自己的子分類底下。");
    }
    if (getLevel(byId, parent.id) >= 2) {
      back("error", "分類只支援大分類與次分類兩層，次分類下不可再放置子分類。");
    }
    const newLevel = getLevel(byId, parent.id) + 1;
    if (newLevel + getSubtreeHeight(rows, current.id) > 2) {
      back(
        "error",
        "分類只支援大分類與次分類兩層，此分類底下還有次分類，無法移到該父層。",
      );
    }
    if ((current.parent_id ?? null) !== parent.id) {
      const directServices = await countDirectServices(
        supabase,
        shopId,
        parent.id,
      );
      if (directServices === null) {
        back("error", "檢查服務項目時發生錯誤，請稍後再試。");
      }
      if (directServices > 0) {
        back(
          "error",
          `「${parent.name}」目前有直接掛載的服務項目，請先將項目歸入次分類或搬移後，再新增次分類。`,
        );
      }
    }
    newParentId = parent.id;
  }

  const imageField = parseServiceImageField(formData);
  if ("error" in imageField) {
    back("error", imageField.error);
  }
  const previousImageUrl = current.image_url ?? null;
  const nextImageUrl =
    "omitted" in imageField ? previousImageUrl : imageField.value;

  const parentChanged = (current.parent_id ?? null) !== newParentId;
  const sortOrder = parentChanged
    ? await nextSortOrder(supabase, shopId, newParentId)
    : current.sort_order;

  const { error } = await supabase
    .from("service_categories")
    .update({
      name,
      parent_id: newParentId,
      is_active: isActive,
      image_url: nextImageUrl,
      sort_order: sortOrder,
      updated_at: new Date().toISOString(),
    })
    .eq("id", categoryId)
    .eq("shop_id", shopId);

  if (error) {
    back("error", "更新分類失敗，請稍後再試。");
  }

  if (previousImageUrl && previousImageUrl !== nextImageUrl) {
    await deleteServiceImageByUrl(supabase, previousImageUrl);
  }

  revalidateCategoryPages();
  back("success", `已更新分類「${name}」。`);
}

export async function moveCategoryAction(formData: FormData): Promise<void> {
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
  const direction = String(formData.get("direction") ?? "");

  if (!categoryId) {
    back("error", "缺少分類資訊，請重新整理後再試。");
  }
  if (direction !== "up" && direction !== "down") {
    back("error", "無法辨識的排序操作。");
  }

  const rows = await loadCategories(supabase, shopId);
  if (!rows) {
    back("error", "讀取分類資料時發生錯誤，請稍後再試。");
  }

  const byId = new Map(rows.map((row) => [row.id, row]));
  const current = byId.get(categoryId);
  if (!current) {
    back("error", "找不到要調整的分類，請重新整理後再試。");
  }

  const parentKey = getParentKey(byId, current);
  const siblings = rows
    .filter((row) => getParentKey(byId, row) === parentKey)
    .sort(
      (a, b) =>
        a.sort_order - b.sort_order ||
        String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")),
    );
  const index = siblings.findIndex((row) => row.id === categoryId);

  if (index < 0) {
    back("error", "找不到要調整的分類，請重新整理後再試。");
  }
  if (direction === "up" && index === 0) {
    back("error", `「${current.name}」已在同層最上方，無法再上移。`);
  }
  if (direction === "down" && index === siblings.length - 1) {
    back("error", `「${current.name}」已在同層最下方，無法再下移。`);
  }

  const swapIndex = direction === "up" ? index - 1 : index + 1;
  const reordered = [...siblings];
  [reordered[index], reordered[swapIndex]] = [
    reordered[swapIndex],
    reordered[index],
  ];

  const now = new Date().toISOString();
  for (let i = 0; i < reordered.length; i += 1) {
    const row = reordered[i];
    if (row.sort_order !== i + 1) {
      const { error } = await supabase
        .from("service_categories")
        .update({ sort_order: i + 1, updated_at: now })
        .eq("id", row.id)
        .eq("shop_id", shopId);

      if (error) {
        back("error", "調整排序失敗，請稍後再試。");
      }
    }
  }

  revalidateCategoryPages();
  back(
    "success",
    `已${direction === "up" ? "上移" : "下移"}分類「${current.name}」。`,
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

  const rows = await loadCategories(supabase, shopId);
  if (!rows) {
    back("error", "讀取分類資料時發生錯誤，請稍後再試。");
  }

  const current = rows.find((row) => row.id === categoryId);
  if (!current) {
    back("error", "找不到要刪除的分類，請重新整理後再試。");
  }

  const categoryName = current.name;

  const childCount = rows.filter((row) => row.parent_id === categoryId).length;
  if (childCount > 0) {
    back(
      "error",
      `無法刪除「${categoryName}」：底下還有 ${childCount} 個次分類，請先搬移或停用次分類後再試。`,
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
      `無法刪除「${categoryName}」：底下還有 ${serviceCount} 個服務項目，請先搬移或停用服務項目後再試。`,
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

  await deleteServiceImageByUrl(supabase, current.image_url);

  revalidateCategoryPages();
  back("success", `已刪除分類「${categoryName}」。`);
}
