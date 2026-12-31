import type { SupabaseClient } from "@supabase/supabase-js";

export const PORTFOLIO_BUCKET = "portfolio";
export const PORTFOLIO_MAX_BYTES = 2 * 1024 * 1024;
export const PORTFOLIO_ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type PortfolioImage = {
  url: string;
  width: number;
  height: number;
};

export type PublicPortfolioItem = {
  id: string;
  title: string | null;
  description: string | null;
  feature: string;
  priceOverride: string;
  imageUrl: string;
  width: number;
  height: number;
  images: PortfolioImage[];
  coverIndex: number;
  tags: string[];
  serviceId: string | null;
  categoryId: string | null;
  staffId: string | null;
};

export type PortfolioRow = {
  id: string;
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
  service_id: string | null;
  category_id: string | null;
  staff_id: string | null;
};

export const PORTFOLIO_MAX_IMAGES = 5;

const PORTFOLIO_PUBLIC_SELECT =
  "id, title, description, image_url, width, height, images, cover_index, tags, service_id, category_id, staff_id";
const PORTFOLIO_PUBLIC_SELECT_EXTENDED = `${PORTFOLIO_PUBLIC_SELECT}, feature, price_override`;

const MISSING_COLUMN_CODES = new Set(["42703", "PGRST204"]);

export function isMissingColumnError(
  error: { code?: string | null; message?: string | null } | null,
): boolean {
  if (!error) return false;
  if (error.code && MISSING_COLUMN_CODES.has(error.code)) return true;
  return /column .* does not exist|schema cache|could not find the .* column/i.test(
    error.message ?? "",
  );
}

export function isPortfolioImage(value: unknown): value is PortfolioImage {
  if (!value || typeof value !== "object") return false;
  const image = value as Record<string, unknown>;
  return (
    typeof image.url === "string" &&
    image.url.length > 0 &&
    Number.isFinite(Number(image.width)) &&
    Number(image.width) > 0 &&
    Number.isFinite(Number(image.height)) &&
    Number(image.height) > 0
  );
}

export function normalizePortfolioImages(
  rawImages: unknown,
  fallback: PortfolioImage | null,
): PortfolioImage[] {
  const parsed: PortfolioImage[] = Array.isArray(rawImages)
    ? rawImages.filter(isPortfolioImage).map((image) => ({
        url: image.url,
        width: Math.round(Number(image.width)),
        height: Math.round(Number(image.height)),
      }))
    : [];
  if (parsed.length > 0) return parsed;
  return fallback ? [fallback] : [];
}

export function clampCoverIndex(coverIndex: unknown, length: number): number {
  const value = Number(coverIndex);
  if (!Number.isInteger(value) || value < 0 || value >= length) return 0;
  return value;
}

export function coverImageOf(
  images: PortfolioImage[],
  coverIndex: number,
): PortfolioImage | null {
  if (images.length === 0) return null;
  return images[clampCoverIndex(coverIndex, images.length)] ?? images[0] ?? null;
}

export function mapPortfolioRow(row: PortfolioRow): PublicPortfolioItem {
  const fallback: PortfolioImage | null =
    row.image_url && row.width > 0 && row.height > 0
      ? { url: row.image_url, width: row.width, height: row.height }
      : null;
  const images = normalizePortfolioImages(row.images, fallback);
  const coverIndex = clampCoverIndex(row.cover_index, images.length);
  const cover = coverImageOf(images, coverIndex);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    feature: typeof row.feature === "string" ? row.feature : "",
    priceOverride:
      typeof row.price_override === "string" ? row.price_override : "",
    imageUrl: cover?.url ?? row.image_url,
    width: cover?.width ?? row.width,
    height: cover?.height ?? row.height,
    images,
    coverIndex,
    tags: Array.isArray(row.tags) ? row.tags : [],
    serviceId: row.service_id,
    categoryId: row.category_id,
    staffId: row.staff_id,
  };
}

// 從公開 URL 取出 portfolio Storage 內的路徑（不是本站 bucket 的網址回傳 null）
export function getPortfolioStoragePath(imageUrl: string | null | undefined): string | null {
  if (!imageUrl) return null;
  const marker = `/storage/v1/object/public/${PORTFOLIO_BUCKET}/`;
  const index = imageUrl.indexOf(marker);
  if (index < 0) return null;
  const path = decodeURIComponent(
    imageUrl.slice(index + marker.length).split("?")[0] ?? "",
  );
  return path || null;
}

export function detectPortfolioImageExtension(
  bytes: Uint8Array,
): "jpg" | "png" | "webp" | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (pngSignature.every((value, index) => bytes[index] === value)) return "png";
  const isRiff =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46;
  const isWebp =
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50;
  if (isRiff && isWebp) return "webp";
  return null;
}

// 客人端只讀取同意公開且已發布的作品；尚未執行 migration 時回傳空陣列，不影響首頁
export async function loadPublishedPortfolio(
  supabase: SupabaseClient,
  shopId: string,
  limit = 60,
): Promise<PublicPortfolioItem[]> {
  const fetchItems = (select: string) =>
    supabase
      .from("portfolio_items")
      .select(select)
      .eq("shop_id", shopId)
      .eq("consent", true)
      .eq("is_published", true)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(limit);

  let result = await fetchItems(PORTFOLIO_PUBLIC_SELECT_EXTENDED);
  if (result.error && isMissingColumnError(result.error)) {
    // 尚未執行 0023 migration 時退回舊欄位，特色與價格覆寫採空值
    result = await fetchItems(PORTFOLIO_PUBLIC_SELECT);
  }
  if (result.error || !result.data) return [];

  return (result.data as unknown as PortfolioRow[]).map(mapPortfolioRow);
}

const PORTFOLIO_WALL_SELECT =
  "id, title, image_url, width, height, tags, service_id, category_id";
const PORTFOLIO_WALL_SELECT_EXTENDED = `${PORTFOLIO_WALL_SELECT}, feature, price_override`;

function mapWallPortfolioRow(
  row: Omit<PortfolioRow, "description" | "images" | "cover_index" | "staff_id">,
): PublicPortfolioItem {
  const image: PortfolioImage | null =
    row.image_url && row.width > 0 && row.height > 0
      ? { url: row.image_url, width: row.width, height: row.height }
      : null;
  return {
    id: row.id,
    title: row.title,
    description: null,
    feature: typeof row.feature === "string" ? row.feature : "",
    priceOverride:
      typeof row.price_override === "string" ? row.price_override : "",
    imageUrl: image?.url ?? row.image_url,
    width: image?.width ?? row.width,
    height: image?.height ?? row.height,
    images: image ? [image] : [],
    coverIndex: 0,
    tags: Array.isArray(row.tags) ? row.tags : [],
    serviceId: row.service_id,
    categoryId: row.category_id,
    staffId: null,
  };
}

// 首頁作品牆 / 篩選 / 我的收藏只需要封面與標籤欄位，不撈描述與整包圖片陣列
export async function loadPublishedPortfolioForWall(
  supabase: SupabaseClient,
  shopId: string,
  options?: { limit?: number; ids?: string[] },
): Promise<PublicPortfolioItem[]> {
  if (options?.ids && options.ids.length === 0) return [];
  const fetchItems = (select: string) => {
    let query = supabase
      .from("portfolio_items")
      .select(select)
      .eq("shop_id", shopId)
      .eq("consent", true)
      .eq("is_published", true);
    if (options?.ids) query = query.in("id", options.ids);
    return query
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(options?.limit ?? 500);
  };

  let result = await fetchItems(PORTFOLIO_WALL_SELECT_EXTENDED);
  if (result.error && isMissingColumnError(result.error)) {
    result = await fetchItems(PORTFOLIO_WALL_SELECT);
  }
  if (result.error || !result.data) return [];
  return (result.data as unknown as Parameters<typeof mapWallPortfolioRow>[0][]).map(
    mapWallPortfolioRow,
  );
}

export type PublishedPortfolioPageOptions = {
  offset?: number;
  limit?: number;
  tag?: string | null;
};

export type PublishedPortfolioPage = {
  items: PublicPortfolioItem[];
  hasMore: boolean;
};

// 首頁作品牆分頁：一次多抓 1 筆判斷是否還有下一頁
export async function loadPublishedPortfolioPage(
  supabase: SupabaseClient,
  shopId: string,
  options: PublishedPortfolioPageOptions = {},
): Promise<PublishedPortfolioPage> {
  const rawLimit = Number(options.limit ?? 12);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), 24)
    : 12;
  const rawOffset = Number(options.offset ?? 0);
  const offset = Number.isFinite(rawOffset)
    ? Math.max(Math.trunc(rawOffset), 0)
    : 0;
  const tag = (options.tag ?? "").trim();

  const fetchItems = (select: string) => {
    let query = supabase
      .from("portfolio_items")
      .select(select)
      .eq("shop_id", shopId)
      .eq("consent", true)
      .eq("is_published", true);
    if (tag) query = query.contains("tags", [tag]);
    return query
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(offset, offset + limit);
  };

  let result = await fetchItems(PORTFOLIO_PUBLIC_SELECT_EXTENDED);
  if (result.error && isMissingColumnError(result.error)) {
    // 尚未執行 0023 migration 時退回舊欄位，特色與價格覆寫採空值
    result = await fetchItems(PORTFOLIO_PUBLIC_SELECT);
  }
  if (result.error || !result.data) return { items: [], hasMore: false };

  const rows = result.data as unknown as PortfolioRow[];
  return {
    items: rows.slice(0, limit).map(mapPortfolioRow),
    hasMore: rows.length > limit,
  };
}

// 首頁篩選膠囊需要所有已發布作品的標籤清單，只取 tags 欄位降低資料量
export async function loadPublishedPortfolioTags(
  supabase: SupabaseClient,
  shopId: string,
): Promise<string[]> {
  const result = await supabase
    .from("portfolio_items")
    .select("tags")
    .eq("shop_id", shopId)
    .eq("consent", true)
    .eq("is_published", true);
  if (result.error || !result.data) return [];
  return (result.data as { tags: string[] | null }[]).flatMap((row) =>
    Array.isArray(row.tags) ? row.tags : [],
  );
}

export async function loadPublishedPortfolioItem(
  supabase: SupabaseClient,
  shopId: string,
  itemId: string,
): Promise<PublicPortfolioItem | null> {
  const fetchItem = (select: string) =>
    supabase
      .from("portfolio_items")
      .select(select)
      .eq("id", itemId)
      .eq("shop_id", shopId)
      .eq("consent", true)
      .eq("is_published", true)
      .maybeSingle();

  let result = await fetchItem(PORTFOLIO_PUBLIC_SELECT_EXTENDED);
  if (result.error && isMissingColumnError(result.error)) {
    result = await fetchItem(PORTFOLIO_PUBLIC_SELECT);
  }
  if (result.error || !result.data) return null;

  return mapPortfolioRow(result.data as unknown as PortfolioRow);
}
