"use server";

import { revalidatePath } from "next/cache";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { RICH_MENU_MAX_BYTES } from "@/lib/line-rich-menu";
import { validateRichMenuImage } from "@/lib/line-rich-menu-server";
import {
  applyBuiltinRichMenuToShop,
  applyCustomRichMenuToShop,
  deleteShopCustomRichMenu,
} from "@/lib/shop-rich-menu";

export type AdminRichMenuActionResult =
  | {
      ok: true;
      source: "builtin" | "custom";
      imageUrl: string;
      message: string;
    }
  | { ok: false; error: string };

export async function uploadAdminRichMenuAction(
  formData: FormData,
): Promise<AdminRichMenuActionResult> {
  if (!(await isAdminAuthenticated())) {
    return { ok: false, error: "登入已逾時，請重新登入後再上傳。" };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數，無法上傳圖文選單。" };
  }
  const shop = await getAdminShopSettings();
  if (!shop) {
    return { ok: false, error: "找不到目前店家資料，無法上傳圖文選單。" };
  }
  const fileValue = formData.get("image");
  if (!fileValue || typeof fileValue === "string") {
    return { ok: false, error: "請先選擇要上傳的圖文選單圖片。" };
  }
  const file = fileValue as File;
  if (file.size > RICH_MENU_MAX_BYTES) {
    return {
      ok: false,
      error: "圖片檔案超過 1MB 上限，請壓縮後再上傳。",
    };
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const imageCheck = validateRichMenuImage(buffer);
  if (!imageCheck.ok) {
    return { ok: false, error: imageCheck.error };
  }

  const result = await applyCustomRichMenuToShop({
    supabase,
    shopId: shop.id,
    image: buffer,
    mime: imageCheck.mime,
    reason: "admin_manual_upload",
    colors: {
      primary: shop.themeColor,
      secondary: shop.accentColor,
      background: shop.backgroundColor,
      categoryColors: shop.categoryColors,
    },
  });
  if (!result.ok) {
    return { ok: false, error: result.error };
  }
  revalidatePath("/admin/settings");
  return {
    ok: true,
    source: "custom",
    imageUrl: result.imageUrl,
    message: "已用自訂圖片更新 LINE 圖文選單（七區固定座標）。",
  };
}

export async function restoreBuiltinRichMenuAction(): Promise<AdminRichMenuActionResult> {
  if (!(await isAdminAuthenticated())) {
    return { ok: false, error: "登入已逾時，請重新登入後再試。" };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數，無法更新圖文選單。" };
  }
  const shop = await getAdminShopSettings();
  if (!shop) {
    return { ok: false, error: "找不到目前店家資料，無法更新圖文選單。" };
  }

  const result = await applyBuiltinRichMenuToShop(supabase, shop.id, {
    reason: "admin_restore",
    colors: {
      primary: shop.themeColor,
      secondary: shop.accentColor,
      background: shop.backgroundColor,
      categoryColors: shop.categoryColors,
    },
    respectCustom: false,
  });
  if (!result.ok) {
    return { ok: false, error: result.error };
  }
  await deleteShopCustomRichMenu(supabase, shop.id);
  revalidatePath("/admin/settings");
  return {
    ok: true,
    source: "builtin",
    imageUrl: result.imageUrl,
    message: `已套用內建圖文選單「${result.paletteLabel}」（七區固定座標）。`,
  };
}
