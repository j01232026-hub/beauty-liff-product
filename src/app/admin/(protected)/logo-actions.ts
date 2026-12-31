"use server";

import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { uploadShopLogoFile } from "@/lib/shop-logo-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type ShopLogoUploadActionResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

async function getShopId(): Promise<string | null> {
  const settings = await getAdminShopSettings();
  return settings?.id ?? null;
}

export async function uploadShopLogoAction(
  formData: FormData,
): Promise<ShopLogoUploadActionResult> {
  if (!(await isAdminAuthenticated())) {
    return { ok: false, error: "登入已逾時，請重新登入後再上傳。" };
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數，無法上傳 Logo。" };
  }

  const fileValue = formData.get("file");
  if (!fileValue || typeof fileValue === "string") {
    return { ok: false, error: "沒有收到 Logo 圖片檔案，請重新選擇。" };
  }

  const shopId = await getShopId();
  if (!shopId) {
    return { ok: false, error: "找不到目前店家資料，無法上傳 Logo。" };
  }

  return uploadShopLogoFile(supabase, shopId, fileValue as File);
}
