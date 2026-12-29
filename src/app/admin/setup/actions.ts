"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { getAdminAccess } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { HEX_COLOR_PATTERN, DEFAULT_THEME } from "@/lib/theme";
import type { ShopSetupState } from "@/lib/platform-types";

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

export async function completeShopSetupAction(
  _prevState: ShopSetupState,
  formData: FormData,
): Promise<ShopSetupState> {
  const access = await getAdminAccess();
  if (!access) {
    redirect("/admin/login");
  }
  if (access.mode !== "owner" && !access.editable) {
    return { error: "目前為平台唯讀檢視，無法修改店家資料。" };
  }
  const shopId = access.shopId;
  if (!shopId) {
    return { error: "找不到要設定的店家，請由開通連結重新登入。" };
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { error: "系統尚未設定資料庫，請聯絡平台管理員。" };
  }

  const name = text(formData, "name");
  if (!name) return { error: "請輸入店家名稱。" };

  const nameEn = text(formData, "name_en");
  const phone = text(formData, "phone");
  const address = text(formData, "address");
  const openTime = text(formData, "open_time") || "10:00";
  const closeTime = text(formData, "close_time") || "20:00";
  if (!TIME_PATTERN.test(openTime) || !TIME_PATTERN.test(closeTime)) {
    return { error: "營業時間格式需為 HH:MM。" };
  }
  if (openTime >= closeTime) {
    return { error: "結束營業時間需晚於開始營業時間。" };
  }

  const contactEmail = text(formData, "contact_email");
  if (contactEmail && !EMAIL_PATTERN.test(contactEmail)) {
    return { error: "聯絡 Email 格式不正確。" };
  }

  const themeColor = text(formData, "theme_color") || DEFAULT_THEME.primary;
  const accentColor = text(formData, "accent_color") || DEFAULT_THEME.secondary;
  const backgroundColor =
    text(formData, "background_color") || DEFAULT_THEME.background;
  if (
    !HEX_COLOR_PATTERN.test(themeColor) ||
    !HEX_COLOR_PATTERN.test(accentColor) ||
    !HEX_COLOR_PATTERN.test(backgroundColor)
  ) {
    return { error: "顏色格式需為 #RRGGBB。" };
  }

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

  const nowIso = new Date().toISOString();
  const { error: updateError } = await supabase
    .from("shops")
    .update({
      name,
      name_en: nameEn,
      phone,
      address,
      open_time: openTime,
      close_time: closeTime,
      closed_weekdays: closedWeekdays,
      contact_email: contactEmail || null,
      theme_color: themeColor.toLowerCase(),
      accent_color: accentColor.toLowerCase(),
      background_color: backgroundColor.toLowerCase(),
      setup_completed: true,
      onboarding_status: "active",
      is_active: true,
      onboarded_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", shopId);

  if (updateError) {
    return { error: "儲存店家資料失敗，請稍後再試。" };
  }

  updateTag("shop-settings");
  updateTag(`shop-settings:${shopId}`);
  revalidatePath("/admin/setup");
  revalidatePath("/admin");
  redirect("/admin");
}
