import { buildLineConsultUrl } from "./line-consult";

export const RICH_MENU_WIDTH = 2500;
export const RICH_MENU_HEIGHT = 1686;
export const RICH_MENU_MAX_BYTES = 1024 * 1024;

export const RICH_MENU_IMAGE_HINT = "JPG／PNG、2500×1686、≤1MB";

export type RichMenuBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type RichMenuAreaTarget = {
  key: string;
  label: string;
  bounds: RichMenuBounds;
  kind: "liff" | "oaMessage";
  path?: string;
};

// 七個固定點擊區（座標依需求固定）
export const RICH_MENU_TARGETS: RichMenuAreaTarget[] = [
  {
    key: "portfolio",
    label: "作品牆",
    bounds: { x: 0, y: 0, width: 730, height: 1686 },
    kind: "liff",
    path: "/",
  },
  {
    key: "booking",
    label: "線上預約",
    bounds: { x: 730, y: 0, width: 590, height: 843 },
    kind: "liff",
    path: "/services",
  },
  {
    key: "products",
    label: "好物推薦",
    bounds: { x: 1320, y: 0, width: 590, height: 843 },
    kind: "liff",
    path: "/products",
  },
  {
    key: "my-bookings",
    label: "我的預約",
    bounds: { x: 1910, y: 0, width: 590, height: 843 },
    kind: "liff",
    path: "/my-bookings",
  },
  {
    key: "me",
    label: "會員中心",
    bounds: { x: 730, y: 843, width: 590, height: 843 },
    kind: "liff",
    path: "/me",
  },
  {
    key: "promo",
    label: "優惠活動",
    bounds: { x: 1320, y: 843, width: 590, height: 843 },
    kind: "liff",
    path: "/",
  },
  {
    key: "consult",
    label: "先諮詢",
    bounds: { x: 1910, y: 843, width: 590, height: 843 },
    kind: "oaMessage",
  },
];

export function buildLiffUrl(
  liffId: string,
  path = "/",
  shopId?: string,
): string {
  const id = liffId.trim();
  const normalizedPath =
    !path || path === "/" ? "" : path.startsWith("/") ? path : `/${path}`;
  const base = `https://liff.line.me/${id}${normalizedPath}`;
  const cleanShopId = (shopId ?? "").trim();
  if (!cleanShopId) return base;
  const query = `shop=${encodeURIComponent(cleanShopId)}`;
  return base.includes("?") ? `${base}&${query}` : `${base}?${query}`;
}

export function buildRichMenuAreas(
  liffId: string,
  oaId: string,
  shopId?: string,
) {
  return RICH_MENU_TARGETS.map((target) => {
    const uri =
      target.kind === "oaMessage"
        ? buildLineConsultUrl(oaId, "")
        : buildLiffUrl(liffId, target.path ?? "/", shopId);
    if (!uri) {
      throw new Error("無法產生圖文選單連結");
    }
    return {
      bounds: target.bounds,
      action: {
        type: "uri" as const,
        label: target.label,
        uri,
      },
    };
  });
}

export function buildRichMenuBody(
  shopName: string,
  liffId: string,
  oaId: string,
  shopId?: string,
) {
  const name = `${shopName.trim() || "店家"} 圖文選單`.slice(0, 300);
  return {
    size: { width: RICH_MENU_WIDTH, height: RICH_MENU_HEIGHT },
    selected: true,
    name,
    chatBarText: "選單",
    areas: buildRichMenuAreas(liffId, oaId, shopId),
  };
}
