"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  HEADER_BACKGROUND_MAX_BYTES,
  HEADER_BACKGROUND_MIN,
  validateHeaderBackgroundDimensions,
} from "@/lib/header-background";
import { uploadHeaderBackgroundAction } from "./header-background-actions";
import styles from "./header-background-field.module.css";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const OUTPUT_MAX_WIDTH = 1500;
const OUTPUT_MIN_WIDTH = 1200;
const ASPECT = 4;

type LoadedImage = {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
};

type CropState = {
  image: LoadedImage;
  previewUrl: string;
  offsetX: number;
  offsetY: number;
};

type CropMetrics = {
  viewHeight: number;
  scale: number;
  displayedWidth: number;
  displayedHeight: number;
  maxOffsetX: number;
  maxOffsetY: number;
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

function getCropMetrics(
  imageWidth: number,
  imageHeight: number,
  viewWidth: number,
): CropMetrics {
  const viewHeight = viewWidth / ASPECT;
  const scale = Math.max(viewWidth / imageWidth, viewHeight / imageHeight);
  const displayedWidth = imageWidth * scale;
  const displayedHeight = imageHeight * scale;
  return {
    viewHeight,
    scale,
    displayedWidth,
    displayedHeight,
    maxOffsetX: Math.max(0, (displayedWidth - viewWidth) / 2),
    maxOffsetY: Math.max(0, (displayedHeight - viewHeight) / 2),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundToFourWidth(value: number): number {
  const clamped = clamp(
    Math.round(value / 4) * 4,
    OUTPUT_MIN_WIDTH,
    OUTPUT_MAX_WIDTH,
  );
  return clamped - (clamped % 4);
}

// 將選定範圍重新畫到 canvas 並編碼為 WebP：
// 固定輸出 4:1、最寬 1500px，重新編碼可去除 EXIF／GPS，並壓到 2MB 以內。
async function encodeCrop(
  source: CanvasImageSource,
  cropX: number,
  cropY: number,
  cropWidth: number,
  cropHeight: number,
): Promise<Blob> {
  const initialWidth = roundToFourWidth(Math.min(OUTPUT_MAX_WIDTH, cropWidth));
  let outputWidth = initialWidth;
  let quality = 0.82;
  let blob: Blob | null = null;

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const outputHeight = outputWidth / ASPECT;
    const canvas = document.createElement("canvas");
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("瀏覽器不支援圖片壓縮");

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, outputWidth, outputHeight);
    context.drawImage(
      source,
      cropX,
      cropY,
      cropWidth,
      cropHeight,
      0,
      0,
      outputWidth,
      outputHeight,
    );

    blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/webp", quality);
    });
    if (!blob) throw new Error("圖片壓縮失敗，請重新選擇。");
    if (blob.size <= HEADER_BACKGROUND_MAX_BYTES) break;

    if (quality > 0.55) {
      quality = Math.max(0.55, quality - 0.1);
    } else if (outputWidth > OUTPUT_MIN_WIDTH) {
      outputWidth = roundToFourWidth(outputWidth * 0.85);
      quality = 0.78;
    } else {
      break;
    }
  }

  if (!blob || blob.size > HEADER_BACKGROUND_MAX_BYTES) {
    throw new Error("圖片壓縮後仍超過 2MB，請改用較小的圖片。");
  }
  return blob;
}

async function encodeWholeImage(loaded: LoadedImage): Promise<Blob> {
  const cropHeight = loaded.height;
  const cropWidth = loaded.width;
  return encodeCrop(loaded.source, 0, 0, cropWidth, cropHeight);
}

async function encodeCropState(
  crop: CropState,
  viewWidth: number,
): Promise<Blob> {
  const metrics = getCropMetrics(crop.image.width, crop.image.height, viewWidth);
  const cropWidth = viewWidth / metrics.scale;
  const cropHeight = metrics.viewHeight / metrics.scale;
  const cropX = clamp(
    (crop.image.width - cropWidth) / 2 - crop.offsetX / metrics.scale,
    0,
    Math.max(0, crop.image.width - cropWidth),
  );
  const cropY = clamp(
    (crop.image.height - cropHeight) / 2 - crop.offsetY / metrics.scale,
    0,
    Math.max(0, crop.image.height - cropHeight),
  );
  return encodeCrop(
    crop.image.source,
    cropX,
    cropY,
    cropWidth,
    cropHeight,
  );
}

export default function HeaderBackgroundField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [crop, setCrop] = useState<CropState | null>(null);
  const [cropViewWidth, setCropViewWidth] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const cropRef = useRef<CropState | null>(null);
  const cropViewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null>(null);
  const cropOpen = Boolean(crop);

  useEffect(() => {
    return () => {
      if (previewObjectUrlRef.current) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
        previewObjectUrlRef.current = null;
      }
      const currentCrop = cropRef.current;
      if (currentCrop) {
        currentCrop.image.cleanup();
        URL.revokeObjectURL(currentCrop.previewUrl);
        cropRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!cropOpen) return;
    const measure = () => {
      const el = cropViewportRef.current;
      if (el) setCropViewWidth(el.clientWidth);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [cropOpen]);

  const clearLocalPreview = () => {
    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }
    setLocalPreview(null);
  };

  const updateCropState = (next: CropState | null) => {
    cropRef.current = next;
    setCrop(next);
  };

  const discardCrop = (current: CropState) => {
    current.image.cleanup();
    URL.revokeObjectURL(current.previewUrl);
    updateCropState(null);
    dragRef.current = null;
    setCropViewWidth(0);
  };

  const closeCropModal = () => {
    const current = cropRef.current;
    if (current) discardCrop(current);
    setError(null);
  };

  useEffect(() => {
    if (!cropOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || uploading) return;
      const current = cropRef.current;
      if (!current) return;
      current.image.cleanup();
      URL.revokeObjectURL(current.previewUrl);
      cropRef.current = null;
      setCrop(null);
      dragRef.current = null;
      setCropViewWidth(0);
      setError(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cropOpen, uploading]);

  const uploadBlob = async (blob: Blob) => {
    clearLocalPreview();
    const previewUrl = URL.createObjectURL(blob);
    previewObjectUrlRef.current = previewUrl;
    setLocalPreview(previewUrl);
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append(
        "file",
        new File([blob], "header-background.webp", { type: "image/webp" }),
      );
      const result = await uploadHeaderBackgroundAction(formData);
      if (!result.ok) throw new Error(result.error);
      onChange(result.url);
      clearLocalPreview();
    } catch (uploadError) {
      clearLocalPreview();
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "表頭背景上傳失敗，請稍後再試。",
      );
    } finally {
      setUploading(false);
    }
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

    let loaded: LoadedImage | null = null;
    try {
      loaded = await loadImage(file);
      if (!loaded.width || !loaded.height) {
        throw new Error("圖片尺寸不正確，請重新選擇。");
      }
      const baseDimensionError = validateHeaderBackgroundDimensions(
        loaded.width,
        loaded.height,
      );
      const ratio = loaded.width / loaded.height;
      const isFourByOne = Math.abs(ratio - ASPECT) <= 0.01;

      if (isFourByOne) {
        if (
          loaded.width < HEADER_BACKGROUND_MIN.width ||
          loaded.height < HEADER_BACKGROUND_MIN.height
        ) {
          throw new Error(
            `表頭背景尺寸至少需 ${HEADER_BACKGROUND_MIN.width}×${HEADER_BACKGROUND_MIN.height}，請重新選擇。`,
          );
        }
        const blob = await encodeWholeImage(loaded);
        loaded.cleanup();
        loaded = null;
        await uploadBlob(blob);
        return;
      }

      // 非 4:1 的照片：先確認裁得出至少 1200×300 的 4:1 範圍，再開啟拖曳裁切框
      const maxCropWidth = Math.min(loaded.width, loaded.height * ASPECT);
      if (
        maxCropWidth < HEADER_BACKGROUND_MIN.width ||
        maxCropWidth / ASPECT < HEADER_BACKGROUND_MIN.height
      ) {
        throw new Error(
          baseDimensionError ??
            `表頭背景尺寸至少需 ${HEADER_BACKGROUND_MIN.width}×${HEADER_BACKGROUND_MIN.height}，請重新選擇。`,
        );
      }
      const previewUrl = URL.createObjectURL(file);
      updateCropState({
        image: loaded,
        previewUrl,
        offsetX: 0,
        offsetY: 0,
      });
      loaded = null;
    } catch (loadError) {
      if (loaded) loaded.cleanup();
      setError(
        loadError instanceof Error
          ? loadError.message
          : "無法讀取圖片內容，請重新選擇。",
      );
    }
  };

  const handleConfirmCrop = async () => {
    const current = cropRef.current;
    if (!current || cropViewWidth <= 0 || uploading) return;
    setError(null);
    try {
      const blob = await encodeCropState(current, cropViewWidth);
      discardCrop(current);
      await uploadBlob(blob);
    } catch (cropError) {
      if (cropRef.current) discardCrop(cropRef.current);
      setError(
        cropError instanceof Error
          ? cropError.message
          : "圖片裁切失敗，請重新選擇。",
      );
    }
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = cropRef.current;
    if (!current || cropViewWidth <= 0 || uploading) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.style.cursor = "grabbing";
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseX: current.offsetX,
      baseY: current.offsetY,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const current = cropRef.current;
    if (!drag || !current || drag.pointerId !== event.pointerId) return;
    const metrics = getCropMetrics(
      current.image.width,
      current.image.height,
      cropViewWidth,
    );
    const next: CropState = {
      ...current,
      offsetX: clamp(
        drag.baseX + (event.clientX - drag.startX),
        -metrics.maxOffsetX,
        metrics.maxOffsetX,
      ),
      offsetY: clamp(
        drag.baseY + (event.clientY - drag.startY),
        -metrics.maxOffsetY,
        metrics.maxOffsetY,
      ),
    };
    updateCropState(next);
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
    event.currentTarget.style.cursor = "grab";
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleRemove = () => {
    if (uploading) return;
    clearLocalPreview();
    setError(null);
    onChange("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const openPicker = () => {
    if (!uploading) inputRef.current?.click();
  };

  const previewSrc = localPreview ?? value;
  const metrics = crop
    ? getCropMetrics(crop.image.width, crop.image.height, cropViewWidth)
    : null;

  return (
    <div className={styles.field}>
      <input type="hidden" name="header_bg_image_url" value={value} />
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className={styles.fileInput}
        onChange={handleFileChange}
        disabled={uploading}
        aria-label="上傳表頭背景"
      />

      <div className={styles.labelRow}>
        <span className={styles.label}>自己上傳背景圖</span>
        <span className={styles.hint}>
          建議 1500×375（4:1 橫圖）、至少 1200×300、檔案 2MB 以內；非 4:1
          照片會先開啟裁切框
        </span>
      </div>

      {previewSrc ? (
        <div className={styles.previewBlock}>
          <div className={styles.previewWrap}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewSrc}
              alt="表頭背景預覽"
              className={styles.previewImage}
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
              {uploading ? "上傳中…" : "更換照片"}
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
          <span className={styles.dropzoneTitle}>尚未上傳表頭背景</span>
          <span className={styles.dropzoneHint}>
            上傳後會先預覽，儲存設定後套用到客人首頁表頭
          </span>
          <button
            type="button"
            className={styles.changeButton}
            onClick={openPicker}
            disabled={uploading}
          >
            {uploading ? "上傳中…" : "選擇照片"}
          </button>
        </div>
      )}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {crop && (
        <div className={styles.modalOverlay} role="presentation">
          <div
            className={styles.modalCard}
            role="dialog"
            aria-modal="true"
            aria-label="裁切表頭背景"
          >
            <div className={styles.modalHeader}>
              <h3 className={styles.modalTitle}>調整表頭背景位置</h3>
              <p className={styles.modalHint}>
                拖動圖片選擇 4:1 裁切範圍，完成後會壓縮為寬 1500px 的
                WebP 並上傳。
              </p>
            </div>

            <div
              ref={cropViewportRef}
              className={styles.cropViewport}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
            >
              {metrics && cropViewWidth > 0 && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={crop.previewUrl}
                  alt=""
                  draggable={false}
                  className={styles.cropImage}
                  style={{
                    width: metrics.displayedWidth,
                    height: metrics.displayedHeight,
                    left: `calc(50% + ${crop.offsetX}px)`,
                    top: `calc(50% + ${crop.offsetY}px)`,
                  }}
                />
              )}
              <span className={styles.cropHint}>按住拖曳調整位置</span>
            </div>

            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.removeButton}
                onClick={closeCropModal}
                disabled={uploading}
              >
                取消
              </button>
              <button
                type="button"
                className={styles.changeButton}
                onClick={handleConfirmCrop}
                disabled={uploading || cropViewWidth <= 0}
              >
                使用這張照片
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
