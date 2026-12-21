"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  uploadServiceImageFile,
  type ServiceImageUploadResult,
} from "@/lib/service-images";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

async function getShopId(supabase: SupabaseClient): Promise<string | null> {
  const { data, error } = await supabase
    .from("shops")
    .select("id")
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return data.id as string;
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

  const shopId = await getShopId(supabase);
  if (!shopId) {
    return { ok: false, error: "找不到目前店家資料，無法上傳主圖。" };
  }

  return uploadServiceImageFile(supabase, shopId, fileValue as File);
}
