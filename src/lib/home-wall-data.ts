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

export function buildWallCategories(
  tree: PublicTree,
  customTagNames: string[],
  portfolioTags: string[],
): WallCategory[] {
  const rootCategoryNames = new Set(
    tree.roots.map((category) => category.name.trim()).filter(Boolean),
  );
  const tagNames = Array.from(
    new Set(
      [...customTagNames, ...portfolioTags]
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ).filter((name) => !rootCategoryNames.has(name));

  return [
    ...tree.roots.map(
      (category): WallCategory => ({
        id: category.id,
        name: category.name,
        kind: "category",
      }),
    ),
    ...tagNames.map(
      (name): WallCategory => ({
        id: `tag:${name}`,
        name,
        kind: "tag",
      }),
    ),
  ];
}
