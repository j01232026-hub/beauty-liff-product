import { readFile } from "node:fs/promises";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  normalizeLineOaId,
} from "./line-consult";
import { getLineLiffId, isLegacyLineEnvFallbackShop } from "./line-config";
import { isValidLiffId } from "./platform-onboarding";
import { decryptSecret } from "./secret-crypto";
import {
  createDefaultRichMenu,
  validateRichMenuImage,
} from "./line-rich-menu-server";
import { RICH_MENU_TARGETS } from "./line-rich-menu";
import {
  getRichMenuBuiltin,
  getRichMenuBuiltinByColors,
  resolveRichMenuBuiltinId,
  type RichMenuBuiltinId,
} from "./rich-menu-builtin";
import {
  DEFAULT_THEME,
  normalizeCategoryColors,
  normalizeHex,
  type ThemeColors,
} from "./theme";

export const SHOP_RICH_MENU_BUCKET = "shop-assets";
const CUSTOM_OBJECT_NAME = "rich-menu-custom";

export type ShopRichMenuState = {
  source: "builtin" | "custom";
  imageUrl: string;
  customImageUrl: string | null;
  builtinId: RichMenuBuiltinId;
  builtinLabel: string;
  builtinSrc: string;
};

export type RichMenuApplySuccess = {
  ok: true;
  skipped: boolean;
  source: "builtin" | "custom";
  palette: RichMenuBuiltinId;
  paletteLabel: string;
  richMenuId: string | null;
  imageUrl: string;
  uploadedAt: string | null;
};

export type RichMenuApplyResult =
  | RichMenuApplySuccess
  | {
      ok: false;
      error: string;
      palette: RichMenuBuiltinId;
      paletteLabel: string;
    };

type ShopRow = Record<string, unknown>;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function logRichMenu(
  event: "applied" | "custom_applied" | "skipped" | "failed",
  payload: Record<string, unknown>,
) {
  const line = `[rich-menu-auto] ${JSON.stringify({ event, ...payload })}`;
  if (event === "failed") console.error(line);
  else console.info(line);
}

function colorsFromRow(row: ShopRow): ThemeColors {
  return {
    primary: normalizeHex(text(row.theme_color), DEFAULT_THEME.primary),
    secondary: normalizeHex(text(row.accent_color), DEFAULT_THEME.secondary),
    background: normalizeHex(
      text(row.background_color),
      DEFAULT_THEME.background,
    ),
    categoryColors: normalizeCategoryColors(
      Array.isArray(row.category_colors)
        ? row.category_colors.map((color) => String(color))
        : null,
    ),
  };
}

async function loadShopRowForRichMenu(
  supabase: SupabaseClient,
  shopId: string,
): Promise<ShopRow | null> {
  const full = await supabase
    .from("shops")
    .select(
      "id, name, line_oa_id, line_messaging_token_enc, line_liff_id_enc, theme_color, accent_color, background_color, category_colors",
    )
    .eq("id", shopId)
    .maybeSingle();
  if (!full.error && full.data) return full.data as ShopRow;

  const fallback = await supabase
    .from("shops")
    .select(
      "id, name, line_oa_id, line_messaging_token_enc, theme_color, accent_color, background_color, category_colors",
    )
    .eq("id", shopId)
    .maybeSingle();
  if (!fallback.error && fallback.data) return fallback.data as ShopRow;
  return null;
}

export async function loadShopCustomRichMenu(
  supabase: SupabaseClient,
  shopId: string,
): Promise<{ url: string } | null> {
  try {
    const { data, error } = await supabase.storage
      .from(SHOP_RICH_MENU_BUCKET)
      .list(shopId, { search: CUSTOM_OBJECT_NAME, limit: 10 });
    if (error || !Array.isArray(data)) return null;
    const item = data.find(
      (entry) =>
        entry.name === CUSTOM_OBJECT_NAME ||
        entry.name.startsWith(`${CUSTOM_OBJECT_NAME}.`),
    );
    if (!item) return null;
    const { data: pub } = supabase.storage
      .from(SHOP_RICH_MENU_BUCKET)
      .getPublicUrl(`${shopId}/${item.name}`);
    if (!pub?.publicUrl) return null;
    const meta = item as { updated_at?: string; created_at?: string };
    const version = meta.updated_at ?? meta.created_at ?? String(Date.now());
    return { url: `${pub.publicUrl}?v=${encodeURIComponent(version)}` };
  } catch {
    return null;
  }
}

export async function saveShopCustomRichMenu(
  supabase: SupabaseClient,
  shopId: string,
  image: Buffer,
  mime: "image/jpeg" | "image/png",
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const objectPath = `${shopId}/${CUSTOM_OBJECT_NAME}`;
  const { error } = await supabase.storage
    .from(SHOP_RICH_MENU_BUCKET)
    .upload(objectPath, new Uint8Array(image), {
      contentType: mime,
      upsert: true,
      cacheControl: "0",
    });
  if (error) {
    return {
      ok: false,
      error: "圖文選單已更新到 LINE，但店家自訂圖預覽儲存失敗，請稍後再試。",
    };
  }
  const { data } = supabase.storage
    .from(SHOP_RICH_MENU_BUCKET)
    .getPublicUrl(objectPath);
  if (!data?.publicUrl) {
    return { ok: false, error: "取得自訂圖文選單預覽網址失敗。" };
  }
  return { ok: true, url: `${data.publicUrl}?v=${Date.now()}` };
}

export async function deleteShopCustomRichMenu(
  supabase: SupabaseClient,
  shopId: string,
): Promise<void> {
  try {
    const { data } = await supabase.storage
      .from(SHOP_RICH_MENU_BUCKET)
      .list(shopId, { search: CUSTOM_OBJECT_NAME, limit: 10 });
    const paths = (Array.isArray(data) ? data : [])
      .filter(
        (entry) =>
          entry.name === CUSTOM_OBJECT_NAME ||
          entry.name.startsWith(`${CUSTOM_OBJECT_NAME}.`),
      )
      .map((entry) => `${shopId}/${entry.name}`);
    if (paths.length > 0) {
      await supabase.storage.from(SHOP_RICH_MENU_BUCKET).remove(paths);
    }
  } catch {
    // 清除自訂圖失敗不影響主流程
  }
}

export async function loadShopRichMenuState(
  supabase: SupabaseClient,
  shopId: string,
  colors: ThemeColors,
): Promise<ShopRichMenuState> {
  const builtin = getRichMenuBuiltinByColors(colors);
  const custom = await loadShopCustomRichMenu(supabase, shopId);
  if (custom) {
    return {
      source: "custom",
      imageUrl: custom.url,
      customImageUrl: custom.url,
      builtinId: builtin.id,
      builtinLabel: builtin.label,
      builtinSrc: builtin.src,
    };
  }
  return {
    source: "builtin",
    imageUrl: builtin.src,
    customImageUrl: null,
    builtinId: builtin.id,
    builtinLabel: builtin.label,
    builtinSrc: builtin.src,
  };
}

async function resolveRichMenuLiffId(
  row: ShopRow,
  liffIdOverride?: string,
): Promise<string> {
  const override = (liffIdOverride ?? "").trim();
  if (override && isValidLiffId(override)) return override;
  const encrypted = text(row.line_liff_id_enc);
  if (encrypted) {
    const decrypted = decryptSecret(encrypted)?.trim() ?? "";
    if (decrypted && isValidLiffId(decrypted)) return decrypted;
  }
  // 只有明確標示的舊店（預設生活美學）才退回全站環境變數 LIFF ID；
  // 其他店未設定自己的 LIFF ID 就不產生錯誤連結，避免用到別店 LIFF。
  const shopId = text(row.id);
  if (isLegacyLineEnvFallbackShop(shopId)) {
    return getLineLiffId();
  }
  return "";
}

async function loadBuiltinImage(
  id: RichMenuBuiltinId,
): Promise<{ buffer: Buffer; mime: "image/jpeg"; fileName: string } | null> {
  const builtin = getRichMenuBuiltin(id);
  try {
    const buffer = await readFile(
      path.join(process.cwd(), "public", "rich-menu", builtin.fileName),
    );
    return { buffer, mime: "image/jpeg", fileName: builtin.fileName };
  } catch {
    return null;
  }
}

type ApplyBuiltinOptions = {
  reason: string;
  colors?: ThemeColors;
  tokenOverride?: string;
  oaIdOverride?: string;
  liffIdOverride?: string;
  shopNameOverride?: string;
  // 改配色時若店家已有自訂圖，尊重自訂圖不覆蓋（恢復內建圖傳 false）
  respectCustom?: boolean;
};

export async function applyBuiltinRichMenuToShop(
  supabase: SupabaseClient,
  shopId: string,
  options: ApplyBuiltinOptions,
): Promise<RichMenuApplyResult> {
  const row = await loadShopRowForRichMenu(supabase, shopId);
  const colors = options.colors ?? (row ? colorsFromRow(row) : DEFAULT_THEME);
  const paletteId = resolveRichMenuBuiltinId(colors);
  const builtin = getRichMenuBuiltin(paletteId);
  const baseLog = {
    reason: options.reason,
    shopId,
    palette: paletteId,
    paletteLabel: builtin.label,
    source: "builtin",
  };

  if (row && options.respectCustom !== false) {
    const custom = await loadShopCustomRichMenu(supabase, shopId);
    if (custom) {
      logRichMenu("skipped", {
        ...baseLog,
        note: "店家已自訂圖文選單，保留自訂圖不覆蓋",
      });
      return {
        ok: true,
        skipped: true,
        source: "custom",
        palette: paletteId,
        paletteLabel: builtin.label,
        richMenuId: null,
        imageUrl: custom.url,
        uploadedAt: null,
      };
    }
  }

  if (!row) {
    const error = "找不到店家資料。";
    logRichMenu("failed", { ...baseLog, error });
    return {
      ok: false,
      error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }

  const token =
    (options.tokenOverride ?? "").trim() ||
    decryptSecret(text(row.line_messaging_token_enc)) ||
    "";
  const oaId = normalizeLineOaId(
    options.oaIdOverride ?? text(row.line_oa_id),
  );
  const liffId = await resolveRichMenuLiffId(row, options.liffIdOverride);
  const shopName = options.shopNameOverride?.trim() || text(row.name) || "店家";
  if (!token) {
    const error =
      "尚未設定可用的 LINE Messaging API Access Token，請先由平台管理員完成 LINE 連線設定。";
    logRichMenu("failed", { ...baseLog, error });
    return {
      ok: false,
      error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }
  if (!oaId) {
    const error =
      "尚未設定 LINE 官方帳號 ID，請先由平台管理員完成 LINE 連線設定。";
    logRichMenu("failed", { ...baseLog, error });
    return {
      ok: false,
      error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }
  if (!liffId) {
    const error =
      "尚未設定 LIFF ID，無法產生圖文選單連結，請先由平台管理員完成設定。";
    logRichMenu("failed", { ...baseLog, error });
    return {
      ok: false,
      error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }

  const image = await loadBuiltinImage(paletteId);
  if (!image) {
    const error = `找不到內建圖文選單檔案 ${builtin.fileName}。`;
    logRichMenu("failed", { ...baseLog, error });
    return {
      ok: false,
      error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }

  const upload = await createDefaultRichMenu({
    token,
    shopName,
    liffId,
    oaId,
    shopId,
    image: image.buffer,
    mime: image.mime,
  });
  if (!upload.ok) {
    logRichMenu("failed", { ...baseLog, error: upload.error });
    return {
      ok: false,
      error: upload.error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }

  logRichMenu("applied", {
    ...baseLog,
    richMenuId: upload.richMenuId,
    image: image.fileName,
    zones: RICH_MENU_TARGETS.map((target) => `${target.label}:${target.bounds.x},${target.bounds.y},${target.bounds.width},${target.bounds.height}`),
  });
  return {
    ok: true,
    skipped: false,
    source: "builtin",
    palette: paletteId,
    paletteLabel: builtin.label,
    richMenuId: upload.richMenuId,
    imageUrl: builtin.src,
    uploadedAt: new Date().toISOString(),
  };
}

export async function applyCustomRichMenuToShop(params: {
  supabase: SupabaseClient;
  shopId: string;
  image: Buffer;
  mime: "image/jpeg" | "image/png";
  reason: string;
  colors?: ThemeColors;
  shopNameOverride?: string;
  oaIdOverride?: string;
  liffIdOverride?: string;
  persistCustom?: boolean;
}): Promise<RichMenuApplyResult> {
  const { supabase, shopId, image, reason } = params;
  const row = await loadShopRowForRichMenu(supabase, shopId);
  const colors = params.colors ?? (row ? colorsFromRow(row) : DEFAULT_THEME);
  const paletteId = resolveRichMenuBuiltinId(colors);
  const builtin = getRichMenuBuiltin(paletteId);
  const baseLog = {
    reason,
    shopId,
    palette: paletteId,
    paletteLabel: builtin.label,
    source: "custom",
  };

  const validation = validateRichMenuImage(image);
  if (!validation.ok) {
    logRichMenu("failed", { ...baseLog, error: validation.error });
    return {
      ok: false,
      error: validation.error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }
  if (!row) {
    const error = "找不到店家資料。";
    logRichMenu("failed", { ...baseLog, error });
    return {
      ok: false,
      error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }

  const token = decryptSecret(text(row.line_messaging_token_enc)) || "";
  const oaId = normalizeLineOaId(
    params.oaIdOverride ?? text(row.line_oa_id),
  );
  const liffId = await resolveRichMenuLiffId(row, params.liffIdOverride);
  const shopName = params.shopNameOverride?.trim() || text(row.name) || "店家";
  if (!token) {
    const error =
      "尚未設定可用的 LINE Messaging API Access Token，請先由平台管理員完成 LINE 連線設定。";
    logRichMenu("failed", { ...baseLog, error });
    return {
      ok: false,
      error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }
  if (!oaId) {
    const error =
      "尚未設定 LINE 官方帳號 ID，請先由平台管理員完成 LINE 連線設定。";
    logRichMenu("failed", { ...baseLog, error });
    return {
      ok: false,
      error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }
  if (!liffId) {
    const error =
      "尚未設定 LIFF ID，無法產生圖文選單連結，請先由平台管理員完成設定。";
    logRichMenu("failed", { ...baseLog, error });
    return {
      ok: false,
      error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }

  const upload = await createDefaultRichMenu({
    token,
    shopName,
    liffId,
    oaId,
    shopId,
    image,
    mime: validation.mime,
  });
  if (!upload.ok) {
    logRichMenu("failed", { ...baseLog, error: upload.error });
    return {
      ok: false,
      error: upload.error,
      palette: paletteId,
      paletteLabel: builtin.label,
    };
  }

  let imageUrl = "";
  if (params.persistCustom !== false) {
    const saved = await saveShopCustomRichMenu(
      supabase,
      shopId,
      image,
      validation.mime,
    );
    if (!saved.ok) {
      logRichMenu("failed", {
        ...baseLog,
        richMenuId: upload.richMenuId,
        error: saved.error,
      });
      return {
        ok: false,
        error: saved.error,
        palette: paletteId,
        paletteLabel: builtin.label,
      };
    }
    imageUrl = saved.url;
  }

  logRichMenu("custom_applied", {
    ...baseLog,
    richMenuId: upload.richMenuId,
    image: "店家自訂圖",
    zones: RICH_MENU_TARGETS.map((target) => `${target.label}:${target.bounds.x},${target.bounds.y},${target.bounds.width},${target.bounds.height}`),
  });
  return {
    ok: true,
    skipped: false,
    source: "custom",
    palette: paletteId,
    paletteLabel: builtin.label,
    richMenuId: upload.richMenuId,
    imageUrl,
    uploadedAt: new Date().toISOString(),
  };
}

// 平台 LINE 連線頁手動上傳時使用：沿用既有邏輯，成功後同步存成自訂圖以利店家後台預覽／恢復內建
export async function resolveShopRichMenuLiffId(
  supabase: SupabaseClient,
  shopId: string,
): Promise<string> {
  const row = await loadShopRowForRichMenu(supabase, shopId);
  return resolveRichMenuLiffId(row ?? {});
}

export function normalizeShopThemeColors(input: {
  primary: string;
  secondary: string;
  background: string;
  categoryColors: string[];
}): ThemeColors {
  return {
    primary: normalizeHex(input.primary, DEFAULT_THEME.primary),
    secondary: normalizeHex(input.secondary, DEFAULT_THEME.secondary),
    background: normalizeHex(input.background, DEFAULT_THEME.background),
    categoryColors: normalizeCategoryColors(input.categoryColors),
  };
}
