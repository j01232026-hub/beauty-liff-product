import { connection } from "next/server";
import {
  buildPublicTree,
  formatBusinessHours,
  getCategoryPath,
  getPublicCatalogCached,
} from "@/lib/customer-catalog";
import { resolveHeaderBackground } from "@/lib/header-background";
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

  const result = await getPublicCatalogCached();
  const shopSettings = await getCurrentShopSettings();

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

  const wallCategories: WallCategory[] = tree.roots.map((category) => ({
    id: category.id,
    name: category.name,
  }));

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
    return {
      id: item.id,
      title: item.title ?? "",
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
      />
    </>
  );
}
