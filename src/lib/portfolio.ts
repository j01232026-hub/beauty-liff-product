import type { SupabaseClient } from "@supabase/supabase-js";

export const PORTFOLIO_BUCKET = "portfolio";
export const PORTFOLIO_MAX_BYTES = 2 * 1024 * 1024;
export const PORTFOLIO_ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type PublicPortfolioItem = {
  id: string;
  title: string | null;
  description: string | null;
  imageUrl: string;
  width: number;
  height: number;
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
  tags: string[] | null;
  service_id: string | null;
  category_id: string | null;
  staff_id: string | null;
};

export function mapPortfolioRow(row: PortfolioRow): PublicPortfolioItem {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    imageUrl: row.image_url,
    width: row.width,
    height: row.height,
    tags: Array.isArray(row.tags) ? row.tags : [],
    serviceId: row.service_id,
    categoryId: row.category_id,
    staffId: row.staff_id,
  };
}

// 客人端只讀取同意公開且已發布的作品；尚未執行 migration 時回傳空陣列，不影響首頁
export async function loadPublishedPortfolio(
  supabase: SupabaseClient,
  shopId: string,
): Promise<PublicPortfolioItem[]> {
  const { data, error } = await supabase
    .from("portfolio_items")
    .select(
      "id, title, description, image_url, width, height, tags, service_id, category_id, staff_id",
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
