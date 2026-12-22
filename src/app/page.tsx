import { connection } from "next/server";
import { getCurrentCustomer } from "@/lib/customer-session";
import {
  buildPublicTree,
  formatBusinessHours,
  loadCatalogRows,
} from "@/lib/customer-catalog";
import { resolveHeaderBackground } from "@/lib/header-background";
import {
  buildWallCategories,
  buildWallPortfolio,
  buildWallServices,
  INITIAL_PORTFOLIO_LIMIT,
  type WallShop,
} from "@/lib/home-wall-data";
import {
  loadPublishedPortfolioPage,
  loadPublishedPortfolioTags,
} from "@/lib/portfolio";
import { resolveShopLogoUrl } from "@/lib/shop-logo";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import HomeWall from "./home-wall";
import styles from "./page.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function Home() {
  await connection();

  const shopSettings = await getCurrentShopSettings();
  const supabase = getSupabaseAdmin();
  if (!shopSettings || !supabase) {
    return (
      <main className={styles.errorPage}>
        <section className={styles.noticeCard} role="alert">
          目前無法載入店家資訊，請稍後再試。
        </section>
      </main>
    );
  }

  // 店家設定取得後，分類、服務、首屏作品、標籤、會員與收藏全部平行查詢
  const customerPromise = getCurrentCustomer();
  const favoriteKeysPromise: Promise<string[]> = customerPromise.then(
    async (customer) => {
      if (!customer) return [];
      const favoriteSupabase = getSupabaseAdmin();
      if (!favoriteSupabase) return [];
      const { data: favoriteRows, error: favoriteError } =
        await favoriteSupabase
          .from("customer_favorites")
          .select("item_type, item_id")
          .eq("shop_id", customer.shopId)
          .eq("customer_id", customer.id);
      if (favoriteError) return [];
      return ((favoriteRows ?? []) as {
        item_type: string;
        item_id: string;
      }[]).map((row) => `${row.item_type}-${row.item_id}`);
    },
  );

  const [rows, portfolioPage, portfolioTags, customer, favoriteKeys] =
    await Promise.all([
      loadCatalogRows(supabase, shopSettings.id),
      loadPublishedPortfolioPage(supabase, shopSettings.id, {
        offset: 0,
        limit: INITIAL_PORTFOLIO_LIMIT,
      }),
      loadPublishedPortfolioTags(supabase, shopSettings.id),
      customerPromise,
      favoriteKeysPromise,
    ]);

  if (!rows.ok) {
    return (
      <main className={styles.errorPage}>
        <section className={styles.noticeCard} role="alert">
          目前無法載入店家資訊，請稍後再試。
        </section>
      </main>
    );
  }

  const tree = buildPublicTree(rows.categories);
  const wallCategories = buildWallCategories(
    tree,
    shopSettings.portfolioCustomTags ?? [],
    portfolioTags,
  );
  const wallServices = buildWallServices(tree, rows.services);
  const wallPortfolio = buildWallPortfolio(
    tree,
    rows.services,
    portfolioPage.items,
  );

  // 店名與英文副標讀 shops 設定；舊資料才退回以空白拆分
  const legacyParts = shopSettings.name.split(" ").filter(Boolean);
  const brandName = shopSettings.nameEn
    ? shopSettings.name
    : (legacyParts[0] ?? shopSettings.name);
  const brandEn = shopSettings.nameEn || legacyParts.slice(1).join(" ");

  const headerBackground = resolveHeaderBackground({
    enabled: shopSettings.headerBgEnabled,
    source: shopSettings.headerBgSource,
    imageUrl: shopSettings.headerBgImageUrl,
    colors: {
      primary: shopSettings.themeColor,
      secondary: shopSettings.accentColor,
      background: shopSettings.backgroundColor,
      categoryColors: shopSettings.categoryColors,
    },
  });
  const logoUrl = resolveShopLogoUrl({
    source: shopSettings.logoSource,
    customUrl: shopSettings.logoUrl,
    builtinCode: shopSettings.logoBuiltin,
  });

  const wallShop: WallShop = {
    name: brandName,
    nameEn: brandEn,
    logoUrl,
    hours: formatBusinessHours(shopSettings.openTime, shopSettings.closeTime),
    address: shopSettings.address ?? "",
    phone: shopSettings.phone ?? "",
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
        <link rel="preload" as="image" href={logoUrl} fetchPriority="high" />
      )}
      <HomeWall
        categories={wallCategories}
        services={wallServices}
        portfolio={wallPortfolio}
        initialPortfolioHasMore={portfolioPage.hasMore}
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
