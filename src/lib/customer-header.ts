import { resolveHeaderBackground } from "./header-background";
import type { ShopSettings } from "./shop-settings";
import { resolveShopLogoUrl } from "./shop-logo";

export type CustomerHeaderShop = {
  name: string;
  nameEn: string;
  logoUrl: string;
  headerBgImageUrl: string;
};

// 客人端共用表頭資料（Logo、店名、表頭背景），首頁與其他功能頁共用同一份組法
export function buildCustomerHeaderShop(
  shopSettings: ShopSettings,
): CustomerHeaderShop {
  const legacyParts = shopSettings.name.split(" ").filter(Boolean);
  const name = shopSettings.nameEn
    ? shopSettings.name
    : (legacyParts[0] ?? shopSettings.name);
  const nameEn = shopSettings.nameEn || legacyParts.slice(1).join(" ");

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

  return {
    name,
    nameEn,
    logoUrl,
    headerBgImageUrl: headerBackground?.imageUrl ?? "",
  };
}
