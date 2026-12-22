import type { SupabaseClient } from "@supabase/supabase-js";
import { THEME_PRESETS, normalizeHex, type ThemeColors } from "./theme";

export type HeaderBackgroundSource = "builtin" | "custom" | "off";
export type HeaderBannerId = "milk-tea" | "sage" | "rose" | "mist";

export type HeaderBannerDefinition = {
  id: HeaderBannerId;
  presetId: string;
  presetLabel: string;
  label: string;
  src: string;
};

export const HEADER_BANNERS: HeaderBannerDefinition[] = [
  {
    id: "milk-tea",
    presetId: "nuna",
    presetLabel: "奶茶可可",
    label: "奶茶可可",
    src: "/banners/banner-milk-tea.jpg",
  },
  {
    id: "sage",
    presetId: "sage",
    presetLabel: "鼠尾草綠",
    label: "鼠尾草綠",
    src: "/banners/banner-sage.jpg",
  },
  {
    id: "rose",
    presetId: "rose",
    presetLabel: "乾燥玫瑰",
    label: "乾燥玫瑰",
    src: "/banners/banner-rose.jpg",
  },
  {
    id: "mist",
    presetId: "mist",
    presetLabel: "霧藍灰",
    label: "霧藍灰",
    src: "/banners/banner-mist.jpg",
  },
];

export const HEADER_BACKGROUND_BUCKET = "shop-assets";
export const HEADER_BACKGROUND_MAX_BYTES = 2 * 1024 * 1024;
export const HEADER_BACKGROUND_RECOMMENDED = { width: 1500, height: 375 };
export const HEADER_BACKGROUND_MIN = { width: 1200, height: 300 };

const PRESET_TO_BANNER: Record<string, HeaderBannerId> = {
  nuna: "milk-tea",
  sage: "sage",
  rose: "rose",
  mist: "mist",
};

export function parseHeaderBackgroundSource(
  value: unknown,
): HeaderBackgroundSource | null {
  const normalized = (typeof value === "string" ? value : "").trim().toLowerCase();
  if (normalized === "builtin" || normalized === "custom" || normalized === "off") {
    return normalized;
  }
  return null;
}

export function normalizeHeaderBackgroundSource(
  value: unknown,
): HeaderBackgroundSource {
  return parseHeaderBackgroundSource(value) ?? "builtin";
}

export function normalizeHeaderBannerId(value: unknown): HeaderBannerId {
  const normalized = (typeof value === "string" ? value : "").trim();
  const found = HEADER_BANNERS.find((banner) => banner.id === normalized);
  return found ? found.id : "milk-tea";
}

function hexToRgb(value: string): [number, number, number] {
  const hex = value.replace("#", "");
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}

function colorDistance(a: string, b: string): number {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return (ar - br) ** 2 + (ag - bg) ** 2 + (ab - bb) ** 2;
}

function normalizeThemeColors(colors: ThemeColors): ThemeColors {
  return {
    primary: normalizeHex(colors.primary, THEME_PRESETS[0].colors.primary),
    secondary: normalizeHex(colors.secondary, THEME_PRESETS[0].colors.secondary),
    background: normalizeHex(
      colors.background,
      THEME_PRESETS[0].colors.background,
    ),
    categoryColors: colors.categoryColors,
  };
}

function themeDistance(a: ThemeColors, b: ThemeColors): number {
  let total =
    colorDistance(a.primary, b.primary) * 2 +
    colorDistance(a.secondary, b.secondary) +
    colorDistance(a.background, b.background);
  for (let index = 0; index < 5; index += 1) {
    total += colorDistance(
      a.categoryColors[index] ?? b.categoryColors[index],
      b.categoryColors[index],
    );
  }
  return total;
}

// 依店家目前主題配色自動對應四張內建背景；完全符合預設配色時直接對應，
// 自訂配色則取最接近的預設主題，換配色時背景也會跟著換。
export function resolveHeaderBanner(colors: ThemeColors): HeaderBannerDefinition {
  const normalized = normalizeThemeColors(colors);
  let bestPreset = THEME_PRESETS[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const preset of THEME_PRESETS) {
    const distance = themeDistance(normalized, preset.colors);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestPreset = preset;
    }
  }
  const bannerId = PRESET_TO_BANNER[bestPreset.id] ?? "milk-tea";
  return (
    HEADER_BANNERS.find((banner) => banner.id === bannerId) ?? HEADER_BANNERS[0]
  );
}

export function resolveHeaderBannerId(colors: ThemeColors): HeaderBannerId {
  return resolveHeaderBanner(colors).id;
}

export function getHeaderBannerById(
  bannerId: HeaderBannerId,
): HeaderBannerDefinition {
  return (
    HEADER_BANNERS.find((banner) => banner.id === bannerId) ?? HEADER_BANNERS[0]
  );
}

export type ResolvedHeaderBackground = {
  imageUrl: string;
  kind: "builtin" | "custom";
  bannerId: HeaderBannerId;
  label: string;
};

export function resolveHeaderBackground(input: {
  enabled: boolean;
  source: HeaderBackgroundSource;
  imageUrl: string;
  colors: ThemeColors;
}): ResolvedHeaderBackground | null {
  if (!input.enabled || input.source === "off") return null;

  if (input.source === "custom") {
    const url = input.imageUrl.trim();
    if (!url) return null;
    const banner = resolveHeaderBanner(input.colors);
    return {
      imageUrl: url,
      kind: "custom",
      bannerId: banner.id,
      label: "自己上傳",
    };
  }

  const banner = resolveHeaderBanner(input.colors);
  return {
    imageUrl: banner.src,
    kind: "builtin",
    bannerId: banner.id,
    label: banner.label,
  };
}

type DetectedImage = {
  mime: "image/jpeg" | "image/png" | "image/webp";
  ext: "jpg" | "png" | "webp";
  width: number;
  height: number;
};

function readJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    let marker = bytes[offset + 1];
    while (marker === 0xff && offset + 2 < bytes.length) {
      offset += 1;
      marker = bytes[offset + 1];
    }
    offset += 2;
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01) continue;
    if (marker >= 0xd0 && marker <= 0xd7) continue;
    if (offset + 1 >= bytes.length) break;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 6 < bytes.length) {
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    if (marker === 0xda) break;
    offset += length;
  }
  return null;
}

function readWebpDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (chunk === "VP8X") {
    const width =
      1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height =
      1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8L") {
    const b0 = bytes[21];
    const b1 = bytes[22];
    const b2 = bytes[23];
    const b3 = bytes[24];
    const width = 1 + (b0 | ((b1 & 0x3f) << 8));
    const height =
      1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8 ") {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return null;
    }
    const width = ((bytes[26] | (bytes[27] << 8)) & 0x3fff) || 0;
    const height = ((bytes[28] | (bytes[29] << 8)) & 0x3fff) || 0;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

function detectImage(bytes: Uint8Array): DetectedImage | null {
  if (bytes.length < 24) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const dims = readJpegDimensions(bytes);
    if (!dims) return null;
    return { mime: "image/jpeg", ext: "jpg", ...dims };
  }
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    if (width <= 0 || height <= 0) return null;
    return { mime: "image/png", ext: "png", width, height };
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const dims = readWebpDimensions(bytes);
    if (!dims) return null;
    return { mime: "image/webp", ext: "webp", ...dims };
  }
  return null;
}

export function validateHeaderBackgroundDimensions(width: number, height: number): string | null {
  if (
    width < HEADER_BACKGROUND_MIN.width ||
    height < HEADER_BACKGROUND_MIN.height
  ) {
    return "表頭背景尺寸至少需 1200×300，請重新選擇圖片。";
  }
  if (Math.abs(width / height - 4) > 0.05) {
    return "表頭背景需為 4:1 橫圖，請裁切後再上傳。";
  }
  return null;
}

export async function uploadHeaderBackground(
  supabase: SupabaseClient,
  shopId: string,
  file: File,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!file || file.size <= 0) {
    return { ok: false, error: "請選擇要上傳的表頭背景圖片。" };
  }
  if (file.size > HEADER_BACKGROUND_MAX_BYTES) {
    return { ok: false, error: "表頭背景檔案不可超過 2MB，請重新選擇。" };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectImage(bytes);
  if (!detected) {
    return { ok: false, error: "表頭背景僅支援 JPG、PNG 或 WebP 圖片。" };
  }
  const dimensionError = validateHeaderBackgroundDimensions(
    detected.width,
    detected.height,
  );
  if (dimensionError) return { ok: false, error: dimensionError };

  const objectPath = `${shopId}/header-${crypto.randomUUID()}.${detected.ext}`;
  const { error } = await supabase.storage
    .from(HEADER_BACKGROUND_BUCKET)
    .upload(objectPath, bytes, {
      contentType: detected.mime,
      upsert: false,
      cacheControl: "31536000",
    });

  if (error) {
    return { ok: false, error: "表頭背景上傳失敗，請稍後再試。" };
  }

  const { data } = supabase.storage
    .from(HEADER_BACKGROUND_BUCKET)
    .getPublicUrl(objectPath);
  return { ok: true, url: data.publicUrl };
}

export function isHeaderBackgroundPublicUrl(value: string): boolean {
  if (!value) return false;
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
  try {
    const url = new URL(value);
    if (base && url.origin !== new URL(base).origin) return false;
    return url.pathname.startsWith(
      `/storage/v1/object/public/${HEADER_BACKGROUND_BUCKET}/`,
    );
  } catch {
    return false;
  }
}

export async function deleteHeaderBackgroundByUrl(
  supabase: SupabaseClient,
  value: string,
): Promise<void> {
  const marker = `/storage/v1/object/public/${HEADER_BACKGROUND_BUCKET}/`;
  if (!value.includes(marker)) return;
  const path = value.split(marker)[1]?.split("?")[0];
  if (!path) return;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    decoded = path;
  }
  await supabase.storage.from(HEADER_BACKGROUND_BUCKET).remove([decoded]);
}
