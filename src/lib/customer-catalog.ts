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
};

export type PublicCategory = {
  id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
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
};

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
      "id, name, name_en, phone, address, open_time, close_time, logo_url, line_oa_url",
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
        "name_en" | "logo_url" | "line_oa_url"
      >),
      name_en: null,
      logo_url: null,
      line_oa_url: null,
    };
  }

  if (!shop) return { ok: false };

  const [categoriesResult, servicesResult, portfolio] = await Promise.all([
    supabase
      .from("service_categories")
      .select("id, parent_id, name, sort_order")
      .eq("shop_id", shop.id)
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("services")
      .select(
        "id, category_id, name, description, price_type, price, price_male, price_max, trial_price, duration_minutes, is_bookable, consult_first, aftercare_text, sort_order",
      )
      .eq("shop_id", shop.id)
      .eq("is_active", true)
      .eq("is_displayed", true)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    loadPublishedPortfolio(supabase, shop.id),
  ]);

  if (categoriesResult.error || servicesResult.error) return { ok: false };

  return {
    ok: true,
    catalog: {
      shop,
      categories: (categoriesResult.data ?? []) as PublicCategory[],
      services: (servicesResult.data ?? []) as PublicService[],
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
    };

    const [categoriesResult, servicesResult, portfolio] = await Promise.all([
      supabase
        .from("service_categories")
        .select("id, parent_id, name, sort_order")
        .eq("shop_id", shop.id)
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("services")
        .select(
          "id, category_id, name, description, price_type, price, price_male, price_max, trial_price, duration_minutes, is_bookable, consult_first, aftercare_text, sort_order",
        )
        .eq("shop_id", shop.id)
        .eq("is_active", true)
        .eq("is_displayed", true)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      loadPublishedPortfolio(supabase, shop.id),
    ]);

    if (categoriesResult.error || servicesResult.error) return { ok: false };

    return {
      ok: true,
      catalog: {
        shop,
        categories: (categoriesResult.data ?? []) as PublicCategory[],
        services: (servicesResult.data ?? []) as PublicService[],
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
