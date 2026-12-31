import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import {
  loadPublishedPortfolio,
  type PublicPortfolioItem,
} from "./portfolio";
import { getCurrentShopSettings } from "./shop-settings-server";
import { getSupabaseAdmin } from "./supabase-admin";

export type PublicShop = {
  id: string;
  name: string;
  name_en: string | null;
  phone: string | null;
  address: string | null;
  open_time: string | null;
  close_time: string | null;
  logo_url: string | null;
  line_oa_url: string | null;
  line_oa_id: string | null;
};

export type PublicCategory = {
  id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  image_url: string | null;
};

// 只包含客人端可看的服務欄位
export type PublicService = {
  id: string;
  category_id: string;
  name: string;
  description: string | null;
  price_type: string;
  price: number | null;
  price_male: number | null;
  price_max: number | null;
  trial_price: number | null;
  duration_minutes: number;
  is_bookable: boolean;
  consult_first: boolean;
  aftercare_text: string | null;
  sort_order: number;
  image_url: string | null;
};

const CATEGORY_BASE_SELECT = "id, parent_id, name, sort_order";
const SERVICE_BASE_SELECT =
  "id, category_id, name, description, price_type, price, price_male, price_max, trial_price, duration_minutes, is_bookable, consult_first, aftercare_text, sort_order";
// 首頁作品牆與服務價目只需要顯示／計價欄位，不撈長文描述與術後照護
const SERVICE_DISPLAY_SELECT =
  "id, category_id, name, price_type, price, price_male, price_max, trial_price, duration_minutes, is_bookable, consult_first";
const MISSING_IMAGE_COLUMN_CODES = new Set(["42703", "PGRST204"]);

function isMissingImageColumnError(
  error: { code?: string | null; message?: string | null } | null,
): boolean {
  if (!error) return false;
  if (error.code && MISSING_IMAGE_COLUMN_CODES.has(error.code)) return true;
  return /image_url/i.test(error.message ?? "");
}

export async function loadCatalogRows(
  supabase: SupabaseClient,
  shopId: string,
  options?: { mode?: "full" | "display" },
): Promise<
  | { ok: true; categories: PublicCategory[]; services: PublicService[] }
  | { ok: false }
> {
  const displayOnly = options?.mode === "display";
  const serviceBaseSelect = displayOnly
    ? SERVICE_DISPLAY_SELECT
    : SERVICE_BASE_SELECT;
  const fetchRows = (withImage: boolean) =>
    Promise.all([
      supabase
        .from("service_categories")
        .select(
          withImage
            ? `${CATEGORY_BASE_SELECT}, image_url`
            : CATEGORY_BASE_SELECT,
        )
        .eq("shop_id", shopId)
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("services")
        .select(withImage ? `${serviceBaseSelect}, image_url` : serviceBaseSelect)
        .eq("shop_id", shopId)
        .eq("is_active", true)
        .eq("is_displayed", true)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
    ]);

  let [categoriesResult, servicesResult] = await fetchRows(true);
  if (categoriesResult.error || servicesResult.error) {
    const missingColumn =
      isMissingImageColumnError(categoriesResult.error) ||
      isMissingImageColumnError(servicesResult.error);
    if (!missingColumn) return { ok: false };
    // 尚未執行主圖 migration 時退回舊欄位，不影響客人端瀏覽
    [categoriesResult, servicesResult] = await fetchRows(false);
    if (categoriesResult.error || servicesResult.error) return { ok: false };
  }

  const categories = (
    (categoriesResult.data ?? []) as unknown as Record<string, unknown>[]
  ).map((row) => ({
    id: String(row.id),
    parent_id: (row.parent_id as string | null) ?? null,
    name: String(row.name),
    sort_order: Number(row.sort_order) || 0,
    image_url: row.image_url ? String(row.image_url) : null,
  }));
  const services = (
    (servicesResult.data ?? []) as unknown as Record<string, unknown>[]
  ).map((row) => ({
    ...(row as unknown as Omit<PublicService, "image_url">),
    description:
      typeof row.description === "string" ? row.description : null,
    aftercare_text:
      typeof row.aftercare_text === "string" ? row.aftercare_text : null,
    sort_order: Number(row.sort_order) || 0,
    image_url: row.image_url ? String(row.image_url) : null,
  }));

  return { ok: true, categories, services };
}

export type PublicCatalog = {
  shop: PublicShop;
  categories: PublicCategory[];
  services: PublicService[];
  portfolio: PublicPortfolioItem[];
};

export async function loadPublicCatalog(
  supabase: SupabaseClient,
): Promise<{ ok: true; catalog: PublicCatalog } | { ok: false }> {
  const extendedShop = await supabase
    .from("shops")
    .select(
      "id, name, name_en, phone, address, open_time, close_time, logo_url, line_oa_url, line_oa_id",
    )
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  let shop = extendedShop.data as PublicShop | null;

  if (extendedShop.error) {
    // 尚未執行 migration 時退回舊欄位
    const legacyShop = await supabase
      .from("shops")
      .select("id, name, phone, address, open_time, close_time")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (legacyShop.error || !legacyShop.data) return { ok: false };
    shop = {
      ...(legacyShop.data as Omit<
        PublicShop,
        "name_en" | "logo_url" | "line_oa_url" | "line_oa_id"
      >),
      name_en: null,
      logo_url: null,
      line_oa_url: null,
      line_oa_id: null,
    };
  }

  if (!shop) return { ok: false };

  const [rows, portfolio] = await Promise.all([
    loadCatalogRows(supabase, shop.id),
    loadPublishedPortfolio(supabase, shop.id),
  ]);
  if (!rows.ok) return { ok: false };

  return {
    ok: true,
    catalog: {
      shop,
      categories: rows.categories,
      services: rows.services,
      portfolio,
    },
  };
}

// 同一請求內共用店家設定，分類與服務平行查詢
export const getPublicCatalogCached = cache(
  async (): Promise<{ ok: true; catalog: PublicCatalog } | { ok: false }> => {
    const supabase = getSupabaseAdmin();
    if (!supabase) return { ok: false };

    const shopSettings = await getCurrentShopSettings();
    if (!shopSettings) return { ok: false };

    const shop: PublicShop = {
      id: shopSettings.id,
      name: shopSettings.name,
      name_en: shopSettings.nameEn || null,
      phone: shopSettings.phone || null,
      address: shopSettings.address || null,
      open_time: shopSettings.openTime || null,
      close_time: shopSettings.closeTime || null,
      logo_url: shopSettings.logoUrl || null,
      line_oa_url: shopSettings.lineOaUrl || null,
      line_oa_id: shopSettings.lineOaId || null,
    };

    const [rows, portfolio] = await Promise.all([
      loadCatalogRows(supabase, shop.id),
      loadPublishedPortfolio(supabase, shop.id),
    ]);
    if (!rows.ok) return { ok: false };

    return {
      ok: true,
      catalog: {
        shop,
        categories: rows.categories,
        services: rows.services,
        portfolio,
      },
    };
  },
);

export type PublicTree = {
  roots: PublicCategory[];
  byId: Map<string, PublicCategory>;
  childrenMap: Map<string | null, PublicCategory[]>;
};

// 只保留自身與所有祖先都啟用的分類
export function buildPublicTree(categories: PublicCategory[]): PublicTree {
  const rawById = new Map(categories.map((category) => [category.id, category]));

  const isFullyActive = (category: PublicCategory): boolean => {
    const seen = new Set<string>();
    let current: PublicCategory | undefined = category;

    while (current) {
      if (seen.has(current.id)) return false;
      seen.add(current.id);
      if (!current.parent_id) return true;
      current = rawById.get(current.parent_id);
    }

    return false;
  };

  const valid = categories.filter(isFullyActive);
  const byId = new Map(valid.map((category) => [category.id, category]));
  const childrenMap = new Map<string | null, PublicCategory[]>();

  for (const category of valid) {
    const parentKey =
      category.parent_id && byId.has(category.parent_id)
        ? category.parent_id
        : null;
    const siblings = childrenMap.get(parentKey) ?? [];
    siblings.push(category);
    childrenMap.set(parentKey, siblings);
  }

  return {
    roots: childrenMap.get(null) ?? [],
    byId,
    childrenMap,
  };
}

export function getCategoryPath(
  byId: Map<string, PublicCategory>,
  categoryId: string,
): PublicCategory[] {
  const path: PublicCategory[] = [];
  const seen = new Set<string>();
  let current = byId.get(categoryId);

  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift(current);
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }

  return path;
}

export function formatBusinessHours(
  openTime: string | null,
  closeTime: string | null,
): string {
  const format = (value: string | null) => (value ? value.slice(0, 5) : "");
  const open = format(openTime);
  const close = format(closeTime);
  if (!open || !close) return "";
  return `${open}–${close}`;
}
