import type { SupabaseClient } from "@supabase/supabase-js";
import type { ShopLogoUploadResult } from "./shop-logo";
import { uploadServiceImageFile } from "./service-images-server";

// 沿用服務主圖上傳：同一 Storage bucket、2MB 上限、JPEG/PNG/WebP 驗證，
// 自動轉 WebP 並縮到顯示所需最大 600px。
export async function uploadShopLogoFile(
  supabase: SupabaseClient,
  shopId: string,
  file: File,
): Promise<ShopLogoUploadResult> {
  const result = await uploadServiceImageFile(supabase, shopId, file, {
    maxDimension: 600,
    quality: 84,
  });
  if (result.ok) return result;
  const message = result.error.includes("上傳主圖失敗")
    ? "上傳 Logo 失敗，請確認已執行服務主圖 migration 與 Storage bucket 設定。"
    : result.error;
  return { ok: false, error: message };
}
