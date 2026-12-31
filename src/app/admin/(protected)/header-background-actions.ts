"use server";

import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { uploadHeaderBackground } from "@/lib/header-background-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type HeaderBackgroundUploadResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

async function getShopId(): Promise<string | null> {
  const settings = await getAdminShopSettings();
  return settings?.id ?? null;
}

export async function uploadHeaderBackgroundAction(
  formData: FormData,
): Promise<HeaderBackgroundUploadResult> {
  if (!(await isAdminAuthenticated())) {
    return { ok: false, error: "登入已逾時，請重新登入後再上傳。" };
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數，無法上傳表頭背景。" };
  }

  const fileValue = formData.get("file");
  if (!fileValue || typeof fileValue === "string") {
    return { ok: false, error: "沒有收到圖片檔案，請重新選擇。" };
  }

  const shopId = await getShopId();
  if (!shopId) {
    return { ok: false, error: "找不到目前店家資料，無法上傳表頭背景。" };
  }

  return uploadHeaderBackground(supabase, shopId, fileValue as File);
}
