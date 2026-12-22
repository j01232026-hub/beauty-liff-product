import type { SupabaseClient } from "@supabase/supabase-js";
import {
  resolveHeaderBanner,
  type HeaderBannerId,
} from "./header-background";
import {
  deleteServiceImageByUrl,
  isServiceImagePublicUrl,
  uploadServiceImageFile,
} from "./service-images";
import type { ThemeColors } from "./theme";

export type ShopLogoSource = "none" | "custom" | "builtin";
export type LogoPaletteId = HeaderBannerId;
export type LogoPatternId =
  | "lotus"
  | "profile"
  | "lashes"
  | "camellia"
  | "butterfly";

export type LogoPaletteDefinition = {
  id: LogoPaletteId;
  presetId: string;
  label: string;
};

export type LogoPatternDefinition = {
  id: LogoPatternId;
  file: string;
  label: string;
};

export type BuiltinLogoDefinition = {
  code: string;
  palette: LogoPaletteId;
  paletteLabel: string;
  pattern: LogoPatternId;
  patternLabel: string;
  label: string;
  src: string;
};

export const LOGO_PALETTES: LogoPaletteDefinition[] = [
  { id: "milk-tea", presetId: "nuna", label: "奶茶可可" },
  { id: "sage", presetId: "sage", label: "鼠尾草綠" },
  { id: "rose", presetId: "rose", label: "乾燥玫瑰" },
  { id: "mist", presetId: "mist", label: "霧藍灰" },
];

export const LOGO_PATTERNS: LogoPatternDefinition[] = [
  { id: "lotus", file: "logo1-lotus.png", label: "蓮花" },
  { id: "profile", file: "logo2-profile.png", label: "側臉" },
  { id: "lashes", file: "logo3-lashes.png", label: "眉眼" },
  { id: "camellia", file: "logo4-camellia.png", label: "山茶花" },
  { id: "butterfly", file: "logo5-butterfly.png", label: "蝴蝶" },
];

export const BUILTIN_LOGOS: BuiltinLogoDefinition[] = LOGO_PALETTES.flatMap(
  (palette) =>
    LOGO_PATTERNS.map((pattern) => ({
      code: buildBuiltinLogoCode(palette.id, pattern.id),
      palette: palette.id,
      paletteLabel: palette.label,
      pattern: pattern.id,
      patternLabel: pattern.label,
      label: `${palette.label}・${pattern.label}`,
      src: `/logos/${palette.id}/${pattern.file}`,
    })),
);

const BUILTIN_LOGO_BY_CODE = new Map(
  BUILTIN_LOGOS.map((logo) => [logo.code, logo]),
);

export function parseLogoSource(value: unknown): ShopLogoSource | null {
  const normalized =
    typeof value === "string" ? value.trim().toLowerCase() : "";
  if (
    normalized === "none" ||
    normalized === "custom" ||
    normalized === "builtin"
  ) {
    return normalized;
  }
  return null;
}

export function buildBuiltinLogoCode(
  palette: LogoPaletteId,
  pattern: LogoPatternId,
): string {
  return `${palette}:${pattern}`;
}

// 支援標準編號（milk-tea:lotus）及舊式/路徑寫法（milk-tea-lotus、milk-tea/logo1-lotus.png）
export function parseBuiltinLogoCode(
  value: unknown,
): { palette: LogoPaletteId; pattern: LogoPatternId } | null {
  const normalized =
    typeof value === "string" ? value.trim().toLowerCase() : "";
  const match = normalized.match(
    /^(milk-tea|sage|rose|mist)[:\-/](?:logo[1-5]-)?(lotus|profile|lashes|camellia|butterfly)$/,
  );
  if (!match) return null;
  return {
    palette: match[1] as LogoPaletteId,
    pattern: match[2] as LogoPatternId,
  };
}

export function getBuiltinLogoByCode(
  value: unknown,
): BuiltinLogoDefinition | null {
  const parsed = parseBuiltinLogoCode(value);
  if (!parsed) return null;
  return (
    BUILTIN_LOGO_BY_CODE.get(
      buildBuiltinLogoCode(parsed.palette, parsed.pattern),
    ) ?? null
  );
}

// 沿用表頭背景的主題配色對應，將目前主題配對到內建 Logo 配色資料夾
export function resolveLogoPalette(colors: ThemeColors): LogoPaletteId {
  return resolveHeaderBanner(colors).id;
}

export function normalizeLogoState(input: {
  source?: unknown;
  customUrl?: unknown;
  builtinCode?: unknown;
}): {
  source: ShopLogoSource;
  customUrl: string;
  builtinCode: string;
} {
  const customUrl =
    typeof input.customUrl === "string" ? input.customUrl.trim() : "";
  const builtin = parseBuiltinLogoCode(input.builtinCode);
  const rawSource = parseLogoSource(input.source);

  let source: ShopLogoSource;
  if (rawSource) {
    source = rawSource;
    if (source === "builtin" && !builtin) {
      source = customUrl ? "custom" : "none";
    }
    if (source === "custom" && !customUrl) {
      source = "none";
    }
  } else {
    // 尚未有 logo_source 欄位的舊資料：有舊 logo_url 就沿用顯示
    source = customUrl ? "custom" : "none";
  }

  return {
    source,
    customUrl: source === "custom" ? customUrl : "",
    builtinCode:
      source === "builtin" && builtin
        ? buildBuiltinLogoCode(builtin.palette, builtin.pattern)
        : "",
  };
}

export function resolveShopLogoUrl(input: {
  source: ShopLogoSource;
  customUrl: string;
  builtinCode: string;
}): string {
  if (input.source === "custom") return input.customUrl.trim();
  if (input.source === "builtin") {
    return getBuiltinLogoByCode(input.builtinCode)?.src ?? "";
  }
  return "";
}

export type ShopLogoUploadResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

// 沿用服務主圖上傳：同一 Storage bucket、2MB 上限、JPEG/PNG/WebP 魔術位元組驗證
export async function uploadShopLogoFile(
  supabase: SupabaseClient,
  shopId: string,
  file: File,
): Promise<ShopLogoUploadResult> {
  const result = await uploadServiceImageFile(supabase, shopId, file);
  if (result.ok) return result;
  const message = result.error.includes("上傳主圖失敗")
    ? "上傳 Logo 失敗，請確認已執行服務主圖 migration 與 Storage bucket 設定。"
    : result.error;
  return { ok: false, error: message };
}

export function isShopLogoPublicUrl(value: string): boolean {
  return isServiceImagePublicUrl(value);
}

export async function deleteShopLogoByUrl(
  supabase: SupabaseClient,
  value: string | null | undefined,
): Promise<void> {
  await deleteServiceImageByUrl(supabase, value);
}
