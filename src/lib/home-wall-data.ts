import {
  getCategoryPath,
  type PublicService,
  type PublicTree,
} from "./customer-catalog";
import type { PublicPortfolioItem } from "./portfolio";
import { formatPortfolioPrice } from "./portfolio-price";
import { formatServicePrice } from "./price-format";

export type WallCategory = {
  id: string;
  name: string;
  kind: "category" | "tag";
};

export type WallService = {
  id: string;
  name: string;
  categoryPath: string;
  rootId: string | null;
  rootIndex: number;
  priceLabel: string;
};

export type WallShop = {
  name: string;
  nameEn: string;
  logoUrl: string;
  hours: string;
  address: string;
  phone: string;
  headerBgImageUrl: string;
};

export type WallPortfolio = {
  id: string;
  title: string;
  feature: string;
  priceLabel: string | null;
  imageUrl: string;
  width: number;
  height: number;
  tags: string[];
  rootId: string | null;
};

export const INITIAL_PORTFOLIO_LIMIT = 12;

export function buildWallServices(
  tree: PublicTree,
  services: PublicService[],
): WallService[] {
  const rootIndexById = new Map(
    tree.roots.map((category, index) => [category.id, index]),
  );
  const wallServices: WallService[] = [];
  for (const service of services) {
    if (!tree.byId.has(service.category_id)) continue;
    const path = getCategoryPath(tree.byId, service.category_id);
    const root = path[0];
    wallServices.push({
      id: service.id,
      name: service.name,
      categoryPath: path.map((category) => category.name).join(" › "),
      rootId: root?.id ?? null,
      rootIndex: root ? (rootIndexById.get(root.id) ?? 0) : 0,
      priceLabel: formatServicePrice(service),
    });
  }
  return wallServices;
}

export function buildWallPortfolio(
  tree: PublicTree,
  services: PublicService[],
  portfolio: PublicPortfolioItem[],
): WallPortfolio[] {
  const serviceById = new Map(services.map((service) => [service.id, service]));
  return portfolio.map((item) => {
    let rootId: string | null = null;
    if (item.categoryId && tree.byId.has(item.categoryId)) {
      rootId = getCategoryPath(tree.byId, item.categoryId)[0]?.id ?? null;
    }
    if (!rootId && item.serviceId) {
      const linkedService = serviceById.get(item.serviceId);
      if (linkedService && tree.byId.has(linkedService.category_id)) {
        rootId =
          getCategoryPath(tree.byId, linkedService.category_id)[0]?.id ?? null;
      }
    }
    const service = item.serviceId
      ? (serviceById.get(item.serviceId) ?? null)
      : null;
    return {
      id: item.id,
      title: item.title ?? "",
      feature: item.feature,
      priceLabel: formatPortfolioPrice(service, item.priceOverride),
      imageUrl: item.imageUrl,
      width: item.width,
      height: item.height,
      tags: item.tags,
      rootId,
    };
  });
}

// 首頁膠囊列只顯示大分類（「全部」由前端另外加），自訂標籤不進主膠囊列
export function buildWallCategories(tree: PublicTree): WallCategory[] {
  return tree.roots.map(
    (category): WallCategory => ({
      id: category.id,
      name: category.name,
      kind: "category",
    }),
  );
}

// 各主分類作品實際使用的標籤（排除主分類名稱本身），供選分類後顯示標籤小膠囊
export function buildWallPortfolioTagsByCategory(
  categories: WallCategory[],
  portfolio: WallPortfolio[],
): Record<string, string[]> {
  const rootCategoryNames = new Set(
    categories.map((category) => category.name.trim()).filter(Boolean),
  );
  const byCategory = new Map<string, Set<string>>();
  for (const item of portfolio) {
    if (!item.rootId) continue;
    for (const rawTag of item.tags) {
      const tag = rawTag.trim();
      if (!tag || rootCategoryNames.has(tag)) continue;
      let tags = byCategory.get(item.rootId);
      if (!tags) {
        tags = new Set<string>();
        byCategory.set(item.rootId, tags);
      }
      tags.add(tag);
    }
  }
  return Object.fromEntries(
    Array.from(byCategory.entries()).map(([rootId, tags]) => [
      rootId,
      Array.from(tags),
    ]),
  );
}
