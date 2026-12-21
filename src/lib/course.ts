import type { SupabaseClient } from "@supabase/supabase-js";

export const COURSE_CATEGORY_NAME = "美容護膚課程";

export type CourseServiceOption = {
  id: string;
  name: string;
  price: number;
};

type CategoryRow = {
  id: string;
  name: string;
  parent_id: string | null;
};

export async function loadCourseServices(
  supabase: SupabaseClient,
  shopId: string,
): Promise<CourseServiceOption[]> {
  const { data: categoryData, error: categoryError } = await supabase
    .from("service_categories")
    .select("id, name, parent_id")
    .eq("shop_id", shopId);

  if (categoryError) return [];

  const categories = (categoryData ?? []) as CategoryRow[];
  const allowedCategoryIds = new Set(
    categories
      .filter((category) => category.name.trim() === COURSE_CATEGORY_NAME)
      .map((category) => category.id),
  );
  if (allowedCategoryIds.size === 0) return [];

  let changed = true;
  while (changed) {
    changed = false;
    for (const category of categories) {
      if (
        category.parent_id &&
        allowedCategoryIds.has(category.parent_id) &&
        !allowedCategoryIds.has(category.id)
      ) {
        allowedCategoryIds.add(category.id);
        changed = true;
      }
    }
  }

  const { data: serviceData, error: serviceError } = await supabase
    .from("services")
    .select("id, name, price, trial_price")
    .eq("shop_id", shopId)
    .eq("is_active", true)
    .in("category_id", Array.from(allowedCategoryIds))
    .order("sort_order", { ascending: true });

  if (serviceError) return [];

  return ((serviceData ?? []) as {
    id: string;
    name: string;
    price: number | null;
    trial_price: number | null;
  }[]).map((service) => {
    const price = Number(service.price);
    const trialPrice = Number(service.trial_price);
    let resolvedPrice = 0;
    if (Number.isSafeInteger(price) && price > 0) {
      resolvedPrice = price;
    } else if (Number.isSafeInteger(trialPrice) && trialPrice > 0) {
      resolvedPrice = trialPrice;
    }
    return { id: service.id, name: service.name, price: resolvedPrice };
  });
}
