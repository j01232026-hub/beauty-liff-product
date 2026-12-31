import type { SupabaseClient } from "@supabase/supabase-js";
import { optimizeImageToWebp } from "./image-optimization";
import {
  detectHeaderBackgroundImage,
  HEADER_BACKGROUND_BUCKET,
  HEADER_BACKGROUND_MAX_BYTES,
  HEADER_BACKGROUND_RECOMMENDED,
  validateHeaderBackgroundDimensions,
} from "./header-background";

export async function uploadHeaderBackground(
  supabase: SupabaseClient,
  shopId: string,
  file: File,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!file || file.size <= 0) {
    return { ok: false, error: "請選擇要上傳的表頭背景圖片。" };
  }
  if (file.size > HEADER_BACKGROUND_MAX_BYTES) {
    return { ok: false, error: "表頭背景檔案不可超過 2MB，請重新選擇。" };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectHeaderBackgroundImage(bytes);
  if (!detected) {
    return { ok: false, error: "表頭背景僅支援 JPG、PNG 或 WebP 圖片。" };
  }
  const dimensionError = validateHeaderBackgroundDimensions(
    detected.width,
    detected.height,
  );
  if (dimensionError) return { ok: false, error: dimensionError };

  let optimized;
  try {
    optimized = await optimizeImageToWebp(bytes, {
      maxWidth: HEADER_BACKGROUND_RECOMMENDED.width,
      maxHeight: HEADER_BACKGROUND_RECOMMENDED.height,
      fit: "cover",
      quality: 82,
    });
  } catch {
    return { ok: false, error: "表頭背景自動壓縮成 WebP 失敗，請重新選擇圖片。" };
  }
  if (optimized.bytes.byteLength > HEADER_BACKGROUND_MAX_BYTES) {
    return { ok: false, error: "表頭背景壓縮後仍超過 2MB，請改用較小的圖片。" };
  }

  const objectPath = `${shopId}/header-${crypto.randomUUID()}.webp`;
  const { error } = await supabase.storage
    .from(HEADER_BACKGROUND_BUCKET)
    .upload(objectPath, optimized.bytes, {
      contentType: optimized.mime,
      upsert: false,
      cacheControl: "31536000",
    });

  if (error) {
    return { ok: false, error: "表頭背景上傳失敗，請稍後再試。" };
  }

  const { data } = supabase.storage
    .from(HEADER_BACKGROUND_BUCKET)
    .getPublicUrl(objectPath);
  return { ok: true, url: data.publicUrl };
}
