"use server";

import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { uploadServiceImageFile } from "@/lib/service-images-server";
import type { ServiceImageUploadResult } from "@/lib/service-images";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

async function getShopId(): Promise<string | null> {
  const settings = await getAdminShopSettings();
  return settings?.id ?? null;
}

export async function uploadServiceImageAction(
  formData: FormData,
): Promise<ServiceImageUploadResult> {
  if (!(await isAdminAuthenticated())) {
    return { ok: false, error: "登入已逾時，請重新登入後再上傳。" };
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數，無法上傳主圖。" };
  }

  const fileValue = formData.get("file");
  if (!fileValue || typeof fileValue === "string") {
    return { ok: false, error: "沒有收到圖片檔案，請重新選擇。" };
  }

  const shopId = await getShopId();
  if (!shopId) {
    return { ok: false, error: "找不到目前店家資料，無法上傳主圖。" };
  }

  return uploadServiceImageFile(supabase, shopId, fileValue as File);
}
