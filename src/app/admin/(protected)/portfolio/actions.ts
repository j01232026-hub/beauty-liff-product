"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { optimizeImageToWebp } from "@/lib/image-optimization";
import {
  PORTFOLIO_ALLOWED_TYPES,
  PORTFOLIO_BUCKET,
  PORTFOLIO_MAX_BYTES,
  PORTFOLIO_MAX_IMAGES,
  clampCoverIndex,
  coverImageOf,
  detectPortfolioImageExtension,
  getPortfolioStoragePath,
  isMissingColumnError,
  normalizePortfolioImages,
  type PortfolioImage,
} from "@/lib/portfolio";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type {
  PortfolioActionResult,
  PortfolioCustomTagResult,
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
  feature?: string | null;
  price_override?: string | null;
  image_url: string;
  width: number;
  height: number;
  images?: unknown;
  cover_index?: number | null;
  tags: string[] | null;
  consent: boolean;
  is_published: boolean;
  created_at: string;
};

function normalizeTagList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .map((tag) => (typeof tag === "string" ? tag.trim() : ""))
        .filter(Boolean),
    ),
  );
}

async function loadRootCategoryNames(
  supabase: SupabaseClient,
  shopId: string,
): Promise<Set<string> | null> {
  const { data, error } = await supabase
    .from("service_categories")
    .select("name, parent_id")
    .eq("shop_id", shopId)
    .is("parent_id", null);
  if (error || !data) return null;
  return new Set(
    (data as { name: string }[])
      .map((row) => String(row.name).trim())
      .filter(Boolean),
  );
}

// 將作品中不屬於大分類的標籤累加到店家自訂標籤；尚未執行 0023 migration 時略過
async function syncShopCustomTags(
  supabase: SupabaseClient,
  shopId: string,
  tags: string[],
): Promise<void> {
  try {
    const rootNames = await loadRootCategoryNames(supabase, shopId);
    if (!rootNames) return;
    const customTags = tags.filter((tag) => !rootNames.has(tag));
    if (customTags.length === 0) return;

    const currentResult = await supabase
      .from("shops")
      .select("portfolio_custom_tags")
      .eq("id", shopId)
      .maybeSingle();
    if (currentResult.error) return;

    const current = normalizeTagList(
      (currentResult.data as { portfolio_custom_tags?: unknown } | null)
        ?.portfolio_custom_tags,
    );
    const merged = Array.from(new Set([...current, ...customTags])).slice(0, 50);
    if (merged.length === current.length) return;

    const { error } = await supabase
      .from("shops")
      .update({ portfolio_custom_tags: merged })
      .eq("id", shopId);
    if (!error) {
      updateTag("shop-settings");
    }
  } catch {
    // 自訂標籤同步失敗不影響作品儲存
  }
}

type PortfolioPhotoState = {
  images: PortfolioImage[];
  coverIndex: number;
  imageUrl: string;
  width: number;
  height: number;
};

const ITEM_SELECT =
  "id, shop_id, staff_id, service_id, category_id, title, description, image_url, width, height, images, cover_index, tags, consent, is_published, created_at";

function normalizeRowPhotoState(
  row: Pick<
    PortfolioRow,
    "image_url" | "width" | "height" | "images" | "cover_index"
  >,
): PortfolioPhotoState {
  const fallback: PortfolioImage | null =
    row.image_url && row.width > 0 && row.height > 0
      ? { url: row.image_url, width: row.width, height: row.height }
      : null;
  const images = normalizePortfolioImages(row.images, fallback);
  const coverIndex = clampCoverIndex(row.cover_index, images.length);
  const cover = coverImageOf(images, coverIndex);
  return {
    images,
    coverIndex,
    imageUrl: cover?.url ?? row.image_url,
    width: cover?.width ?? row.width,
    height: cover?.height ?? row.height,
  };
}

function mapRow(row: PortfolioRow): PortfolioItemView {
  const photoState = normalizeRowPhotoState(row);
  return {
    id: row.id,
    title: row.title ?? "",
    description: row.description ?? "",
    feature: typeof row.feature === "string" ? row.feature : "",
    priceOverride:
      typeof row.price_override === "string" ? row.price_override : "",
    imageUrl: photoState.imageUrl,
    width: photoState.width,
    height: photoState.height,
    images: photoState.images,
    coverIndex: photoState.coverIndex,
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

async function getShopId(): Promise<string | null> {
  const settings = await getAdminShopSettings();
  return settings?.id ?? null;
}

function revalidatePortfolio(itemId?: string) {
  revalidatePath("/admin/portfolio");
  revalidatePath("/");
  if (itemId) revalidatePath(`/portfolio/${itemId}`);
}

async function optimizePortfolioUpload(bytes: Uint8Array): Promise<
  | { ok: true; bytes: Uint8Array; width: number; height: number }
  | { ok: false; error: string }
> {
  try {
    const optimized = await optimizeImageToWebp(bytes, {
      maxWidth: 1200,
      quality: 82,
    });
    if (optimized.bytes.byteLength > PORTFOLIO_MAX_BYTES) {
      return {
        ok: false,
        error: "作品照片壓縮後仍超過 2MB 上限，請改用較小的照片。",
      };
    }
    return {
      ok: true,
      bytes: optimized.bytes,
      width: optimized.width,
      height: optimized.height,
    };
  } catch {
    return {
      ok: false,
      error: "作品照片自動壓縮成 WebP 失敗，請重新選擇圖片。",
    };
  }
}

async function removePortfolioPaths(
  supabase: SupabaseClient,
  urls: (string | null | undefined)[],
): Promise<void> {
  const paths = Array.from(
    new Set(
      urls
        .map((url) => getPortfolioStoragePath(url))
        .filter((path): path is string => Boolean(path)),
    ),
  );
  if (paths.length === 0) return;
  try {
    await supabase.storage.from(PORTFOLIO_BUCKET).remove(paths);
  } catch {
    // 清除 Storage 檔案失敗不影響資料庫結果
  }
}

async function loadPhotoState(
  supabase: SupabaseClient,
  shopId: string,
  itemId: string,
): Promise<PortfolioPhotoState | null> {
  const { data, error } = await supabase
    .from("portfolio_items")
    .select("image_url, width, height, images, cover_index")
    .eq("id", itemId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (error || !data) return null;
  return normalizeRowPhotoState(
    data as Pick<
      PortfolioRow,
      "image_url" | "width" | "height" | "images" | "cover_index"
    >,
  );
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

  const shopId = await getShopId();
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

  const formWidth = Number(formData.get("width"));
  const formHeight = Number(formData.get("height"));
  if (
    !Number.isInteger(formWidth) ||
    !Number.isInteger(formHeight) ||
    formWidth <= 0 ||
    formHeight <= 0 ||
    formWidth > 20000 ||
    formHeight > 20000
  ) {
    return { ok: false, error: "圖片尺寸資訊不正確，請重新上傳。" };
  }

  const titleValue = formData.get("title");
  const title =
    typeof titleValue === "string" ? titleValue.trim().slice(0, 120) : "";

  const bytes = new Uint8Array(await file.arrayBuffer());
  const extension = detectPortfolioImageExtension(bytes);
  if (!extension) {
    return { ok: false, error: "圖片檔案內容格式不正確，請重新選擇。" };
  }
  const optimized = await optimizePortfolioUpload(bytes);
  if (!optimized.ok) return { ok: false, error: optimized.error };
  const path = `${shopId}/${crypto.randomUUID()}.webp`;

  const { error: uploadError } = await supabase.storage
    .from(PORTFOLIO_BUCKET)
    .upload(path, optimized.bytes, {
      contentType: "image/webp",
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
  const image: PortfolioImage = {
    url: urlData.publicUrl,
    width: optimized.width,
    height: optimized.height,
  };

  const { data: inserted, error: insertError } = await supabase
    .from("portfolio_items")
    .insert({
      shop_id: shopId,
      title: title || null,
      image_url: image.url,
      width: optimized.width,
      height: optimized.height,
      images: [image],
      cover_index: 0,
      tags: [],
      consent: false,
      is_published: true,
      sort_order: 0,
    })
    .select(ITEM_SELECT)
    .single();

  if (insertError || !inserted) {
    // 寫入資料表失敗時，清除剛上傳的檔案避免孤兒檔案
    await removePortfolioPaths(supabase, [image.url]);
    return {
      ok: false,
      error:
        "儲存作品資料失敗，請確認已執行作品牆多圖 migration（0018_portfolio_multi_images.sql）。",
    };
  }

  revalidatePortfolio();
  return { ok: true, item: mapRow(inserted as PortfolioRow) };
}

// 新增單張照片到既有作品（最多 5 張；新增後立即更新作品頁與首頁代表圖資料）
export async function uploadPortfolioItemImageAction(
  formData: FormData,
): Promise<PortfolioActionResult> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const itemIdValue = formData.get("id");
  if (typeof itemIdValue !== "string" || !itemIdValue) {
    return { ok: false, error: "缺少作品編號。" };
  }
  const itemId = itemIdValue;

  const state = await loadPhotoState(supabase, shopId, itemId);
  if (!state) return { ok: false, error: "找不到這件作品。" };
  if (state.images.length >= PORTFOLIO_MAX_IMAGES) {
    return { ok: false, error: `每件作品最多 ${PORTFOLIO_MAX_IMAGES} 張照片。` };
  }

  const fileValue = formData.get("file");
  if (!fileValue || typeof fileValue === "string") {
    return { ok: false, error: "沒有收到圖片檔案。" };
  }
  const file = fileValue as File;
  if (
    !PORTFOLIO_ALLOWED_TYPES.includes(
      file.type as (typeof PORTFOLIO_ALLOWED_TYPES)[number],
    )
  ) {
    return { ok: false, error: "只支援 JPG、PNG、WebP 圖片格式。" };
  }
  if (file.size <= 0) return { ok: false, error: "圖片檔案是空的，請重新選擇。" };
  if (file.size > PORTFOLIO_MAX_BYTES) {
    return {
      ok: false,
      error: "壓縮後的圖片超過 2MB 上限，請改用較小的照片。",
    };
  }

  const formWidth = Number(formData.get("width"));
  const formHeight = Number(formData.get("height"));
  if (
    !Number.isInteger(formWidth) ||
    !Number.isInteger(formHeight) ||
    formWidth <= 0 ||
    formHeight <= 0 ||
    formWidth > 20000 ||
    formHeight > 20000
  ) {
    return { ok: false, error: "圖片尺寸資訊不正確，請重新上傳。" };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const extension = detectPortfolioImageExtension(bytes);
  if (!extension) {
    return { ok: false, error: "圖片檔案內容格式不正確，請重新選擇。" };
  }
  const optimized = await optimizePortfolioUpload(bytes);
  if (!optimized.ok) return { ok: false, error: optimized.error };
  const path = `${shopId}/${crypto.randomUUID()}.webp`;
  const { error: uploadError } = await supabase.storage
    .from(PORTFOLIO_BUCKET)
    .upload(path, optimized.bytes, {
      contentType: "image/webp",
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
  const image: PortfolioImage = {
    url: urlData.publicUrl,
    width: optimized.width,
    height: optimized.height,
  };
  const images = [...state.images, image];
  const coverIndex = clampCoverIndex(state.coverIndex, images.length);
  const cover = coverImageOf(images, coverIndex) ?? image;

  const { data: updated, error: updateError } = await supabase
    .from("portfolio_items")
    .update({
      images,
      cover_index: coverIndex,
      image_url: cover.url,
      width: cover.width,
      height: cover.height,
      updated_at: new Date().toISOString(),
    })
    .eq("id", itemId)
    .eq("shop_id", shopId)
    .select(ITEM_SELECT)
    .single();

  if (updateError || !updated) {
    await removePortfolioPaths(supabase, [image.url]);
    return { ok: false, error: "儲存作品照片失敗，請稍後再試。" };
  }

  revalidatePortfolio(itemId);
  return { ok: true, item: mapRow(updated as PortfolioRow) };
}

// 移除作品中的單張照片（清除該 Storage 檔案；若移除代表圖會自動改選下一張）
export async function removePortfolioItemImageAction(input: {
  id: string;
  index: number;
}): Promise<PortfolioActionResult> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  const shopId = await getShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const state = await loadPhotoState(supabase, shopId, input.id);
  if (!state) return { ok: false, error: "找不到這件作品。" };
  if (!Number.isInteger(input.index) || input.index < 0 || input.index >= state.images.length) {
    return { ok: false, error: "找不到要移除的照片。" };
  }
  if (state.images.length <= 1) {
    return { ok: false, error: "作品至少需要保留一張照片。" };
  }

  const removed = state.images[input.index];
  const images = state.images.filter((_, index) => index !== input.index);
  let nextCoverIndex = state.coverIndex;
  if (input.index < state.coverIndex) {
    nextCoverIndex = state.coverIndex - 1;
  } else if (input.index === state.coverIndex) {
    nextCoverIndex = Math.min(state.coverIndex, images.length - 1);
  }
  nextCoverIndex = clampCoverIndex(nextCoverIndex, images.length);
  const cover = coverImageOf(images, nextCoverIndex) ?? images[0];

  const { data: updated, error: updateError } = await supabase
    .from("portfolio_items")
    .update({
      images,
      cover_index: nextCoverIndex,
      image_url: cover.url,
      width: cover.width,
      height: cover.height,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.id)
    .eq("shop_id", shopId)
    .select(ITEM_SELECT)
    .single();

  if (updateError || !updated) {
    return { ok: false, error: "移除照片失敗，請稍後再試。" };
  }

  if (!images.some((image) => image.url === removed.url)) {
    await removePortfolioPaths(supabase, [removed.url]);
  }

  revalidatePortfolio(input.id);
  return { ok: true, item: mapRow(updated as PortfolioRow) };
}

// 指定代表圖：同步 image_url / width / height 供首頁瀑布流使用
export async function setPortfolioCoverAction(input: {
  id: string;
  coverIndex: number;
}): Promise<PortfolioActionResult> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  const shopId = await getShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const state = await loadPhotoState(supabase, shopId, input.id);
  if (!state) return { ok: false, error: "找不到這件作品。" };
  if (
    !Number.isInteger(input.coverIndex) ||
    input.coverIndex < 0 ||
    input.coverIndex >= state.images.length
  ) {
    return { ok: false, error: "找不到指定的代表圖。" };
  }
  const cover = state.images[input.coverIndex];
  if (!cover) return { ok: false, error: "找不到指定的代表圖。" };

  const { data: updated, error: updateError } = await supabase
    .from("portfolio_items")
    .update({
      cover_index: input.coverIndex,
      image_url: cover.url,
      width: cover.width,
      height: cover.height,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.id)
    .eq("shop_id", shopId)
    .select(ITEM_SELECT)
    .single();

  if (updateError || !updated) {
    return { ok: false, error: "設定代表圖失敗，請稍後再試。" };
  }

  revalidatePortfolio(input.id);
  return { ok: true, item: mapRow(updated as PortfolioRow) };
}

export async function updatePortfolioItemAction(input: {
  id: string;
  title: string;
  description?: string;
  feature?: string;
  priceOverride?: string;
  serviceId: string | null;
  staffId: string | null;
  tags: string[];
  consent: boolean;
  isPublished: boolean;
}): Promise<PortfolioActionResult> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getShopId();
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

  const description =
    typeof input.description === "string" ? input.description.trim() : undefined;
  if (description !== undefined && description.length > 500) {
    return { ok: false, error: "說明不可超過 500 個字。" };
  }

  const feature =
    typeof input.feature === "string"
      ? input.feature.trim().replace(/\s+/g, " ")
      : undefined;
  if (feature !== undefined && feature.length > 30) {
    return { ok: false, error: "作品特色不可超過 30 個字。" };
  }

  const priceOverride =
    typeof input.priceOverride === "string"
      ? input.priceOverride.trim().replace(/\s+/g, " ")
      : undefined;
  if (priceOverride !== undefined && priceOverride.length > 40) {
    return { ok: false, error: "顯示價格覆寫不可超過 40 個字。" };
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

  const consent = Boolean(input.consent);
  const isPublished = consent && Boolean(input.isPublished);
  const updatePayload: Record<string, unknown> = {
    title: title || null,
    service_id: serviceId,
    category_id: categoryId,
    staff_id: staffId,
    tags,
    consent,
    is_published: isPublished,
    updated_at: new Date().toISOString(),
  };
  if (description !== undefined) {
    updatePayload.description = description || null;
  }
  const extrasPayload: Record<string, unknown> = {};
  if (feature !== undefined) extrasPayload.feature = feature || null;
  if (priceOverride !== undefined) {
    extrasPayload.price_override = priceOverride || null;
  }
  const hasExtrasPayload = Object.keys(extrasPayload).length > 0;

  const applyUpdate = (payload: Record<string, unknown>) =>
    supabase
      .from("portfolio_items")
      .update(payload)
      .eq("id", input.id)
      .eq("shop_id", shopId)
      .select(ITEM_SELECT)
      .single();

  let extrasSaved = true;
  let { data: updated, error: updateError } = await applyUpdate({
    ...updatePayload,
    ...extrasPayload,
  });

  if (updateError && hasExtrasPayload && isMissingColumnError(updateError)) {
    if ((feature ?? "") || (priceOverride ?? "")) {
      return {
        ok: false,
        error:
          "請先執行 migration（20261222_0023_portfolio_feature_price_tags.sql）後再儲存作品特色或顯示價格覆寫。",
      };
    }
    // 尚未執行 0023 migration 且兩欄皆為空值時，退回舊欄位更新，其餘設定照常儲存
    ({ data: updated, error: updateError } = await applyUpdate(updatePayload));
    extrasSaved = false;
  }

  if (updateError || !updated) {
    return { ok: false, error: "儲存作品失敗，請稍後再試。" };
  }

  await syncShopCustomTags(supabase, shopId, tags);

  const item = mapRow(updated as PortfolioRow);
  if (extrasSaved) {
    if (feature !== undefined) item.feature = feature;
    if (priceOverride !== undefined) item.priceOverride = priceOverride;
  }

  revalidatePortfolio(input.id);
  return { ok: true, item };
}

export async function addPortfolioCustomTagAction(input: {
  name: string;
}): Promise<PortfolioCustomTagResult> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const name =
    typeof input?.name === "string"
      ? input.name.trim().replace(/\s+/g, " ")
      : "";
  if (!name) return { ok: false, error: "請輸入自訂標籤名稱。" };
  if (name.length > 30) {
    return { ok: false, error: "自訂標籤不可超過 30 個字。" };
  }

  const rootNames = await loadRootCategoryNames(supabase, shopId);
  if (rootNames?.has(name)) {
    return { ok: false, error: "此名稱已是分類標籤，請直接勾選。" };
  }

  const currentResult = await supabase
    .from("shops")
    .select("portfolio_custom_tags")
    .eq("id", shopId)
    .maybeSingle();
  if (currentResult.error) {
    return {
      ok: false,
      error: isMissingColumnError(currentResult.error)
        ? "請先執行 migration（20261222_0023_portfolio_feature_price_tags.sql）後再新增自訂標籤。"
        : "讀取自訂標籤失敗，請稍後再試。",
    };
  }

  const current = normalizeTagList(
    (currentResult.data as { portfolio_custom_tags?: unknown } | null)
      ?.portfolio_custom_tags,
  );
  if (current.includes(name)) return { ok: true, customTags: current };
  if (current.length >= 30) {
    return { ok: false, error: "自訂標籤最多 30 個。" };
  }

  const next = [...current, name];
  const { error } = await supabase
    .from("shops")
    .update({ portfolio_custom_tags: next })
    .eq("id", shopId);
  if (error) {
    return { ok: false, error: "儲存自訂標籤失敗，請稍後再試。" };
  }

  updateTag("shop-settings");
  revalidatePath("/admin/portfolio");
  revalidatePath("/");
  return { ok: true, customTags: next };
}

export async function deletePortfolioItemAction(input: {
  id: string;
}): Promise<PortfolioSimpleResult> {
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const { data: existing } = await supabase
    .from("portfolio_items")
    .select("id, image_url, width, height, images, cover_index")
    .eq("id", input.id)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (!existing) return { ok: false, error: "找不到這件作品。" };

  const photoState = normalizeRowPhotoState(
    existing as Pick<
      PortfolioRow,
      "image_url" | "width" | "height" | "images" | "cover_index"
    >,
  );

  const { error: deleteError } = await supabase
    .from("portfolio_items")
    .delete()
    .eq("id", input.id)
    .eq("shop_id", shopId);
  if (deleteError) return { ok: false, error: "刪除作品失敗，請稍後再試。" };

  // 清除作品全部 Storage 照片（包含 images 內每張與舊版 image_url；失敗不影響資料刪除結果）
  await removePortfolioPaths(supabase, [
    ...photoState.images.map((image) => image.url),
    photoState.imageUrl,
  ]);

  revalidatePortfolio(input.id);
  return { ok: true };
}
