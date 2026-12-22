import { connection } from "next/server";
import { getCurrentCustomer } from "@/lib/customer-session";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  buildPublicTree,
  formatBusinessHours,
  getCategoryPath,
  getPublicCatalogCached,
} from "@/lib/customer-catalog";
import { resolveHeaderBackground } from "@/lib/header-background";
import { formatPortfolioPrice } from "@/lib/portfolio-price";
import { formatServicePrice } from "@/lib/price-format";
import { resolveShopLogoUrl } from "@/lib/shop-logo";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import HomeWall, {
  type WallCategory,
  type WallPortfolio,
  type WallService,
  type WallShop,
} from "./home-wall";
import styles from "./page.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function Home() {
  await connection();

  const [result, shopSettings, customer] = await Promise.all([
    getPublicCatalogCached(),
    getCurrentShopSettings(),
    getCurrentCustomer(),
  ]);

  if (!result.ok) {
    return (
      <main className={styles.errorPage}>
        <section className={styles.noticeCard} role="alert">
          目前無法載入店家資訊，請稍後再試。
        </section>
      </main>
    );
  }

  const { shop, categories, services, portfolio } = result.catalog;
  const tree = buildPublicTree(categories);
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

  const rootCategoryNames = new Set(
    tree.roots.map((category) => category.name.trim()).filter(Boolean),
  );
  const customFilterTagNames = Array.from(
    new Set(
      [
        ...(shopSettings?.portfolioCustomTags ?? []),
        ...portfolio.flatMap((item) => item.tags),
      ]
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ).filter((name) => !rootCategoryNames.has(name));
  const wallCategories: WallCategory[] = [
    ...tree.roots.map(
      (category): WallCategory => ({
        id: category.id,
        name: category.name,
        kind: "category",
      }),
    ),
    ...customFilterTagNames.map(
      (name): WallCategory => ({
        id: `tag:${name}`,
        name,
        kind: "tag",
      }),
    ),
  ];

  const serviceById = new Map(services.map((service) => [service.id, service]));
  const wallPortfolio: WallPortfolio[] = portfolio.map((item) => {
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
      ? serviceById.get(item.serviceId) ?? null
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

  // 店名與英文副標讀 shops 設定；舊資料才退回以空白拆分
  const legacyParts = shop.name.split(" ").filter(Boolean);
  const brandName = shop.name_en
    ? shop.name
    : (legacyParts[0] ?? shop.name);
  const brandEn = shop.name_en || legacyParts.slice(1).join(" ");

  const headerBackground = shopSettings
    ? resolveHeaderBackground({
        enabled: shopSettings.headerBgEnabled,
        source: shopSettings.headerBgSource,
        imageUrl: shopSettings.headerBgImageUrl,
        colors: {
          primary: shopSettings.themeColor,
          secondary: shopSettings.accentColor,
          background: shopSettings.backgroundColor,
          categoryColors: shopSettings.categoryColors,
        },
      })
    : null;
  const logoUrl = shopSettings
    ? resolveShopLogoUrl({
        source: shopSettings.logoSource,
        customUrl: shopSettings.logoUrl,
        builtinCode: shopSettings.logoBuiltin,
      })
    : (shop.logo_url ?? "");

  const favoriteKeys: string[] = [];
  if (customer) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data: favoriteRows, error: favoriteError } = await supabase
        .from("customer_favorites")
        .select("item_type, item_id")
        .eq("shop_id", customer.shopId)
        .eq("customer_id", customer.id);
      if (!favoriteError) {
        for (const row of (favoriteRows ?? []) as {
          item_type: string;
          item_id: string;
        }[]) {
          favoriteKeys.push(`${row.item_type}-${row.item_id}`);
        }
      }
    }
  }

  const wallShop: WallShop = {
    name: brandName,
    nameEn: brandEn,
    logoUrl,
    hours: formatBusinessHours(shop.open_time, shop.close_time),
    address: shop.address ?? "",
    phone: shop.phone ?? "",
    headerBgImageUrl: headerBackground?.imageUrl ?? "",
  };

  return (
    <>
      {headerBackground && (
        <link
          rel="preload"
          as="image"
          href={headerBackground.imageUrl}
          fetchPriority="high"
        />
      )}
      {logoUrl && (
        <link
          rel="preload"
          as="image"
          href={logoUrl}
          fetchPriority="high"
        />
      )}
      <HomeWall
        categories={wallCategories}
        services={wallServices}
        portfolio={wallPortfolio}
        shop={wallShop}
        customer={
          customer
            ? {
                name: customer.name || customer.lineDisplayName || "會員",
                avatarUrl: customer.linePictureUrl,
                needsPhone: !customer.phone,
              }
            : null
        }
        initialFavoriteKeys={favoriteKeys}
      />
    </>
  );
}
