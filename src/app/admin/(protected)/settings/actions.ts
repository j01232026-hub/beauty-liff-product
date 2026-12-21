"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  DEFAULT_THEME,
  HEX_COLOR_PATTERN,
  normalizeCategoryColors,
  normalizeHex,
} from "@/lib/theme";
import type { SettingsFormState } from "./form-state";

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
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

  const { data: shop, error: shopError } = await supabase
    .from("shops")
    .select("id")
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (shopError || !shop) {
    return { error: "找不到目前店家資料，請確認資料庫已有店家。" };
  }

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

  const logoUrl = text(formData, "logo_url");
  const heroImageUrl = text(formData, "hero_image_url");
  const lineOaUrl = text(formData, "line_oa_url");
  const messengerUrl = text(formData, "messenger_url");

  const urlError =
    validateUrl(logoUrl, "Logo 網址") ||
    validateUrl(heroImageUrl, "首頁主視覺網址") ||
    validateUrl(lineOaUrl, "LINE 官方帳號連結") ||
    validateUrl(messengerUrl, "Messenger 連結");
  if (urlError) return { error: urlError };

  const { error: updateError } = await supabase
    .from("shops")
    .update({
      name,
      name_en: text(formData, "name_en") || null,
      phone: text(formData, "phone") || null,
      address: text(formData, "address") || null,
      open_time: openTime ? `${openTime}:00` : null,
      close_time: closeTime ? `${closeTime}:00` : null,
      closed_weekdays: closedWeekdays,
      theme_color: normalizeHex(rawPrimary, DEFAULT_THEME.primary),
      accent_color: normalizeHex(rawSecondary, DEFAULT_THEME.secondary),
      background_color: normalizeHex(
        rawBackground,
        DEFAULT_THEME.background,
      ),
      category_colors: categoryColors,
      topup_plans: topupPlans,
      notification_confirm: formData.get("notification_confirm") === "on",
      notification_reminder: formData.get("notification_reminder") === "on",
      notification_aftercare: formData.get("notification_aftercare") === "on",
      notification_entitlement_expiry:
        formData.get("notification_entitlement_expiry") === "on",
      contact_email: contactEmail || null,
      return_visit_days: returnVisitDays,
      logo_url: logoUrl || null,
      hero_image_url: heroImageUrl || null,
      line_oa_url: lineOaUrl || null,
      messenger_url: messengerUrl || null,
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
      return {
        error:
          "資料庫尚未套用最新 migration（缺少店家設定欄位），請先執行 supabase/migrations/20261220_0003_shop_theme.sql、supabase/migrations/20261221_0009_topup_plans.sql、supabase/migrations/20261221_0011_notifications.sql 與 supabase/migrations/20261221_0012_return_list.sql。",
      };
    }
    return { error: "儲存店家設定失敗，請稍後再試。" };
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
