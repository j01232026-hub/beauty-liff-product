import { NextResponse } from "next/server";
import { connection } from "next/server";
import type {
  CatalogPanelGroup,
  CatalogPanelService,
  CatalogRootCategory,
} from "@/app/services/services-catalog-client";
import {
  buildPublicTree,
  loadCatalogRows,
  type PublicService,
} from "@/lib/customer-catalog";
import { formatServicePrice } from "@/lib/price-format";
import { getShopSettingsCached } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getCategoryColorVar } from "@/lib/theme";

function formatPanelPrice(service: PublicService): string {
  const text = formatServicePrice(service);
  if (service.price_type === "dual") return text.replace("／NT$ ", "／");
  if (service.price_type === "trial") {
    return text.replace("（體驗價 NT$ ", "（體驗價 ");
  }
  return text;
}

export async function GET() {
  await connection();
  const shopSettings = await getShopSettingsCached();
  const supabase = getSupabaseAdmin();
  if (!shopSettings || !supabase) {
    return NextResponse.json(
      { ok: false, error: "目前無法載入服務資料，請稍後再試。" },
      { status: 500 },
    );
  }

  const rows = await loadCatalogRows(supabase, shopSettings.id, {
    mode: "display",
  });
  if (!rows.ok) {
    return NextResponse.json(
      { ok: false, error: "目前無法載入服務資料，請稍後再試。" },
      { status: 500 },
    );
  }

  const { categories, services } = rows;
  const tree = buildPublicTree(categories);
  const directCounts = new Map<string, number>();
  const servicesByCategory = new Map<string, PublicService[]>();
  for (const service of services) {
    if (!tree.byId.has(service.category_id)) continue;
    directCounts.set(
      service.category_id,
      (directCounts.get(service.category_id) ?? 0) + 1,
    );
    const list = servicesByCategory.get(service.category_id) ?? [];
    list.push(service);
    servicesByCategory.set(service.category_id, list);
  }

  const totals = new Map<string, number>();
  const countServices = (categoryId: string): number => {
    const cached = totals.get(categoryId);
    if (cached !== undefined) return cached;
    let total = directCounts.get(categoryId) ?? 0;
    for (const child of tree.childrenMap.get(categoryId) ?? []) {
      total += countServices(child.id);
    }
    totals.set(categoryId, total);
    return total;
  };

  const colorById = new Map(
    services.map((service, index) => [service.id, getCategoryColorVar(index)]),
  );
  const toPanelService = (service: PublicService): CatalogPanelService => ({
    id: service.id,
    name: service.name,
    imageUrl: service.image_url,
    placeholderColor: colorById.get(service.id) ?? "var(--cat-1)",
    priceText: formatPanelPrice(service),
    durationMinutes: service.duration_minutes,
    bookable: service.is_bookable,
    consultFirst: service.consult_first,
  });

  const rootCards: CatalogRootCategory[] = tree.roots.map((category, index) => {
    const directServices = (servicesByCategory.get(category.id) ?? []).map(
      toPanelService,
    );
    const groups: CatalogPanelGroup[] = [];
    const collectGroups = (categoryId: string) => {
      for (const child of tree.childrenMap.get(categoryId) ?? []) {
        const childServices = servicesByCategory.get(child.id) ?? [];
        if (childServices.length > 0) {
          groups.push({
            id: child.id,
            name: child.name,
            services: childServices.map(toPanelService),
          });
        }
        collectGroups(child.id);
      }
    };
    collectGroups(category.id);

    return {
      id: category.id,
      name: category.name,
      serviceCount: countServices(category.id),
      color: getCategoryColorVar(index),
      imageUrl: category.image_url,
      directServices,
      groups,
    };
  });

  const brandName = [shopSettings.name, shopSettings.nameEn]
    .filter(Boolean)
    .join(" ");

  return NextResponse.json(
    {
      ok: true,
      brandName,
      lineOaId: shopSettings.lineOaId ?? "",
      rootCards,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
