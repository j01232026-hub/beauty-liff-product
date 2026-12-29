"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { isValidLineOaIdInput } from "@/lib/line-consult";
import { encryptSecret } from "@/lib/secret-crypto";
import {
  deleteHeaderBackgroundByUrl,
  isHeaderBackgroundPublicUrl,
  parseHeaderBackgroundSource,
  resolveHeaderBannerId,
  type HeaderBackgroundSource,
} from "@/lib/header-background";
import {
  buildBuiltinLogoCode,
  deleteShopLogoByUrl,
  isShopLogoPublicUrl,
  normalizeLogoState,
  parseBuiltinLogoCode,
  parseLogoSource,
  resolveLogoPalette,
  type ShopLogoSource,
} from "@/lib/shop-logo";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  DEFAULT_THEME,
  HEX_COLOR_PATTERN,
  normalizeCategoryColors,
  normalizeHex,
} from "@/lib/theme";
import { normalizeProductMode, PRODUCT_MODE_OPTIONS } from "@/lib/products";
import type { SettingsFormState } from "./form-state";

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MIGRATION_HINT =
  "資料庫尚未套用最新 migration（缺少店家設定欄位），請先執行 supabase/migrations/20261220_0003_shop_theme.sql、supabase/migrations/20261221_0009_topup_plans.sql、supabase/migrations/20261221_0011_notifications.sql、supabase/migrations/20261221_0012_return_list.sql、supabase/migrations/20261221_0013_peak_deposit.sql、supabase/migrations/20261221_0019_peak_payment_rules.sql、supabase/migrations/20261222_0020_header_background.sql、supabase/migrations/20261222_0021_shop_logo.sql、supabase/migrations/20261222_0024_line_login_and_notification_queue.sql、supabase/migrations/20261222_0025_products_inventory.sql、supabase/migrations/20261223_0029_customer_notify_prefs.sql 與 supabase/migrations/20261223_0030_line_connection.sql。";

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

// 新開關預設允許；舊版頁面若未送出新參數，維持允許而不覆寫成關閉
function allowToggle(formData: FormData, key: string): boolean {
  const values = formData.getAll(key).map((value) => String(value));
  if (values.length === 0) return true;
  return values.includes("on");
}

// 舊版表單若完全沒送出新開關，沿用資料庫原值
function optionalToggle(
  formData: FormData,
  key: string,
  fallback: boolean,
): boolean {
  const values = formData.getAll(key).map((value) => String(value));
  if (values.length === 0) return fallback;
  return values.includes("on");
}

function validateUrl(value: string, label: string): string | null {
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) {
    return `${label}需以 http:// 或 https:// 開頭。`;
  }
  return null;
}

export async function updateShopSettingsAction(
  _prevState: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  if (!(await isAdminAuthenticated())) {
    redirect("/admin/login");
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { error: "尚未設定 Supabase 環境變數，無法儲存。" };
  }

  const adminSettings = await getAdminShopSettings();
  if (!adminSettings) {
    return { error: "找不到目前店家資料，請確認資料庫已有店家。" };
  }
  const { data: shop, error: shopError } = await supabase
    .from("shops")
    .select(
      "id, theme_color, accent_color, background_color, category_colors, logo_url, logo_source, logo_builtin, header_bg_enabled, header_bg_source, header_bg_builtin, header_bg_image_url",
    )
    .eq("id", adminSettings.id)
    .maybeSingle();

  if (shopError) {
    const message = shopError.message ?? "";
    const missingColumn =
      shopError.code === "42703" ||
      shopError.code === "PGRST204" ||
      /column .* does not exist|could not find the .* column/i.test(message);
    return {
      error: missingColumn
        ? MIGRATION_HINT
        : "找不到目前店家資料，請確認資料庫已有店家。",
    };
  }
  if (!shop) {
    return { error: "找不到目前店家資料，請確認資料庫已有店家。" };
  }

  const existingShop = shop as {
    id: string;
    theme_color: string | null;
    accent_color: string | null;
    background_color: string | null;
    category_colors: string[] | null;
    logo_url: string | null;
    logo_source: string | null;
    logo_builtin: string | null;
    header_bg_enabled: boolean | null;
    header_bg_source: string | null;
    header_bg_builtin: string | null;
    header_bg_image_url: string | null;
  };

  const name = text(formData, "name");
  if (!name) return { error: "請輸入店名。" };

  const openTime = text(formData, "open_time");
  const closeTime = text(formData, "close_time");
  if (openTime && !TIME_PATTERN.test(openTime)) {
    return { error: "開始營業時間格式需為 HH:MM。" };
  }
  if (closeTime && !TIME_PATTERN.test(closeTime)) {
    return { error: "結束營業時間格式需為 HH:MM。" };
  }

  const rawPrimary = text(formData, "theme_color");
  const rawSecondary = text(formData, "accent_color");
  const rawBackground = text(formData, "background_color");
  if (
    !HEX_COLOR_PATTERN.test(rawPrimary) ||
    !HEX_COLOR_PATTERN.test(rawSecondary) ||
    !HEX_COLOR_PATTERN.test(rawBackground)
  ) {
    return { error: "主題顏色格式需為 #RRGGBB。" };
  }

  let parsedCategoryColors: unknown;
  try {
    parsedCategoryColors = JSON.parse(text(formData, "category_colors"));
  } catch {
    parsedCategoryColors = null;
  }
  if (
    !Array.isArray(parsedCategoryColors) ||
    parsedCategoryColors.length !== 5 ||
    !parsedCategoryColors.every(
      (color) => typeof color === "string" && HEX_COLOR_PATTERN.test(color),
    )
  ) {
    return { error: "分類色條顏色格式不正確（需 5 個 #RRGGBB 色碼）。" };
  }
  const categoryColors = normalizeCategoryColors(
    parsedCategoryColors.map((color) => String(color)),
  );

  let parsedTopupPlans: unknown;
  try {
    parsedTopupPlans = JSON.parse(text(formData, "topup_plans"));
  } catch {
    parsedTopupPlans = null;
  }
  if (
    !Array.isArray(parsedTopupPlans) ||
    parsedTopupPlans.length !== 3 ||
    !parsedTopupPlans.every((row) => {
      if (!row || typeof row !== "object") return false;
      const amount = Number((row as { amount?: unknown }).amount);
      const bonus = Number((row as { bonus?: unknown }).bonus);
      return (
        Number.isSafeInteger(amount) &&
        amount > 0 &&
        Number.isSafeInteger(bonus) &&
        bonus >= 0
      );
    })
  ) {
    return {
      error:
        "儲值方案格式不正確（三檔儲值金額需為正整數，贈券金額需為 0 以上整數）。",
    };
  }
  const topupPlans = (parsedTopupPlans as { amount: number; bonus: number }[]).map(
    (row) => ({ amount: Number(row.amount), bonus: Number(row.bonus) }),
  );

  const closedWeekdays = Array.from(
    new Set(
      formData
        .getAll("closed_weekdays")
        .map((value) => Number(String(value)))
        .filter(
          (day) => Number.isInteger(day) && day >= 0 && day <= 6,
        ),
    ),
  ).sort((a, b) => a - b);

  const contactEmail = text(formData, "contact_email");
  if (
    contactEmail &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)
  ) {
    return { error: "聯絡 Email 格式不正確。" };
  }

  const rawReturnDays = text(formData, "return_visit_days");
  const returnVisitDays = Number(rawReturnDays);
  if (
    !rawReturnDays ||
    !Number.isInteger(returnVisitDays) ||
    returnVisitDays < 1 ||
    returnVisitDays > 365
  ) {
    return { error: "久未回店天數需為 1–365 的整數。" };
  }

  const peakStartDate = text(formData, "peak_start_date");
  const peakEndDate = text(formData, "peak_end_date");
  const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
  if (peakStartDate && !DATE_PATTERN.test(peakStartDate)) {
    return { error: "旺季開始日期格式不正確。" };
  }
  if (peakEndDate && !DATE_PATTERN.test(peakEndDate)) {
    return { error: "旺季結束日期格式不正確。" };
  }
  if (peakStartDate && peakEndDate && peakStartDate > peakEndDate) {
    return { error: "旺季結束日期不可早於開始日期。" };
  }
  const rawDepositAmount = text(formData, "peak_deposit_amount") || "300";
  const peakDepositAmount = Number(rawDepositAmount);
  if (
    !Number.isInteger(peakDepositAmount) ||
    peakDepositAmount <= 0 ||
    peakDepositAmount > 100000
  ) {
    return { error: "旺季訂金金額需為 1–100000 的整數。" };
  }
  const rawDueHours = text(formData, "peak_deposit_due_hours") || "2";
  const peakDepositDueHours = Number(rawDueHours);
  if (
    !Number.isInteger(peakDepositDueHours) ||
    peakDepositDueHours < 1 ||
    peakDepositDueHours > 72
  ) {
    return { error: "匯款期限小時數需為 1–72 的整數。" };
  }
  const rawWaitlistHours = text(formData, "waitlist_claim_hours") || "2";
  const waitlistClaimHours = Number(rawWaitlistHours);
  if (
    !Number.isInteger(waitlistClaimHours) ||
    waitlistClaimHours < 1 ||
    waitlistClaimHours > 72
  ) {
    return { error: "候補認領期限小時數需為 1–72 的整數。" };
  }

  const messengerUrl = text(formData, "messenger_url");

  const rawProductMode = text(formData, "product_mode");
  if (
    rawProductMode &&
    !(PRODUCT_MODE_OPTIONS as readonly string[]).includes(rawProductMode)
  ) {
    return { error: "商品模式不正確，請重新選擇。" };
  }
  const productMode = normalizeProductMode(rawProductMode || "inventory");
  const productWallEnabled = optionalToggle(
    formData,
    "product_wall_enabled",
    true,
  );

  const normalizedPrimary = normalizeHex(rawPrimary, DEFAULT_THEME.primary);
  const normalizedSecondary = normalizeHex(
    rawSecondary,
    DEFAULT_THEME.secondary,
  );
  const normalizedBackground = normalizeHex(
    rawBackground,
    DEFAULT_THEME.background,
  );

  const headerBgEnabled = optionalToggle(
    formData,
    "header_bg_enabled",
    existingShop.header_bg_enabled !== false,
  );
  let headerBgSource: HeaderBackgroundSource =
    parseHeaderBackgroundSource(existingShop.header_bg_source) ?? "builtin";
  if (formData.has("header_bg_source")) {
    const parsedSource = parseHeaderBackgroundSource(
      formData.get("header_bg_source"),
    );
    if (!parsedSource) {
      return { error: "表頭背景來源不正確，請重新選擇。" };
    }
    headerBgSource = parsedSource;
  }
  let headerBgImageUrl = (existingShop.header_bg_image_url ?? "").trim();
  if (formData.has("header_bg_image_url")) {
    const rawHeaderImage = text(formData, "header_bg_image_url");
    if (rawHeaderImage && !isHeaderBackgroundPublicUrl(rawHeaderImage)) {
      return { error: "表頭背景圖片網址不正確，請重新上傳。" };
    }
    headerBgImageUrl = rawHeaderImage;
  }
  // 明確切換成內建背景或關閉時，不保留舊的自訂圖片（內建只存編號）
  if (formData.has("header_bg_source") && headerBgSource !== "custom") {
    headerBgImageUrl = "";
  }
  if (headerBgEnabled && headerBgSource === "custom" && !headerBgImageUrl) {
    return { error: "請先上傳表頭背景圖片，或改選其他背景來源。" };
  }
  const nextThemeColors = {
    primary: normalizedPrimary,
    secondary: normalizedSecondary,
    background: normalizedBackground,
    categoryColors,
  };
  const headerBgBuiltin = resolveHeaderBannerId(nextThemeColors);

  // Logo「自己上傳」與「內建設計」二選一；舊版表單未帶新欄位時保留既有設定。
  // 舊的 logo_url / hero_image_url / line_oa_url 參數一律忽略、不報錯。
  const existingLogoState = normalizeLogoState({
    source: existingShop.logo_source,
    customUrl: existingShop.logo_url,
    builtinCode: existingShop.logo_builtin,
  });
  let logoSource: ShopLogoSource = existingLogoState.source;
  let logoUrl = existingLogoState.customUrl;
  let logoBuiltin = existingLogoState.builtinCode;

  if (formData.has("logo_source")) {
    const parsedLogoSource = parseLogoSource(formData.get("logo_source"));
    if (!parsedLogoSource) {
      return { error: "Logo 來源不正確，請重新選擇。" };
    }
    logoSource = parsedLogoSource;
    logoUrl = "";
    logoBuiltin = "";
    if (logoSource === "custom") {
      const rawLogoUrl = text(formData, "logo_custom_url");
      const existingLogoUrl = (existingShop.logo_url ?? "").trim();
      if (!rawLogoUrl) {
        return { error: "請先上傳 Logo 圖片，或改用內建 Logo。" };
      }
      if (
        !isShopLogoPublicUrl(rawLogoUrl) &&
        rawLogoUrl !== existingLogoUrl
      ) {
        return { error: "Logo 圖片網址不正確，請重新上傳。" };
      }
      logoUrl = rawLogoUrl;
    } else if (logoSource === "builtin") {
      const parsedBuiltin = parseBuiltinLogoCode(
        text(formData, "logo_builtin"),
      );
      if (!parsedBuiltin) {
        return { error: "內建 Logo 編號不正確，請重新選擇。" };
      }
      logoBuiltin = buildBuiltinLogoCode(
        parsedBuiltin.palette,
        parsedBuiltin.pattern,
      );
    }
  } else if (logoSource === "builtin" && logoBuiltin) {
    // 舊版表單沒送 Logo 欄位但換了主題配色：內建 Logo 自動換成新配色同圖案
    const previousPalette = resolveLogoPalette({
      primary: normalizeHex(existingShop.theme_color, DEFAULT_THEME.primary),
      secondary: normalizeHex(
        existingShop.accent_color,
        DEFAULT_THEME.secondary,
      ),
      background: normalizeHex(
        existingShop.background_color,
        DEFAULT_THEME.background,
      ),
      categoryColors: normalizeCategoryColors(existingShop.category_colors),
    });
    const nextPalette = resolveLogoPalette(nextThemeColors);
    const parsedBuiltin = parseBuiltinLogoCode(logoBuiltin);
    if (previousPalette !== nextPalette && parsedBuiltin) {
      logoBuiltin = buildBuiltinLogoCode(
        nextPalette,
        parsedBuiltin.pattern,
      );
    }
  }

  const urlError = validateUrl(messengerUrl, "Messenger 連結");
  if (urlError) return { error: urlError };

  const lineOaIdProvided = formData.has("line_oa_id");
  const rawLineOaId = lineOaIdProvided ? text(formData, "line_oa_id") : "";
  if (lineOaIdProvided && !isValidLineOaIdInput(rawLineOaId)) {
    return {
      error: "LINE 官方帳號 ID 需以 @ 開頭，例如 @nuna_beauty。",
    };
  }
  const rawLineToken = formData.has("line_messaging_token")
    ? text(formData, "line_messaging_token")
    : "";
  let lineTokenEncrypted: string | null = null;
  if (rawLineToken) {
    try {
      lineTokenEncrypted = encryptSecret(rawLineToken);
    } catch {
      return {
        error: "系統尚未設定伺服器加密金鑰，無法儲存 LINE Token，請聯絡系統管理員。",
      };
    }
  }

  const { error: updateError } = await supabase
    .from("shops")
    .update({
      ...(lineOaIdProvided ? { line_oa_id: rawLineOaId || null } : {}),
      ...(lineTokenEncrypted
        ? { line_messaging_token_enc: lineTokenEncrypted }
        : {}),
      name,
      name_en: text(formData, "name_en") || null,
      phone: text(formData, "phone") || null,
      address: text(formData, "address") || null,
      open_time: openTime ? `${openTime}:00` : null,
      close_time: closeTime ? `${closeTime}:00` : null,
      closed_weekdays: closedWeekdays,
      theme_color: normalizedPrimary,
      accent_color: normalizedSecondary,
      background_color: normalizedBackground,
      category_colors: categoryColors,
      topup_plans: topupPlans,
      notification_confirm: formData.get("notification_confirm") === "on",
      notification_reminder: formData.get("notification_reminder") === "on",
      notification_aftercare: formData.get("notification_aftercare") === "on",
      notification_entitlement_expiry:
        formData.get("notification_entitlement_expiry") === "on",
      contact_email: contactEmail || null,
      return_visit_days: returnVisitDays,
      peak_mode: formData.get("peak_mode") === "on",
      peak_start_date: peakStartDate || null,
      peak_end_date: peakEndDate || null,
      peak_deposit_amount: peakDepositAmount,
      peak_deposit_due_hours: peakDepositDueHours,
      bank_name: text(formData, "bank_name") || null,
      bank_code: text(formData, "bank_code") || null,
      bank_account: text(formData, "bank_account") || null,
      bank_account_name: text(formData, "bank_account_name") || null,
      peak_deposit_waive_members:
        formData.get("peak_deposit_waive_members") === "on",
      peak_allow_stored_value: allowToggle(
        formData,
        "peak_allow_stored_value",
      ),
      peak_allow_deposit_hold: allowToggle(
        formData,
        "peak_allow_deposit_hold",
      ),
      peak_allow_course_voucher: allowToggle(
        formData,
        "peak_allow_course_voucher",
      ),
      waitlist_claim_hours: waitlistClaimHours,
      waitlist_line_auto_approve: optionalToggle(
        formData,
        "waitlist_line_auto_approve",
        false,
      ),
      header_bg_enabled: headerBgEnabled,
      header_bg_source: headerBgSource,
      header_bg_builtin: headerBgBuiltin,
      header_bg_image_url: headerBgImageUrl || null,
      logo_source: logoSource,
      logo_builtin: logoBuiltin || null,
      logo_url: logoUrl || null,
      messenger_url: messengerUrl || null,
      product_mode: productMode,
      product_wall_enabled: productWallEnabled,
      updated_at: new Date().toISOString(),
    })
    .eq("id", shop.id);

  if (updateError) {
    const message = updateError.message ?? "";
    const missingColumn =
      updateError.code === "42703" ||
      updateError.code === "PGRST204" ||
      /column .* does not exist|could not find the .* column/i.test(message);
    if (missingColumn) {
      return { error: MIGRATION_HINT };
    }
    return { error: "儲存店家設定失敗，請稍後再試。" };
  }

  const previousHeaderImage = (existingShop.header_bg_image_url ?? "").trim();
  if (previousHeaderImage && previousHeaderImage !== headerBgImageUrl) {
    await deleteHeaderBackgroundByUrl(supabase, previousHeaderImage).catch(
      () => {},
    );
  }

  const previousLogoUrl = (existingShop.logo_url ?? "").trim();
  if (previousLogoUrl && previousLogoUrl !== logoUrl) {
    await deleteShopLogoByUrl(supabase, previousLogoUrl).catch(() => {});
  }

  updateTag("shop-settings");
  revalidatePath("/admin/settings");
  revalidatePath("/admin");
  revalidatePath("/");
  revalidatePath("/", "layout");

  const query = new URLSearchParams({
    type: "success",
    notice: "已儲存店家設定。",
    t: String(Date.now()),
  });
  redirect(`/admin/settings?${query.toString()}`);
}
