"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { getAdminAccess } from "@/lib/admin-auth";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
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
    return { error: "目前為平台唯讀檢視，無法修改店鋪開通資料。" };
  }
  // 單店密碼登入的舊 session 沒有 shopId，fallback 目前後台店家（主店家）
  const settings = access.shopId ? null : await getAdminShopSettings();
  const shopId = access.shopId ?? settings?.id ?? null;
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
  if (!phone) return { error: "請輸入店家電話。" };
  const address = text(formData, "address");
  if (!address) return { error: "請輸入店家地址。" };

  const openTime = text(formData, "open_time");
  const closeTime = text(formData, "close_time");
  if (!openTime || !closeTime) {
    return { error: "請填寫開始與結束營業時間。" };
  }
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

  const closedWeekdays = Array.from(
    new Set(
      formData
        .getAll("closed_weekdays")
        .map((value) => Number(String(value)))
        .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
    ),
  ).sort((a, b) => a - b);

  const { data: existing, error: loadError } = await supabase
    .from("shops")
    .select("setup_completed, onboarded_at")
    .eq("id", shopId)
    .maybeSingle();
  if (loadError || !existing) {
    return { error: "找不到店家資料，請確認資料庫連線。" };
  }
  const wasOnboarding = existing.setup_completed === false;

  const nowIso = new Date().toISOString();
  const { error: updateError } = await supabase
    .from("shops")
    .update({
      name,
      name_en: nameEn || null,
      phone,
      address,
      open_time: openTime,
      close_time: closeTime,
      closed_weekdays: closedWeekdays,
      contact_email: contactEmail || null,
      ...(wasOnboarding
        ? {
            setup_completed: true,
            onboarding_status: "active",
            is_active: true,
            onboarded_at: existing.onboarded_at ?? nowIso,
          }
        : {}),
      updated_at: nowIso,
    })
    .eq("id", shopId);

  if (updateError) {
    const message = updateError.message ?? "";
    const missingColumn =
      updateError.code === "42703" ||
      updateError.code === "PGRST204" ||
      /column .* does not exist|could not find the .* column/i.test(message);
    return {
      error: missingColumn
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "儲存開通資料失敗，請稍後再試。",
    };
  }

  updateTag("shop-settings");
  updateTag(`shop-settings:${shopId}`);
  revalidatePath("/admin/setup");
  revalidatePath("/admin");
  revalidatePath("/");

  if (wasOnboarding) {
    return { error: null, ok: true, redirectTo: "/admin" };
  }
  const query = new URLSearchParams({
    type: "success",
    notice: "已儲存店鋪開通資料。",
    t: String(Date.now()),
  });
  // 不在 Server Action 內 redirect，改由前端整頁導向，避免部署切換時 RSC 導向失敗
  return { error: null, ok: true, redirectTo: `/admin/setup?${query.toString()}` };
}
