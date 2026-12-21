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

type PortfolioRow = {
  id: string;
  title: string | null;
  description: string | null;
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
): Promise<PublicPortfolioItem[]> {
  const { data, error } = await supabase
    .from("portfolio_items")
    .select(
      "id, title, description, image_url, width, height, images, cover_index, tags, service_id, category_id, staff_id",
    )
    .eq("shop_id", shopId)
    .eq("consent", true)
    .eq("is_published", true)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: false })
    .limit(60);

  if (error || !data) return [];

  return (data as PortfolioRow[]).map(mapPortfolioRow);
}
