import type { SupabaseClient } from "@supabase/supabase-js";
import {
  normalizeHeaderBackgroundSource,
  normalizeHeaderBannerId,
  resolveHeaderBannerId,
} from "./header-background";
import { normalizeLogoState, type ShopLogoSource } from "./shop-logo";
import {
  DEFAULT_THEME,
  normalizeCategoryColors,
  normalizeHex,
} from "./theme";
import { normalizeTopupPlans, type TopupPlan } from "./wallet";
import { normalizeProductMode, type ProductMode } from "./products";

export type ShopSettings = {
  id: string;
  isActive: boolean;
  name: string;
  nameEn: string;
  phone: string;
  address: string;
  openTime: string;
  closeTime: string;
  closedWeekdays: number[];
  themeColor: string;
  accentColor: string;
  backgroundColor: string;
  categoryColors: string[];
  logoUrl: string;
  logoSource: ShopLogoSource;
  logoBuiltin: string;
  heroImageUrl: string;
  lineOaUrl: string;
  lineOaId: string;
  messengerUrl: string;
  topupPlans: TopupPlan[];
  notificationConfirm: boolean;
  notificationReminder: boolean;
  notificationAftercare: boolean;
  notificationEntitlementExpiry: boolean;
  contactEmail: string;
  returnVisitDays: number;
  peakMode: boolean;
  peakStartDate: string;
  peakEndDate: string;
  peakDepositAmount: number;
  peakDepositDueHours: number;
  bankName: string;
  bankCode: string;
  bankAccount: string;
  bankAccountName: string;
  peakDepositWaiveMembers: boolean;
  peakAllowStoredValue: boolean;
  peakAllowDepositHold: boolean;
  peakAllowCourseVoucher: boolean;
  waitlistClaimHours: number;
  waitlistLineAutoApprove: boolean;
  headerBgEnabled: boolean;
  headerBgSource: "builtin" | "custom" | "off";
  headerBgBuiltin: string;
  headerBgImageUrl: string;
  portfolioCustomTags: string[];
  productMode: ProductMode;
  productWallEnabled: boolean;
  commissionDefaultRate: number;
  commissionEnabled: boolean;
  setupCompleted: boolean;
};

type Row = Record<string, unknown>;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// 新欄位 line_oa_id 為主；舊資料若 line_oa_url 是單一 @ID 也相容解析
function parseLineOaIdFromValue(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^@[^\s/?#]+$/.test(trimmed)) return trimmed;
  const fromUrl = trimmed.match(/line\.me\/R\/[^/]+\/(@[A-Za-z0-9._-]+)/i);
  return fromUrl?.[1] ?? "";
}

function mapRow(row: Row): ShopSettings {
  const themeColor = normalizeHex(text(row.theme_color), DEFAULT_THEME.primary);
  const accentColor = normalizeHex(
    text(row.accent_color),
    DEFAULT_THEME.secondary,
  );
  const backgroundColor = normalizeHex(
    text(row.background_color),
    DEFAULT_THEME.background,
  );
  const categoryColors = normalizeCategoryColors(
    Array.isArray(row.category_colors)
      ? row.category_colors.map((color) => String(color))
      : null,
  );
  const themeColors = {
    primary: themeColor,
    secondary: accentColor,
    background: backgroundColor,
    categoryColors,
  };
  const logoState = normalizeLogoState({
    source: row.logo_source,
    customUrl: row.logo_url,
    builtinCode: row.logo_builtin,
  });
  return {
    id: String(row.id ?? ""),
    isActive: row.is_active !== false,
    name: text(row.name),
    nameEn: text(row.name_en),
    phone: text(row.phone),
    address: text(row.address),
    openTime: text(row.open_time).slice(0, 5),
    closeTime: text(row.close_time).slice(0, 5),
    closedWeekdays: Array.isArray(row.closed_weekdays)
      ? row.closed_weekdays
          .map((day) => Number(day))
          .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
      : [],
    themeColor,
    accentColor,
    backgroundColor,
    categoryColors,
    logoUrl: logoState.customUrl,
    logoSource: logoState.source,
    logoBuiltin: logoState.builtinCode,
    heroImageUrl: text(row.hero_image_url),
    lineOaUrl: text(row.line_oa_url),
    lineOaId: parseLineOaIdFromValue(row.line_oa_id) || parseLineOaIdFromValue(row.line_oa_url),
    messengerUrl: text(row.messenger_url),
    topupPlans: normalizeTopupPlans(row.topup_plans),
    notificationConfirm: row.notification_confirm !== false,
    notificationReminder: row.notification_reminder !== false,
    notificationAftercare: row.notification_aftercare !== false,
    notificationEntitlementExpiry:
      row.notification_entitlement_expiry !== false,
    contactEmail: text(row.contact_email),
    returnVisitDays: (() => {
      const value = Number(row.return_visit_days);
      return Number.isInteger(value) && value >= 1 ? value : 60;
    })(),
    peakMode: row.peak_mode === true,
    peakStartDate: text(row.peak_start_date).slice(0, 10),
    peakEndDate: text(row.peak_end_date).slice(0, 10),
    peakDepositAmount: (() => {
      const value = Number(row.peak_deposit_amount);
      return Number.isInteger(value) && value > 0 ? value : 300;
    })(),
    peakDepositDueHours: (() => {
      const value = Number(row.peak_deposit_due_hours);
      return Number.isInteger(value) && value > 0 ? value : 2;
    })(),
    bankName: text(row.bank_name),
    bankCode: text(row.bank_code),
    bankAccount: text(row.bank_account),
    bankAccountName: text(row.bank_account_name),
    peakDepositWaiveMembers: row.peak_deposit_waive_members !== false,
    peakAllowStoredValue: row.peak_allow_stored_value !== false,
    peakAllowDepositHold: row.peak_allow_deposit_hold !== false,
    peakAllowCourseVoucher: row.peak_allow_course_voucher !== false,
    waitlistClaimHours: (() => {
      const value = Number(row.waitlist_claim_hours);
      return Number.isInteger(value) && value > 0 ? value : 2;
    })(),
    waitlistLineAutoApprove: row.waitlist_line_auto_approve === true,
    headerBgEnabled: row.header_bg_enabled !== false,
    headerBgSource: normalizeHeaderBackgroundSource(row.header_bg_source),
    headerBgBuiltin:
      row.header_bg_builtin === undefined || row.header_bg_builtin === null
        ? resolveHeaderBannerId(themeColors)
        : normalizeHeaderBannerId(row.header_bg_builtin),
    headerBgImageUrl: text(row.header_bg_image_url),
    portfolioCustomTags: Array.isArray(row.portfolio_custom_tags)
      ? Array.from(
          new Set(
            row.portfolio_custom_tags
              .map((tag) => (typeof tag === "string" ? tag.trim() : ""))
              .filter(Boolean),
          ),
        )
      : [],
    productMode: normalizeProductMode(row.product_mode),
    productWallEnabled: row.product_wall_enabled !== false,
    commissionDefaultRate: (() => {
      const value = Number(row.commission_default_rate);
      return Number.isInteger(value) && value >= 0 && value <= 100
        ? value
        : 30;
    })(),
    commissionEnabled: row.commission_enabled !== false,
    setupCompleted: row.setup_completed !== false,
  };
}

async function loadShopSettingsBase(
  supabase: SupabaseClient,
): Promise<ShopSettings | null> {
  const extended = await supabase
    .from("shops")
    .select(
      "id, name, name_en, phone, address, open_time, close_time, closed_weekdays, theme_color, accent_color, background_color, category_colors, logo_url, logo_source, logo_builtin, hero_image_url, line_oa_url, messenger_url, topup_plans, notification_confirm, notification_reminder, notification_aftercare, notification_entitlement_expiry, contact_email, return_visit_days, peak_mode, peak_start_date, peak_end_date, peak_deposit_amount, peak_deposit_due_hours, bank_name, bank_code, bank_account, bank_account_name, peak_deposit_waive_members, peak_allow_stored_value, peak_allow_deposit_hold, peak_allow_course_voucher, waitlist_claim_hours, waitlist_line_auto_approve, header_bg_enabled, header_bg_source, header_bg_builtin, header_bg_image_url, portfolio_custom_tags, product_mode, product_wall_enabled, commission_default_rate, commission_enabled",
    )
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!extended.error) {
    return extended.data ? mapRow(extended.data as Row) : null;
  }

  // 尚未執行 Logo migration 時，退回有表頭背景但沒有 Logo 新欄位的設定，
  // Logo 由舊 logo_url 推得，確保其他設定仍可運作。
  const withoutLogo = await supabase
    .from("shops")
    .select(
      "id, name, name_en, phone, address, open_time, close_time, closed_weekdays, theme_color, accent_color, background_color, category_colors, logo_url, hero_image_url, line_oa_url, messenger_url, topup_plans, notification_confirm, notification_reminder, notification_aftercare, notification_entitlement_expiry, contact_email, return_visit_days, peak_mode, peak_start_date, peak_end_date, peak_deposit_amount, peak_deposit_due_hours, bank_name, bank_code, bank_account, bank_account_name, peak_deposit_waive_members, peak_allow_stored_value, peak_allow_deposit_hold, peak_allow_course_voucher, waitlist_claim_hours, header_bg_enabled, header_bg_source, header_bg_builtin, header_bg_image_url",
    )
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!withoutLogo.error) {
    return withoutLogo.data ? mapRow(withoutLogo.data as Row) : null;
  }

  // 尚未執行表頭背景 migration 時，退回沒有表頭背景欄位的完整設定，
  // 表頭背景採預設值（開啟＋內建背景），確保前台仍可運作。
  const previous = await supabase
    .from("shops")
    .select(
      "id, name, name_en, phone, address, open_time, close_time, closed_weekdays, theme_color, accent_color, background_color, category_colors, logo_url, hero_image_url, line_oa_url, messenger_url, topup_plans, notification_confirm, notification_reminder, notification_aftercare, notification_entitlement_expiry, contact_email, return_visit_days, peak_mode, peak_start_date, peak_end_date, peak_deposit_amount, peak_deposit_due_hours, bank_name, bank_code, bank_account, bank_account_name, peak_deposit_waive_members, peak_allow_stored_value, peak_allow_deposit_hold, peak_allow_course_voucher, waitlist_claim_hours",
    )
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!previous.error) {
    return previous.data ? mapRow(previous.data as Row) : null;
  }

  // 更早期 migration 尚未執行時再退回最小欄位，其餘使用預設主題
  const legacy = await supabase
    .from("shops")
    .select(
      "id, name, phone, address, open_time, close_time, closed_weekdays, theme_color",
    )
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (legacy.error || !legacy.data) return null;
  return mapRow(legacy.data as Row);
}

async function loadLineOaId(
  supabase: SupabaseClient,
  shopId: string,
): Promise<string> {
  const extended = await supabase
    .from("shops")
    .select("line_oa_id, line_oa_url")
    .eq("id", shopId)
    .maybeSingle();
  if (!extended.error && extended.data) {
    const row = extended.data as Record<string, unknown>;
    return (
      parseLineOaIdFromValue(row.line_oa_id) ||
      parseLineOaIdFromValue(row.line_oa_url)
    );
  }
  // migration 尚未套用時只讀舊欄位，不影響其他店家設定
  const legacy = await supabase
    .from("shops")
    .select("line_oa_url")
    .eq("id", shopId)
    .maybeSingle();
  if (legacy.error || !legacy.data) return "";
  return parseLineOaIdFromValue(
    (legacy.data as Record<string, unknown>).line_oa_url,
  );
}

export async function loadShopSettings(
  supabase: SupabaseClient,
): Promise<ShopSettings | null> {
  const base = await loadShopSettingsBase(supabase);
  if (!base) return null;
  const lineOaId = await loadLineOaId(supabase, base.id);
  return { ...base, lineOaId };
}

// 指定店家（平台開通後的新店家或平台檢視的別店）
export async function loadShopSettingsById(
  supabase: SupabaseClient,
  shopId: string,
): Promise<ShopSettings | null> {
  if (!shopId) return null;
  const { data, error } = await supabase
    .from("shops")
    .select("*")
    .eq("id", shopId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Row;
  const base = mapRow(row);
  const lineOaId =
    parseLineOaIdFromValue(row.line_oa_id) ||
    parseLineOaIdFromValue(row.line_oa_url);
  return { ...base, lineOaId };
}
