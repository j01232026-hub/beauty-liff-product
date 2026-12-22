import {
  clampCoverIndex,
  coverImageOf,
  isMissingColumnError,
  normalizePortfolioImages,
  type PortfolioImage,
} from "@/lib/portfolio";
import { formatPortfolioPrice } from "@/lib/portfolio-price";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type {
  PortfolioCategoryOption,
  PortfolioItemView,
  PortfolioServiceOption,
  PortfolioStaffOption,
} from "./types";

type CategoryRow = { id: string; parent_id: string | null; name: string };

type PortfolioRow = {
  id: string;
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
  images: unknown;
  cover_index: number | null;
  tags: string[] | null;
  consent: boolean;
  is_published: boolean;
  created_at: string;
};

const PORTFOLIO_ADMIN_SELECT_BASE =
  "id, staff_id, service_id, category_id, title, description, image_url, width, height, images, cover_index, tags, consent, is_published, created_at";
const PORTFOLIO_ADMIN_SELECT_EXTENDED = `${PORTFOLIO_ADMIN_SELECT_BASE}, feature, price_override`;

type QueryError = { code?: string | null; message?: string | null } | null;

export type PortfolioAdminData = {
  loadError: string | null;
  shopName: string;
  customTags: string[];
  items: PortfolioItemView[];
  services: PortfolioServiceOption[];
  staff: PortfolioStaffOption[];
  categories: PortfolioCategoryOption[];
};

export async function loadPortfolioAdminData(): Promise<PortfolioAdminData> {
  const result: PortfolioAdminData = {
    loadError: null,
    shopName: "",
    customTags: [],
    items: [],
    services: [],
    staff: [],
    categories: [],
  };

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    result.loadError =
      "尚未設定 Supabase 環境變數（NEXT_PUBLIC_SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY）。";
    return result;
  }

  const fetchShop = (withCustomTags: boolean) =>
    supabase
      .from("shops")
      .select(withCustomTags ? "id, name, portfolio_custom_tags" : "id, name")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

  type AdminShopRow = {
    id: string;
    name: string;
    portfolio_custom_tags?: unknown;
  };
  let shop: AdminShopRow | null = null;
  let shopError: QueryError = null;
  const shopExtended = (await fetchShop(true)) as {
    data: AdminShopRow | null;
    error: QueryError;
  };
  if (!shopExtended.error) {
    shop = shopExtended.data;
    shopError = null;
  } else if (isMissingColumnError(shopExtended.error)) {
    const shopLegacy = (await fetchShop(false)) as {
      data: AdminShopRow | null;
      error: QueryError;
    };
    shop = shopLegacy.data;
    shopError = shopLegacy.error;
  } else {
    shopError = shopExtended.error;
  }

  if (shopError || !shop) {
    result.loadError = "目前無法讀取店家資料，請確認資料庫已建立並執行種子資料。";
    return result;
  }

  result.shopName = String(shop.name);
  result.customTags = Array.isArray(shop.portfolio_custom_tags)
    ? Array.from(
        new Set(
          shop.portfolio_custom_tags
            .map((tag) => (typeof tag === "string" ? tag.trim() : ""))
            .filter(Boolean),
        ),
      )
    : [];

  const fetchPortfolio = (select: string) =>
    supabase
      .from("portfolio_items")
      .select(select)
      .eq("shop_id", shop.id)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false });

  const [servicesResult, staffResult, categoriesResult] = await Promise.all([
    supabase
      .from("services")
      .select(
        "id, category_id, name, sort_order, price_type, price, price_male, price_max, trial_price",
      )
      .eq("shop_id", shop.id)
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("staff_members")
      .select("id, display_name, is_active")
      .eq("shop_id", shop.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("service_categories")
      .select("id, parent_id, name")
      .eq("shop_id", shop.id)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
  ]);

  let portfolioRows: PortfolioRow[] = [];
  let portfolioError: QueryError = null;
  const portfolioExtended = await fetchPortfolio(
    PORTFOLIO_ADMIN_SELECT_EXTENDED,
  );
  if (!portfolioExtended.error) {
    portfolioRows = (portfolioExtended.data ?? []) as unknown as PortfolioRow[];
  } else if (isMissingColumnError(portfolioExtended.error)) {
    const portfolioLegacy = await fetchPortfolio(PORTFOLIO_ADMIN_SELECT_BASE);
    portfolioRows = (portfolioLegacy.data ?? []) as unknown as PortfolioRow[];
    portfolioError = portfolioLegacy.error;
  } else {
    portfolioError = portfolioExtended.error;
  }

  if (
    portfolioError ||
    servicesResult.error ||
    staffResult.error ||
    categoriesResult.error
  ) {
    result.loadError =
      "讀取作品資料時發生錯誤，請確認已執行作品牆 migration（0010_portfolio.sql、0018_portfolio_multi_images.sql、0023_portfolio_feature_price_tags.sql）。";
    return result;
  }

  const categories = (categoriesResult.data ?? []) as CategoryRow[];
  const categoryById = new Map(
    categories.map((category) => [category.id, category]),
  );
  const getCategoryPath = (categoryId: string): string => {
    const names: string[] = [];
    const seen = new Set<string>();
    let current = categoryById.get(categoryId);
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      names.unshift(current.name);
      current = current.parent_id
        ? categoryById.get(current.parent_id)
        : undefined;
    }
    return names.join(" › ");
  };
  const getRootCategory = (categoryId: string | null): CategoryRow | null => {
    let current = categoryId ? categoryById.get(categoryId) : undefined;
    const seen = new Set<string>();
    while (current && current.parent_id && !seen.has(current.id)) {
      seen.add(current.id);
      current = categoryById.get(current.parent_id);
    }
    return current ?? null;
  };

  result.categories = categories.map((category) => ({
    id: category.id,
    name: category.name,
    parentId: category.parent_id,
  }));

  result.services = (
    (servicesResult.data ?? []) as {
      id: string;
      category_id: string;
      name: string;
      price_type: string;
      price: number | null;
      price_male: number | null;
      price_max: number | null;
      trial_price: number | null;
    }[]
  ).map((service) => {
    const root = getRootCategory(service.category_id);
    return {
      id: service.id,
      name: service.name,
      categoryPath: getCategoryPath(service.category_id),
      rootCategoryId: root?.id ?? null,
      rootCategoryName: root?.name ?? "",
      priceLabel: formatPortfolioPrice(service, null),
    };
  });

  result.staff = (
    (staffResult.data ?? []) as {
      id: string;
      display_name: string;
      is_active: boolean;
    }[]
  ).map((member) => ({
    id: member.id,
    name: member.display_name,
    isActive: member.is_active,
  }));

  result.items = portfolioRows.map((row) => {
    const fallback: PortfolioImage | null =
      row.image_url && row.width > 0 && row.height > 0
        ? {
            url: row.image_url,
            width: row.width,
            height: row.height,
          }
        : null;
    const images = normalizePortfolioImages(row.images, fallback);
    const coverIndex = clampCoverIndex(row.cover_index, images.length);
    const cover = coverImageOf(images, coverIndex);
    const root = getRootCategory(row.category_id);
    return {
      id: row.id,
      title: row.title ?? "",
      description: row.description ?? "",
      feature: typeof row.feature === "string" ? row.feature : "",
      priceOverride:
        typeof row.price_override === "string" ? row.price_override : "",
      imageUrl: cover?.url ?? row.image_url,
      width: cover?.width ?? row.width,
      height: cover?.height ?? row.height,
      images,
      coverIndex,
      tags: Array.isArray(row.tags) ? row.tags : [],
      consent: row.consent,
      isPublished: row.is_published,
      serviceId: row.service_id,
      staffId: row.staff_id,
      categoryId: root?.id ?? row.category_id,
      createdAt: row.created_at,
    };
  });

  // 既有作品上不屬於大分類的舊標籤也納入自訂標籤選項，避免尚未執行 0023 時遺漏
  const rootNames = new Set(
    result.categories
      .filter((category) => category.parentId === null)
      .map((category) => category.name.trim())
      .filter(Boolean),
  );
  const existingCustomTags = result.items
    .flatMap((item) => item.tags)
    .map((tag) => tag.trim())
    .filter((tag) => tag && !rootNames.has(tag));
  result.customTags = Array.from(
    new Set([...result.customTags, ...existingCustomTags]),
  ).slice(0, 30);

  return result;
}
