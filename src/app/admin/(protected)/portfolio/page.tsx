import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  clampCoverIndex,
  coverImageOf,
  normalizePortfolioImages,
  type PortfolioImage,
} from "@/lib/portfolio";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import PortfolioManager from "./portfolio-manager";
import type {
  PortfolioItemView,
  PortfolioServiceOption,
  PortfolioStaffOption,
} from "./types";
import styles from "./portfolio.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type CategoryRow = { id: string; parent_id: string | null; name: string };

type PortfolioRow = {
  id: string;
  staff_id: string | null;
  service_id: string | null;
  category_id: string | null;
  title: string | null;
  description: string | null;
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

export default async function AdminPortfolioPage() {
  await connection();
  await requireAdmin();

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let shopName = "";
  let items: PortfolioItemView[] = [];
  let services: PortfolioServiceOption[] = [];
  let staff: PortfolioStaffOption[] = [];

  if (!supabase) {
    loadError =
      "尚未設定 Supabase 環境變數（NEXT_PUBLIC_SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY）。";
  } else {
    const { data: shop, error: shopError } = await supabase
      .from("shops")
      .select("id, name")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (shopError || !shop) {
      loadError = "目前無法讀取店家資料，請確認資料庫已建立並執行種子資料。";
    } else {
      shopName = String(shop.name);
      const [portfolioResult, servicesResult, staffResult, categoriesResult] =
        await Promise.all([
          supabase
            .from("portfolio_items")
            .select(
              "id, staff_id, service_id, category_id, title, description, image_url, width, height, images, cover_index, tags, consent, is_published, created_at",
            )
            .eq("shop_id", shop.id)
            .order("sort_order", { ascending: true })
            .order("created_at", { ascending: false }),
          supabase
            .from("services")
            .select("id, category_id, name, sort_order")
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

      if (
        portfolioResult.error ||
        servicesResult.error ||
        staffResult.error ||
        categoriesResult.error
      ) {
        loadError =
          "讀取作品資料時發生錯誤，請確認已執行作品牆 migration（0010_portfolio.sql、0018_portfolio_multi_images.sql）。";
      } else {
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

        services = (
          (servicesResult.data ?? []) as {
            id: string;
            category_id: string;
            name: string;
          }[]
        ).map((service) => ({
          id: service.id,
          name: service.name,
          categoryPath: getCategoryPath(service.category_id),
        }));

        staff = (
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

        items = ((portfolioResult.data ?? []) as PortfolioRow[]).map((row) => {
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
          return {
            id: row.id,
            title: row.title ?? "",
            description: row.description ?? "",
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
            categoryId: row.category_id,
            createdAt: row.created_at,
          };
        });
      }
    }
  }

  return (
    <div className={styles.content}>
      {loadError ? (
        <section className={styles.errorBox} role="alert">
          {loadError}
        </section>
      ) : (
        <PortfolioManager
          shopName={shopName}
          initialItems={items}
          services={services}
          staff={staff}
        />
      )}
    </div>
  );
}
