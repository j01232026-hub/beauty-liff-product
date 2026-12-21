"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  PORTFOLIO_ALLOWED_TYPES,
  PORTFOLIO_BUCKET,
  PORTFOLIO_MAX_BYTES,
} from "@/lib/portfolio";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type {
  PortfolioActionResult,
  PortfolioItemView,
  PortfolioSimpleResult,
} from "./types";

type PortfolioRow = {
  id: string;
  shop_id: string;
  staff_id: string | null;
  service_id: string | null;
  category_id: string | null;
  title: string | null;
  description: string | null;
  image_url: string;
  width: number;
  height: number;
  tags: string[] | null;
  consent: boolean;
  is_published: boolean;
  created_at: string;
};

const ITEM_SELECT =
  "id, shop_id, staff_id, service_id, category_id, title, description, image_url, width, height, tags, consent, is_published, created_at";

function mapRow(row: PortfolioRow): PortfolioItemView {
  return {
    id: row.id,
    title: row.title ?? "",
    description: row.description ?? "",
    imageUrl: row.image_url,
    width: row.width,
    height: row.height,
    tags: Array.isArray(row.tags) ? row.tags : [],
    consent: row.consent,
    isPublished: row.is_published,
    serviceId: row.service_id,
    staffId: row.staff_id,
    categoryId: row.category_id,
    createdAt: row.created_at,
  };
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

function revalidatePortfolio() {
  revalidatePath("/admin/portfolio");
  revalidatePath("/");
}

// 找出服務所屬的根分類，供客人端首頁的分類膠囊篩選使用
async function resolveRootCategoryId(
  supabase: SupabaseClient,
  shopId: string,
  serviceId: string,
): Promise<{ ok: true; categoryId: string | null } | { ok: false; error: string }> {
  const { data: service, error: serviceError } = await supabase
    .from("services")
    .select("id, category_id")
    .eq("id", serviceId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (serviceError || !service) {
    return { ok: false, error: "找不到對應的服務項目。" };
  }

  const { data: categories, error: categoryError } = await supabase
    .from("service_categories")
    .select("id, parent_id")
    .eq("shop_id", shopId);
  if (categoryError) {
    return { ok: false, error: "讀取分類資料失敗，請稍後再試。" };
  }

  const parentById = new Map<string, string | null>(
    ((categories ?? []) as { id: string; parent_id: string | null }[]).map(
      (row) => [row.id, row.parent_id],
    ),
  );

  let currentId: string | null = (service as { category_id: string }).category_id;
  let rootId: string | null = currentId;
  const seen = new Set<string>();
  while (currentId && parentById.has(currentId) && !seen.has(currentId)) {
    seen.add(currentId);
    rootId = currentId;
    currentId = parentById.get(currentId) ?? null;
  }

  return { ok: true, categoryId: rootId };
}

export async function uploadPortfolioImageAction(
  formData: FormData,
): Promise<PortfolioActionResult> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getShopId(supabase);
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const fileValue = formData.get("file");
  if (!fileValue || typeof fileValue === "string") {
    return { ok: false, error: "沒有收到圖片檔案。" };
  }
  const file = fileValue as File;

  if (!PORTFOLIO_ALLOWED_TYPES.includes(file.type as (typeof PORTFOLIO_ALLOWED_TYPES)[number])) {
    return { ok: false, error: "只支援 JPG、PNG、WebP 圖片格式。" };
  }
  if (file.size <= 0) {
    return { ok: false, error: "圖片檔案是空的，請重新選擇。" };
  }
  if (file.size > PORTFOLIO_MAX_BYTES) {
    return { ok: false, error: "壓縮後的圖片超過 2MB 上限，請改用較小的照片。" };
  }

  const width = Number(formData.get("width"));
  const height = Number(formData.get("height"));
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > 20000 ||
    height > 20000
  ) {
    return { ok: false, error: "圖片尺寸資訊不正確，請重新上傳。" };
  }

  const titleValue = formData.get("title");
  const title =
    typeof titleValue === "string" ? titleValue.trim().slice(0, 120) : "";

  const extension =
    file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const path = `${shopId}/${crypto.randomUUID()}.${extension}`;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const { error: uploadError } = await supabase.storage
    .from(PORTFOLIO_BUCKET)
    .upload(path, bytes, {
      contentType: file.type,
      upsert: false,
      cacheControl: "31536000",
    });
  if (uploadError) {
    return {
      ok: false,
      error: "上傳圖片失敗，請確認已建立 portfolio Storage bucket。",
    };
  }

  const { data: urlData } = supabase.storage
    .from(PORTFOLIO_BUCKET)
    .getPublicUrl(path);

  const { data: inserted, error: insertError } = await supabase
    .from("portfolio_items")
    .insert({
      shop_id: shopId,
      title: title || null,
      image_url: urlData.publicUrl,
      width,
      height,
      tags: [],
      consent: false,
      is_published: true,
      sort_order: 0,
    })
    .select(ITEM_SELECT)
    .single();

  if (insertError || !inserted) {
    // 寫入資料表失敗時，清除剛上傳的檔案避免孤兒檔案
    await supabase.storage.from(PORTFOLIO_BUCKET).remove([path]);
    return {
      ok: false,
      error: "儲存作品資料失敗，請確認已執行作品牆 migration。",
    };
  }

  revalidatePortfolio();
  return { ok: true, item: mapRow(inserted as PortfolioRow) };
}

export async function updatePortfolioItemAction(input: {
  id: string;
  title: string;
  serviceId: string | null;
  staffId: string | null;
  tags: string[];
  consent: boolean;
  isPublished: boolean;
}): Promise<PortfolioActionResult> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getShopId(supabase);
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const { data: existing } = await supabase
    .from("portfolio_items")
    .select("id")
    .eq("id", input.id)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (!existing) return { ok: false, error: "找不到這件作品。" };

  const title = input.title.trim();
  if (title.length > 120) {
    return { ok: false, error: "標題不可超過 120 個字。" };
  }

  const tags = Array.from(
    new Set(
      (Array.isArray(input.tags) ? input.tags : [])
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  );
  if (tags.length > 20) return { ok: false, error: "標籤最多 20 個。" };
  if (tags.some((tag) => tag.length > 30)) {
    return { ok: false, error: "單一標籤不可超過 30 個字。" };
  }

  let serviceId: string | null = null;
  let categoryId: string | null = null;
  if (input.serviceId) {
    const resolved = await resolveRootCategoryId(
      supabase,
      shopId,
      input.serviceId,
    );
    if (!resolved.ok) return resolved;
    serviceId = input.serviceId;
    categoryId = resolved.categoryId;
  }

  let staffId: string | null = null;
  if (input.staffId) {
    const { data: staff } = await supabase
      .from("staff_members")
      .select("id")
      .eq("id", input.staffId)
      .eq("shop_id", shopId)
      .maybeSingle();
    if (!staff) return { ok: false, error: "找不到指定的美容師。" };
    staffId = input.staffId;
  }

  const { data: updated, error: updateError } = await supabase
    .from("portfolio_items")
    .update({
      title: title || null,
      service_id: serviceId,
      category_id: categoryId,
      staff_id: staffId,
      tags,
      consent: Boolean(input.consent),
      is_published: Boolean(input.isPublished),
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.id)
    .eq("shop_id", shopId)
    .select(ITEM_SELECT)
    .single();

  if (updateError || !updated) {
    return { ok: false, error: "儲存作品失敗，請稍後再試。" };
  }

  revalidatePortfolio();
  return { ok: true, item: mapRow(updated as PortfolioRow) };
}

export async function deletePortfolioItemAction(input: {
  id: string;
}): Promise<PortfolioSimpleResult> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getShopId(supabase);
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const { data: existing } = await supabase
    .from("portfolio_items")
    .select("id, image_url")
    .eq("id", input.id)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (!existing) return { ok: false, error: "找不到這件作品。" };

  const { error: deleteError } = await supabase
    .from("portfolio_items")
    .delete()
    .eq("id", input.id)
    .eq("shop_id", shopId);
  if (deleteError) return { ok: false, error: "刪除作品失敗，請稍後再試。" };

  // 從公開 URL 取出 Storage 路徑並移除檔案（失敗不影響資料刪除結果）
  const imageUrl = String((existing as { image_url: string }).image_url ?? "");
  const marker = `/storage/v1/object/public/${PORTFOLIO_BUCKET}/`;
  const markerIndex = imageUrl.indexOf(marker);
  if (markerIndex >= 0) {
    const path = decodeURIComponent(
      imageUrl.slice(markerIndex + marker.length).split("?")[0] ?? "",
    );
    if (path) {
      await supabase.storage.from(PORTFOLIO_BUCKET).remove([path]);
    }
  }

  revalidatePortfolio();
  return { ok: true };
}
