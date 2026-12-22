"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  BUILTIN_LOGOS,
  LOGO_PALETTES,
  getBuiltinLogoByCode,
  resolveShopLogoUrl,
  type LogoPaletteId,
  type ShopLogoSource,
} from "@/lib/shop-logo";
import { uploadShopLogoAction } from "./logo-actions";
import styles from "./shop-logo-field.module.css";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_LOGO_DIMENSION = 600;
const MAX_BYTES = 2 * 1024 * 1024;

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

// 沿用服務主圖前端壓縮：保持比例縮到最長邊 600px、重新編碼 JPEG（去除 EXIF／GPS）、2MB 以內
async function compressLogo(file: File): Promise<Blob> {
  const loaded = await loadImage(file);
  try {
    if (!loaded.width || !loaded.height) {
      throw new Error("圖片尺寸不正確，請重新選擇。");
    }
    const scale = Math.min(
      1,
      MAX_LOGO_DIMENSION / Math.max(loaded.width, loaded.height),
    );
    let canvasWidth = Math.max(1, Math.round(loaded.width * scale));
    let canvasHeight = Math.max(1, Math.round(loaded.height * scale));
    let quality = 0.9;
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
        canvas.toBlob(resolve, "image/jpeg", quality);
      });
      if (!blob) throw new Error("圖片壓縮失敗，請重新選擇。");
      if (blob.size <= MAX_BYTES) break;

      if (quality > 0.55) {
        quality = Math.max(0.55, quality - 0.1);
      } else {
        canvasWidth = Math.max(1, Math.round(canvasWidth * 0.85));
        canvasHeight = Math.max(1, Math.round(canvasHeight * 0.85));
        quality = 0.78;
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

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12.5 9.5 17 19 7.5" />
    </svg>
  );
}

function AvatarIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="8.2" r="3.4" />
      <path d="M5.4 20c.8-3.2 3.3-5.2 6.6-5.2s5.8 2 6.6 5.2" />
    </svg>
  );
}

type ViewMode = LogoPaletteId | "all";

type ShopLogoFieldProps = {
  source: ShopLogoSource;
  customUrl: string;
  builtinCode: string;
  activePalette: LogoPaletteId;
  shopName: string;
  shopNameEn: string;
  themePrimary: string;
  themeBackground: string;
  onSelectCustom: (url: string) => void;
  onSelectBuiltin: (code: string) => void;
  onRemove: () => void;
};

export default function ShopLogoField({
  source,
  customUrl,
  builtinCode,
  activePalette,
  shopName,
  shopNameEn,
  themePrimary,
  themeBackground,
  onSelectCustom,
  onSelectBuiltin,
  onRemove,
}: ShopLogoFieldProps) {
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>(activePalette);
  const inputRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef<string | null>(null);
  const previousPaletteRef = useRef<LogoPaletteId>(activePalette);

  useEffect(() => {
    if (previousPaletteRef.current === activePalette) return;
    previousPaletteRef.current = activePalette;
    setViewMode(activePalette);
  }, [activePalette]);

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
    if (!uploading) inputRef.current?.click();
  };

  const handleRemove = () => {
    if (uploading) return;
    clearLocalPreview();
    setError(null);
    onRemove();
    if (inputRef.current) inputRef.current.value = "";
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
      const compressed = await compressLogo(file);
      const formData = new FormData();
      formData.append(
        "file",
        new File([compressed], "shop-logo.jpg", { type: "image/jpeg" }),
      );
      const result = await uploadShopLogoAction(formData);
      if (!result.ok) throw new Error(result.error);
      onSelectCustom(result.url);
      clearLocalPreview();
    } catch (uploadError) {
      clearLocalPreview();
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "Logo 上傳失敗，請稍後再試。",
      );
    } finally {
      setUploading(false);
    }
  };

  const selectedBuiltin =
    source === "builtin" ? getBuiltinLogoByCode(builtinCode) : null;
  const selectedBuiltinUrl = resolveShopLogoUrl({
    source,
    customUrl,
    builtinCode,
  });
  const previewSrc = localPreview ?? selectedBuiltinUrl;
  const displayName = shopName.trim() || "店名";
  const displayNameEn = shopNameEn.trim();
  const firstChar = Array.from(displayName)[0] ?? "店";

  const statusLabel = uploading
    ? "上傳中…"
    : source === "custom"
      ? "目前使用：自己上傳的 Logo"
      : source === "builtin" && selectedBuiltin
        ? `目前使用：內建 Logo（${selectedBuiltin.paletteLabel}・${selectedBuiltin.patternLabel}）`
        : "目前未設定：表頭顯示店名首字色塊";

  const visibleLogos =
    viewMode === "all"
      ? BUILTIN_LOGOS
      : BUILTIN_LOGOS.filter((logo) => logo.palette === viewMode);

  const activePaletteLabel =
    LOGO_PALETTES.find((palette) => palette.id === activePalette)?.label ?? "";

  return (
    <div className={styles.field}>
      <input type="hidden" name="logo_source" value={source} />
      <input
        type="hidden"
        name="logo_builtin"
        value={source === "builtin" ? builtinCode : ""}
      />
      <input
        type="hidden"
        name="logo_custom_url"
        value={source === "custom" ? customUrl : ""}
      />
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className={styles.fileInput}
        onChange={handleFileChange}
        disabled={uploading}
        aria-label="上傳店家 Logo"
      />

      <span className={styles.sectionLabel}>表頭即時預覽</span>
      <div className={styles.headerPreview} style={{ background: themeBackground }}>
        <span className={styles.headerPreviewBrand}>
          {previewSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={previewSrc}
              alt=""
              className={styles.headerPreviewLogo}
              draggable={false}
            />
          ) : (
            <span
              className={styles.headerPreviewBadge}
              style={{ background: themePrimary }}
              aria-hidden="true"
            >
              {firstChar}
            </span>
          )}
          <span className={styles.headerPreviewText}>
            <span
              className={styles.headerPreviewName}
              style={{ color: themePrimary }}
            >
              {displayName}
            </span>
            {displayNameEn && (
              <span
                className={styles.headerPreviewEn}
                style={{ color: themePrimary }}
              >
                {displayNameEn}
              </span>
            )}
          </span>
        </span>
        <span
          className={styles.headerPreviewAvatar}
          style={{ background: themePrimary }}
          aria-hidden="true"
        >
          <AvatarIcon />
        </span>
      </div>

      <div className={styles.uploadBlock}>
        <div className={styles.uploadRow}>
          <button
            type="button"
            className={
              previewSrc ? styles.previewCircleButton : styles.previewCircleEmpty
            }
            style={
              previewSrc
                ? undefined
                : { background: themePrimary, color: "#ffffff" }
            }
            onClick={openPicker}
            disabled={uploading}
            aria-label={source === "custom" ? "更換 Logo" : "上傳 Logo"}
          >
            {previewSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={previewSrc}
                alt="Logo 預覽"
                className={styles.previewImg}
                draggable={false}
              />
            ) : (
              <span className={styles.previewInitial} aria-hidden="true">
                {firstChar}
              </span>
            )}
            {uploading && (
              <span className={styles.uploadingMask} role="status">
                上傳中…
              </span>
            )}
          </button>

          <div className={styles.uploadMeta}>
            <p className={styles.uploadLabel}>店家 Logo</p>
            <p className={styles.uploadStatus}>{statusLabel}</p>
            <div className={styles.uploadActions}>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={openPicker}
                disabled={uploading}
              >
                {uploading
                  ? "上傳中…"
                  : source === "custom"
                    ? "更換 Logo"
                    : "上傳自己的 Logo"}
              </button>
              {source !== "none" && (
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={handleRemove}
                  disabled={uploading}
                >
                  移除
                </button>
              )}
            </div>
          </div>
        </div>
        <p className={styles.specHint}>
          建議正方形 1:1（至少 200×200）；上傳後自動壓縮為最長邊 600px
          的 JPEG、2MB 以內並去除 EXIF／GPS。
        </p>
        <p className={styles.choiceNote}>
          上傳自己的 Logo 與選擇內建設計二選一，後選的會覆蓋先前設定；移除後回到店名首字色塊。
        </p>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
      </div>

      <div className={styles.builtinBlock}>
        <div className={styles.builtinHeader}>
          <span className={styles.sectionLabel}>內建 Logo（20 種）</span>
          <span className={styles.builtinHint}>
            目前主題配色：{activePaletteLabel}；換主題配色時，內建 Logo
            會自動換成新配色的同圖案版本
          </span>
        </div>

        <div className={styles.paletteTabs} role="group" aria-label="內建 Logo 配色">
          {LOGO_PALETTES.map((palette) => {
            const active = viewMode === palette.id;
            const isTheme = palette.id === activePalette;
            return (
              <button
                key={palette.id}
                type="button"
                aria-pressed={active}
                onClick={() => setViewMode(palette.id)}
                className={active ? styles.paletteTabActive : styles.paletteTab}
              >
                {palette.label}
                {isTheme ? "（目前）" : ""}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={viewMode === "all"}
            onClick={() => setViewMode("all")}
            className={
              viewMode === "all" ? styles.paletteTabActive : styles.paletteTab
            }
          >
            全部 20 個
          </button>
        </div>

        <div
          className={
            viewMode === "all" ? styles.logoGridAll : styles.logoGrid
          }
          role="group"
          aria-label={
            viewMode === "all"
              ? "全部內建 Logo"
              : `${activePaletteLabel} 內建 Logo`
          }
        >
          {visibleLogos.map((logo) => {
            const selected =
              source === "builtin" && builtinCode === logo.code;
            return (
              <button
                key={logo.code}
                type="button"
                aria-pressed={selected}
                aria-label={`選擇內建 Logo：${logo.label}`}
                title={logo.label}
                onClick={() => {
                  setError(null);
                  clearLocalPreview();
                  onSelectBuiltin(logo.code);
                }}
                disabled={uploading}
                className={
                  selected ? styles.logoOptionActive : styles.logoOption
                }
              >
                <span className={styles.logoThumbWrap}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={logo.src}
                    alt=""
                    className={styles.logoThumb}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                  />
                  {selected && (
                    <span className={styles.logoCheck} aria-hidden="true">
                      <CheckIcon />
                    </span>
                  )}
                </span>
                <span className={styles.logoOptionLabel}>
                  {logo.patternLabel}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
