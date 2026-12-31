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
