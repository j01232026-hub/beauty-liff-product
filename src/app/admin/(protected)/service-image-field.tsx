"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { uploadServiceImageAction } from "./service-image-actions";
import styles from "./service-image-field.module.css";

const MAX_UPLOAD_WIDTH = 1200;
const MAX_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];

type LoadedImage = {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
};

async function loadImage(file: File): Promise<LoadedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // 部分瀏覽器不支援 imageOrientation，改用 <img> 載入
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("無法讀取圖片內容"));
      image.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

// 前端壓縮：最寬 1200px、保持比例、重新編碼為 WebP（去除 EXIF／GPS），壓到 2MB 以下
async function compressImage(file: File): Promise<Blob> {
  const loaded = await loadImage(file);
  try {
    if (!loaded.width || !loaded.height) {
      throw new Error("圖片尺寸不正確，請重新選擇。");
    }

    let canvasWidth = Math.max(
      1,
      Math.round(Math.min(MAX_UPLOAD_WIDTH, loaded.width)),
    );
    let canvasHeight = Math.max(
      1,
      Math.round((loaded.height * canvasWidth) / loaded.width),
    );
    let quality = 0.85;
    let blob: Blob | null = null;

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const canvas = document.createElement("canvas");
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("瀏覽器不支援圖片壓縮");

      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvasWidth, canvasHeight);
      context.drawImage(loaded.source, 0, 0, canvasWidth, canvasHeight);

      blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, "image/webp", quality);
      });
      if (!blob) throw new Error("圖片壓縮失敗，請重新選擇。");
      if (blob.size <= MAX_BYTES) break;

      if (quality > 0.5) {
        quality = Math.max(0.5, quality - 0.1);
      } else {
        canvasWidth = Math.max(1, Math.round(canvasWidth * 0.85));
        canvasHeight = Math.max(1, Math.round(canvasHeight * 0.85));
        quality = 0.75;
      }
    }

    if (!blob || blob.size > MAX_BYTES) {
      throw new Error("圖片壓縮後仍超過 2MB，請改用較小的圖片。");
    }
    return blob;
  } finally {
    loaded.cleanup();
  }
}

type ServiceImageFieldProps = {
  name?: string;
  initialUrl?: string | null;
  onChange?: () => void;
  hideLabel?: boolean;
};

export default function ServiceImageField({
  name = "imageUrl",
  initialUrl,
  onChange,
  hideLabel = false,
}: ServiceImageFieldProps) {
  const [url, setUrl] = useState(initialUrl ?? "");
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, []);

  const clearLocalPreview = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setLocalPreview(null);
  };

  const openPicker = () => {
    if (uploading) return;
    inputRef.current?.click();
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setError(null);
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError("只支援 JPG、PNG、WebP 圖片格式，請重新選擇。");
      return;
    }
    if (file.size <= 0) {
      setError("圖片檔案是空的，請重新選擇。");
      return;
    }

    clearLocalPreview();
    const previewUrl = URL.createObjectURL(file);
    objectUrlRef.current = previewUrl;
    setLocalPreview(previewUrl);
    setUploading(true);

    try {
      const compressed = await compressImage(file);
      const formData = new FormData();
      formData.append(
        "file",
        new File([compressed], "service-image.webp", { type: "image/webp" }),
      );
      const result = await uploadServiceImageAction(formData);
      if (!result.ok) {
        throw new Error(result.error);
      }
      setUrl(result.url);
      clearLocalPreview();
      onChange?.();
    } catch (uploadError) {
      clearLocalPreview();
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "主圖上傳失敗，請稍後再試。",
      );
    } finally {
      setUploading(false);
    }
  };

  const handleRemove = () => {
    clearLocalPreview();
    setUrl("");
    setError(null);
    onChange?.();
    if (inputRef.current) inputRef.current.value = "";
  };

  const previewSrc = localPreview ?? (url || "");

  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        {!hideLabel && <span className={styles.label}>主圖</span>}
        <span className={styles.hint}>
          4:3 比例，自動壓縮至最寬 1200px、2MB 以內
        </span>
      </div>
      <input type="hidden" name={name} value={url} />

      {previewSrc ? (
        <div className={styles.previewBlock}>
          <div className={styles.previewWrap}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewSrc}
              alt="主圖預覽"
              className={styles.previewImage}
            />
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className={styles.fileInput}
              onChange={handleFileChange}
              disabled={uploading}
              aria-label="更換主圖"
            />
            {uploading && (
              <span className={styles.uploadingMask} role="status">
                上傳中…
              </span>
            )}
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.changeButton}
              onClick={openPicker}
              disabled={uploading}
            >
              {uploading ? "上傳中…" : "更換主圖"}
            </button>
            <button
              type="button"
              className={styles.removeButton}
              onClick={handleRemove}
              disabled={uploading}
            >
              移除
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.dropzone}>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className={styles.fileInput}
            onChange={handleFileChange}
            disabled={uploading}
            aria-label="選擇主圖圖片"
          />
          <span className={styles.dropzoneTitle}>
            {uploading ? "上傳中…" : "＋ 上傳主圖"}
          </span>
          <span className={styles.dropzoneHint}>
            點選上傳，支援 JPG／PNG／WebP
          </span>
        </div>
      )}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
