export const ADMIN_FEATURES = [
  {
    key: "calendar",
    label: "行事曆與預約",
    description: "行事曆、預約、卡時段",
  },
  {
    key: "customers",
    label: "客人與回客",
    description: "客人清單、客人詳情、回客清單",
  },
  {
    key: "waitlist",
    label: "候補與訂金",
    description: "候補名單、訂金核對",
  },
  {
    key: "notifications",
    label: "待發送通知",
    description: "LINE 通知佇列與發送",
  },
  {
    key: "checkout",
    label: "結帳對帳與營收",
    description: "結帳、每日對帳、營收報表",
  },
  {
    key: "commission",
    label: "抽成報表",
    description: "抽成報表與抽成設定",
  },
  {
    key: "ecpay",
    label: "綠界金流",
    description: "綠界金流設定與交易紀錄",
  },
  {
    key: "content",
    label: "作品／商品／服務",
    description: "作品牆、商品庫存、服務與分類",
  },
  {
    key: "settings",
    label: "店家設定",
    description: "店鋪設定、開通資料、圖文選單",
  },
] as const;

export type AdminFeatureKey = (typeof ADMIN_FEATURES)[number]["key"];

export const ADMIN_FEATURE_KEYS: AdminFeatureKey[] = ADMIN_FEATURES.map(
  (feature) => feature.key,
);

export function isAdminFeatureKey(value: unknown): value is AdminFeatureKey {
  return (
    typeof value === "string" &&
    (ADMIN_FEATURE_KEYS as string[]).includes(value)
  );
}

export type ParsedStaffPermissions = {
  adminAccess: boolean;
  features: AdminFeatureKey[];
  customerId: string | null;
  phone: string | null;
  linePictureUrl: string | null;
  legacyOwner: boolean;
};

export function parseStaffPermissions(value: unknown): ParsedStaffPermissions {
  const record =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const adminAccess = record.admin_access === true;
  const rawFeatures = Array.isArray(record.admin_features)
    ? record.admin_features
    : [];
  const features = adminAccess
    ? Array.from(new Set(rawFeatures.filter(isAdminFeatureKey)))
    : [];
  return {
    adminAccess,
    features,
    customerId:
      typeof record.customer_id === "string" && record.customer_id.trim()
        ? record.customer_id.trim()
        : null,
    phone:
      typeof record.phone === "string" && record.phone.trim()
        ? record.phone.trim()
        : null,
    linePictureUrl:
      typeof record.line_picture_url === "string" &&
      record.line_picture_url.trim()
        ? record.line_picture_url.trim()
        : null,
    legacyOwner: record.manage_shops === true || record.all === true,
  };
}

export function buildStaffPermissions(
  existing: unknown,
  patch: { adminAccess: boolean; features: AdminFeatureKey[] },
): Record<string, unknown> {
  const record =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  const features = patch.adminAccess
    ? Array.from(new Set(patch.features.filter(isAdminFeatureKey)))
    : [];
  record.admin_access = patch.adminAccess;
  record.admin_features = features;
  return record;
}

export function buildNewStaffPermissionsFromCustomer(customer: {
  id: string;
  phone: string | null;
  linePictureUrl: string | null;
}): Record<string, unknown> {
  return {
    admin_access: false,
    admin_features: [],
    customer_id: customer.id,
    phone: customer.phone,
    line_picture_url: customer.linePictureUrl,
  };
}

// null 表示「總覽」等所有可進後台的人都能看的頁面；"restricted" 僅店主／平台可進。
export function adminFeatureForPath(
  pathname: string | null,
): AdminFeatureKey | null | "restricted" {
  if (!pathname) return null;
  const path = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  if (path === "/admin" || path === "/admin/login") return null;
  if (path.startsWith("/admin/staff")) return "restricted";
  if (path.startsWith("/admin/calendar")) return "calendar";
  if (path.startsWith("/admin/customers") || path.startsWith("/admin/return-list")) {
    return "customers";
  }
  if (path.startsWith("/admin/deposits") || path.startsWith("/admin/waitlist")) {
    return "waitlist";
  }
  if (path.startsWith("/admin/notifications")) return "notifications";
  if (path.startsWith("/admin/reports/commission")) return "commission";
  if (
    path.startsWith("/admin/reports/daily") ||
    path.startsWith("/admin/reports/revenue") ||
    path.startsWith("/admin/checkout")
  ) {
    return "checkout";
  }
  if (path.startsWith("/admin/ecpay")) return "ecpay";
  if (
    path.startsWith("/admin/portfolio") ||
    path.startsWith("/admin/products") ||
    path.startsWith("/admin/services") ||
    path.startsWith("/admin/categories")
  ) {
    return "content";
  }
  if (path.startsWith("/admin/settings") || path.startsWith("/admin/setup")) {
    return "settings";
  }
  if (path.startsWith("/api/admin/reports/commission")) return "commission";
  if (path.startsWith("/api/admin/reports/revenue")) return "checkout";
  if (path.startsWith("/api/admin/setup")) return "settings";
  if (path.startsWith("/api/admin")) return "restricted";
  if (path.startsWith("/admin")) return "restricted";
  return null;
}

export function adminNavFeatureForHref(
  href: string,
): AdminFeatureKey | null | "restricted" {
  return adminFeatureForPath(href);
}
