import type { SupabaseClient } from "@supabase/supabase-js";
import { optimizeImageToWebp } from "./image-optimization";
import {
  SERVICE_IMAGE_ALLOWED_TYPES,
  SERVICE_IMAGE_BUCKET,
  SERVICE_IMAGE_MAX_BYTES,
  type ServiceImageUploadResult,
} from "./service-images";

function detectImageExtension(bytes: Uint8Array): "jpg" | "png" | "webp" | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpg";
  }
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (pngSignature.every((value, index) => bytes[index] === value)) {
    return "png";
  }
  const isRiff =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46;
  const isWebp =
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50;
  if (isRiff && isWebp) return "webp";
  return null;
}

export async function uploadServiceImageFile(
  supabase: SupabaseClient,
  shopId: string,
  file: File,
  options?: { maxDimension?: number; quality?: number },
): Promise<ServiceImageUploadResult> {
  if (
    !SERVICE_IMAGE_ALLOWED_TYPES.includes(
      file.type as (typeof SERVICE_IMAGE_ALLOWED_TYPES)[number],
    )
  ) {
    return { ok: false, error: "只支援 JPG、PNG、WebP 圖片格式。" };
  }
  if (file.size <= 0) {
    return { ok: false, error: "圖片檔案是空的，請重新選擇。" };
  }
  if (file.size > SERVICE_IMAGE_MAX_BYTES) {
    return { ok: false, error: "圖片超過 2MB 上限，請改用較小的圖片。" };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const extension = detectImageExtension(bytes);
  if (!extension) {
    return { ok: false, error: "圖片檔案內容格式不正確，請重新選擇。" };
  }

  let optimized;
  try {
    const maxDimension = options?.maxDimension ?? 1200;
    optimized = await optimizeImageToWebp(bytes, {
      maxWidth: maxDimension,
      maxHeight: maxDimension,
      quality: options?.quality ?? 82,
    });
  } catch {
    return { ok: false, error: "圖片自動壓縮成 WebP 失敗，請重新選擇圖片。" };
  }
  if (optimized.bytes.byteLength > SERVICE_IMAGE_MAX_BYTES) {
    return { ok: false, error: "圖片壓縮後仍超過 2MB 上限，請改用較小的圖片。" };
  }

  const path = `${shopId}/${crypto.randomUUID()}.webp`;
  const { error: uploadError } = await supabase.storage
    .from(SERVICE_IMAGE_BUCKET)
    .upload(path, optimized.bytes, {
      contentType: optimized.mime,
      upsert: false,
      cacheControl: "31536000",
    });
  if (uploadError) {
    return {
      ok: false,
      error: "上傳主圖失敗，請確認已執行服務主圖 migration 與 Storage bucket 設定。",
    };
  }

  const { data } = supabase.storage
    .from(SERVICE_IMAGE_BUCKET)
    .getPublicUrl(path);
  if (!data.publicUrl) {
    await supabase.storage
      .from(SERVICE_IMAGE_BUCKET)
      .remove([path])
      .catch(() => {});
    return { ok: false, error: "取得主圖網址失敗，請稍後再試。" };
  }

  return { ok: true, url: data.publicUrl };
}
