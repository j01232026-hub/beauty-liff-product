import type { SupabaseClient } from "@supabase/supabase-js";

export const SERVICE_IMAGE_BUCKET = "service-images";
export const SERVICE_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const SERVICE_IMAGE_ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type ServiceImageUploadResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

export type ImageUrlFieldResult =
  | { omitted: true }
  | { value: string | null }
  | { error: string };

function detectImageExtension(bytes: Uint8Array): "jpg" | "png" | "webp" | null {
  if (bytes.length < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (pngSignature.every((value, index) => bytes[index] === value)) {
    return "png";
  }
  // WebP: RIFF....WEBP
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

function contentTypeForExtension(extension: "jpg" | "png" | "webp"): string {
  if (extension === "png") return "image/png";
  if (extension === "webp") return "image/webp";
  return "image/jpeg";
}

export function isServiceImagePublicUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2000) return false;
  if (!/^https?:\/\//i.test(trimmed)) return false;
  return trimmed.includes(
    `/storage/v1/object/public/${SERVICE_IMAGE_BUCKET}/`,
  );
}

// 表單的 imageUrl 欄位：沒帶（舊版頁面）代表維持原圖；空字串代表移除；其餘必須是本站 bucket 公開網址
export function parseServiceImageField(formData: FormData): ImageUrlFieldResult {
  const raw = formData.get("imageUrl");
  if (raw === null) return { omitted: true };
  const value = String(raw).trim();
  if (!value) return { value: null };
  if (!isServiceImagePublicUrl(value)) {
    return { error: "主圖網址不正確，請重新上傳。" };
  }
  return { value };
}

export async function uploadServiceImageFile(
  supabase: SupabaseClient,
  shopId: string,
  file: File,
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

  const path = `${shopId}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await supabase.storage
    .from(SERVICE_IMAGE_BUCKET)
    .upload(path, bytes, {
      contentType: contentTypeForExtension(extension),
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
    await supabase.storage.from(SERVICE_IMAGE_BUCKET).remove([path]).catch(() => {});
    return { ok: false, error: "取得主圖網址失敗，請稍後再試。" };
  }

  return { ok: true, url: data.publicUrl };
}

// 更換／移除／刪除時清除舊圖（失敗不影響主流程，避免留下孤兒檔案）
export async function deleteServiceImageByUrl(
  supabase: SupabaseClient,
  imageUrl: string | null | undefined,
): Promise<void> {
  if (!imageUrl) return;
  const marker = `/storage/v1/object/public/${SERVICE_IMAGE_BUCKET}/`;
  const index = imageUrl.indexOf(marker);
  if (index < 0) return;
  const path = decodeURIComponent(
    imageUrl.slice(index + marker.length).split("?")[0] ?? "",
  );
  if (!path) return;
  try {
    await supabase.storage.from(SERVICE_IMAGE_BUCKET).remove([path]);
  } catch {
    // 清除舊圖失敗不影響儲存結果
  }
}
