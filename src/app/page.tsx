import { connection } from "next/server";
import {
  buildPublicTree,
  formatBusinessHours,
  getCategoryPath,
  loadPublicCatalog,
} from "@/lib/customer-catalog";
import { formatServicePrice } from "@/lib/price-format";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import HomeWall, {
  type WallCategory,
  type WallService,
  type WallShop,
} from "./home-wall";
import styles from "./page.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function Home() {
  await connection();

  const supabase = getSupabaseAdmin();
  const result = supabase ? await loadPublicCatalog(supabase) : null;

  if (!result || !result.ok) {
    return (
      <main className={styles.errorPage}>
        <section className={styles.noticeCard} role="alert">
          目前無法載入店家資訊，請稍後再試。
        </section>
      </main>
    );
  }

  const { shop, categories, services } = result.catalog;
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

  // 店名與英文副標讀 shops 設定；舊資料才退回以空白拆分
  const legacyParts = shop.name.split(" ").filter(Boolean);
  const brandName = shop.name_en
    ? shop.name
    : (legacyParts[0] ?? shop.name);
  const brandEn = shop.name_en || legacyParts.slice(1).join(" ");

  const wallShop: WallShop = {
    name: brandName,
    nameEn: brandEn,
    logoUrl: shop.logo_url ?? "",
    hours: formatBusinessHours(shop.open_time, shop.close_time),
    address: shop.address ?? "",
    phone: shop.phone ?? "",
  };

  return (
    <HomeWall
      categories={wallCategories}
      services={wallServices}
      shop={wallShop}
    />
  );
}
