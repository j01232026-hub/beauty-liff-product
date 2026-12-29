import { normalizeLogoState, resolveShopLogoUrl } from "./shop-logo";
import { buildThemeCssVars } from "./theme";
import type { AdminShellPayload } from "./admin-shell-cookie";

export type AdminShellShopInput = {
  shopId: string;
  name?: unknown;
  nameEn?: unknown;
  logoSource?: unknown;
  logoUrl?: unknown;
  logoBuiltin?: unknown;
  themeColor?: unknown;
  accentColor?: unknown;
  backgroundColor?: unknown;
  categoryColors?: unknown;
};

export function buildAdminShellPayload(
  input: AdminShellShopInput,
): AdminShellPayload {
  const name =
    typeof input.name === "string" && input.name.trim()
      ? input.name.trim()
      : "線上服務";
  const nameEn = typeof input.nameEn === "string" ? input.nameEn.trim() : "";
  const title = [name, nameEn].filter(Boolean).join(" ");
  const logoState = normalizeLogoState({
    source: input.logoSource,
    customUrl: input.logoUrl,
    builtinCode: input.logoBuiltin,
  });
  const logoUrl = resolveShopLogoUrl({
    source: logoState.source,
    customUrl: logoState.customUrl,
    builtinCode: logoState.builtinCode,
  });
  const categoryColors = Array.isArray(input.categoryColors)
    ? input.categoryColors.filter(
        (value): value is string => typeof value === "string",
      )
    : undefined;
  const themeVars = buildThemeCssVars({
    primary: typeof input.themeColor === "string" ? input.themeColor : "",
    secondary: typeof input.accentColor === "string" ? input.accentColor : "",
    background:
      typeof input.backgroundColor === "string" ? input.backgroundColor : "",
    categoryColors,
  });
  return {
    shopId: input.shopId,
    name,
    title,
    logoUrl,
    firstChar: Array.from(name)[0] ?? "店",
    bg: themeVars["--bg"],
    brand: themeVars["--brand"],
    accent: themeVars["--brand-soft"],
    themeVars,
  };
}
