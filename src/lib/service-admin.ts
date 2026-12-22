export type AdminCategoryRow = {
  id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  is_active: boolean;
  image_url: string | null;
};

export type AdminServiceRow = {
  id: string;
  category_id: string;
  name: string;
  price_type: string;
  price: number | null;
  price_male: number | null;
  price_max: number | null;
  trial_price: number | null;
  duration_minutes: number;
  is_active: boolean;
  is_displayed: boolean;
  is_bookable: boolean;
  consult_first: boolean;
  sort_order: number;
  image_url: string | null;
};

export type CategoryTree = {
  byId: Map<string, AdminCategoryRow>;
  childrenMap: Map<string | null, AdminCategoryRow[]>;
  roots: AdminCategoryRow[];
};

export function buildAdminCategoryTree(
  categories: AdminCategoryRow[],
): CategoryTree {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const childrenMap = new Map<string | null, AdminCategoryRow[]>();

  for (const category of categories) {
    const parentKey =
      category.parent_id && byId.has(category.parent_id)
        ? category.parent_id
        : null;
    const siblings = childrenMap.get(parentKey) ?? [];
    siblings.push(category);
    childrenMap.set(parentKey, siblings);
  }

  return {
    byId,
    childrenMap,
    roots: childrenMap.get(null) ?? [],
  };
}

export function getAdminCategoryPath(
  byId: Map<string, AdminCategoryRow>,
  categoryId: string,
): AdminCategoryRow[] {
  const path: AdminCategoryRow[] = [];
  const seen = new Set<string>();
  let current = byId.get(categoryId);

  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift(current);
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }

  return path;
}

export type AdminCategoryGroupOption = {
  id: string;
  label: string;
  is_active: boolean;
};

export type AdminCategoryGroup = {
  id: string;
  name: string;
  is_active: boolean;
  options: AdminCategoryGroupOption[];
};

// 依大分類分組的服務歸屬選項：
// 已有次分類的大分類只開放選次分類；沒有次分類的大分類可直接掛載
export function buildAdminCategoryGroups(
  categories: AdminCategoryRow[],
): AdminCategoryGroup[] {
  const tree = buildAdminCategoryTree(categories);
  return tree.roots.map((root) => {
    const children = tree.childrenMap.get(root.id) ?? [];
    if (children.length > 0) {
      return {
        id: root.id,
        name: root.name,
        is_active: root.is_active,
        options: children.map((child) => ({
          id: child.id,
          label: child.name,
          is_active: child.is_active,
        })),
      };
    }
    return {
      id: root.id,
      name: root.name,
      is_active: root.is_active,
      options: [
        {
          id: root.id,
          label: `${root.name}（直接掛載）`,
          is_active: root.is_active,
        },
      ],
    };
  });
}

export function getAdminCategoryPathText(
  byId: Map<string, AdminCategoryRow>,
  categoryId: string,
): string {
  return getAdminCategoryPath(byId, categoryId)
    .map((category) => category.name)
    .join(" › ");
}

const priceFormatter = new Intl.NumberFormat("zh-TW");

export function formatAdminAmount(value: number | null): string {
  if (value === null || value === undefined) return "—";
  return `NT$ ${priceFormatter.format(value)}`;
}

export function formatAdminServicePrice(service: {
  price_type: string;
  price: number | null;
  price_male: number | null;
  price_max: number | null;
  trial_price: number | null;
}): string {
  switch (service.price_type) {
    case "dual":
      return `${formatAdminAmount(service.price)}／${formatAdminAmount(service.price_male)}`;
    case "starting":
      return `${formatAdminAmount(service.price)} 起`;
    case "range":
      return `${formatAdminAmount(service.price)}–${formatAdminAmount(service.price_max).replace("NT$ ", "")}`;
    case "trial":
      return `${formatAdminAmount(service.price)}（體驗 ${formatAdminAmount(service.trial_price)}）`;
    case "quote":
      return "諮詢報價";
    case "fixed":
    default:
      return formatAdminAmount(service.price);
  }
}

export type ServiceStatusTone = "bookable" | "consult" | "inactive";

export function getAdminServiceStatus(service: {
  is_active: boolean;
  is_displayed: boolean;
  is_bookable: boolean;
  consult_first: boolean;
}): { label: string; tone: ServiceStatusTone; showHidden: boolean } {
  if (!service.is_active) {
    return { label: "已停用", tone: "inactive", showHidden: false };
  }
  if (service.consult_first) {
    return {
      label: "諮詢中",
      tone: "consult",
      showHidden: !service.is_displayed,
    };
  }
  if (service.is_bookable) {
    return {
      label: "預約中",
      tone: "bookable",
      showHidden: !service.is_displayed,
    };
  }
  return {
    label: service.is_displayed ? "未開放" : "未顯示",
    tone: "inactive",
    showHidden: false,
  };
}
