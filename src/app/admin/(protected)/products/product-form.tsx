"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import Link from "next/link";
import BusyButton from "@/components/busy-button";
import { isoToTaipeiParts } from "@/lib/calendar";
import {
  PRODUCT_MODE_LABELS,
  STOCK_LOG_REASON_LABELS,
  type ProductMode,
  type ProductRecord,
  type ProductStockLog,
} from "@/lib/products";
import {
  deleteProductAction,
  saveProductAction,
  uploadProductImageAction,
} from "./actions";
import styles from "./products.module.css";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const OUTPUT_MAX = 1200;
const OUTPUT_MIN = 600;
const MAX_BYTES = 2 * 1024 * 1024;
const ASPECT = 1;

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
      // 改用 <img>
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
    maxOffsetX: Math.max(0, (displayedWidth - viewWidth) / 2),
    maxOffsetY: Math.max(0, (displayedHeight - viewHeight) / 2),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

async function encodeCrop(
  source: CanvasImageSource,
  cropX: number,
  cropY: number,
  cropWidth: number,
  cropHeight: number,
): Promise<Blob> {
  let outputWidth = Math.max(
    OUTPUT_MIN,
    Math.min(OUTPUT_MAX, Math.round(cropWidth / 4) * 4),
  );
  let quality = 0.82;
  let blob: Blob | null = null;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const canvas = document.createElement("canvas");
    canvas.width = outputWidth;
    canvas.height = outputWidth;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("瀏覽器不支援圖片壓縮");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, outputWidth, outputWidth);
    context.drawImage(
      source,
      cropX,
      cropY,
      cropWidth,
      cropHeight,
      0,
      0,
      outputWidth,
      outputWidth,
    );
    blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", quality),
    );
    if (!blob) throw new Error("圖片壓縮失敗，請重新選擇。");
    if (blob.size <= MAX_BYTES) break;
    if (quality > 0.55) {
      quality = Math.max(0.55, quality - 0.1);
    } else if (outputWidth > OUTPUT_MIN) {
      outputWidth = Math.max(OUTPUT_MIN, Math.round((outputWidth * 0.85) / 4) * 4);
      quality = 0.78;
    } else {
      break;
    }
  }
  if (!blob || blob.size > MAX_BYTES) {
    throw new Error("圖片壓縮後仍超過 2MB，請改用較小的圖片。");
  }
  return blob;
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
  return encodeCrop(crop.image.source, cropX, cropY, cropWidth, cropHeight);
}

function parseNonNegInt(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function formatLogTime(iso: string): string {
  if (!iso) return "";
  const parts = isoToTaipeiParts(iso);
  const dateParts = parts.date.split("-");
  return dateParts.length === 3
    ? `${dateParts[1]}/${dateParts[2]} ${parts.time}`
    : `${parts.date} ${parts.time}`;
}

export default function ProductForm({
  product,
  logs = [],
  mode,
  migrationMissing = false,
}: {
  product: ProductRecord | null;
  logs?: ProductStockLog[];
  mode: ProductMode;
  migrationMissing?: boolean;
}) {
  const [name, setName] = useState(product?.name ?? "");
  const [price, setPrice] = useState(product ? String(product.price) : "");
  const [cost, setCost] = useState(
    product?.cost !== null && product?.cost !== undefined
      ? String(product.cost)
      : "",
  );
  const [stockQuantity, setStockQuantity] = useState(
    product ? String(product.stockQuantity) : "0",
  );
  const [lowStockThreshold, setLowStockThreshold] = useState(
    product ? String(product.lowStockThreshold) : "3",
  );
  const [description, setDescription] = useState(product?.description ?? "");
  const [isActive, setIsActive] = useState(product?.isActive ?? true);
  const [imageUrl, setImageUrl] = useState(product?.imageUrl ?? "");
  const [stockReason, setStockReason] = useState<
    "restock" | "stocktake" | "adjust"
  >("stocktake");
  const [stockNote, setStockNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [crop, setCrop] = useState<CropState | null>(null);
  const [cropViewWidth, setCropViewWidth] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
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
      const current = cropRef.current;
      if (current) {
        current.image.cleanup();
        URL.revokeObjectURL(current.previewUrl);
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

  const updateCrop = (next: CropState | null) => {
    cropRef.current = next;
    setCrop(next);
  };

  const discardCrop = (current: CropState) => {
    current.image.cleanup();
    URL.revokeObjectURL(current.previewUrl);
    updateCrop(null);
    dragRef.current = null;
    setCropViewWidth(0);
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImageError(null);
    if (!ALLOWED_TYPES.includes(file.type)) {
      setImageError("只支援 JPG、PNG、WebP 圖片格式。");
      return;
    }
    if (file.size <= 0) {
      setImageError("圖片檔案是空的，請重新選擇。");
      return;
    }
    let loaded: LoadedImage | null = null;
    try {
      loaded = await loadImage(file);
      if (!loaded.width || !loaded.height) {
        throw new Error("圖片尺寸不正確，請重新選擇。");
      }
      const previewUrl = URL.createObjectURL(file);
      updateCrop({ image: loaded, previewUrl, offsetX: 0, offsetY: 0 });
      loaded = null;
    } catch (loadError) {
      if (loaded) loaded.cleanup();
      setImageError(
        loadError instanceof Error ? loadError.message : "無法讀取圖片內容。",
      );
    }
  };

  const handleConfirmCrop = async () => {
    const current = cropRef.current;
    if (!current || cropViewWidth <= 0 || uploading) return;
    setImageError(null);
    setUploading(true);
    try {
      const blob = await encodeCropState(current, cropViewWidth);
      discardCrop(current);
      const formData = new FormData();
      formData.append(
        "file",
        new File([blob], "product.webp", { type: "image/webp" }),
      );
      const result = await uploadProductImageAction(formData);
      if (!result.ok) throw new Error(result.error);
      setImageUrl(result.url);
    } catch (caught) {
      if (cropRef.current) discardCrop(cropRef.current);
      setImageError(
        caught instanceof Error ? caught.message : "商品照片上傳失敗。",
      );
    } finally {
      setUploading(false);
    }
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = cropRef.current;
    if (!current || cropViewWidth <= 0 || uploading) return;
    event.currentTarget.setPointerCapture(event.pointerId);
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
    updateCrop({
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
    });
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || deleting || uploading) return;
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("請輸入商品名稱。");
      return;
    }
    const parsedPrice = parseNonNegInt(price);
    if (parsedPrice === null) {
      setError("售價需為 0 以上的整數。");
      return;
    }
    const costText = cost.trim();
    const parsedCost = costText === "" ? null : parseNonNegInt(costText);
    if (costText !== "" && parsedCost === null) {
      setError("成本需為 0 以上的整數或留空。");
      return;
    }
    const parsedStock = parseNonNegInt(stockQuantity);
    if (parsedStock === null) {
      setError("庫存數量需為 0 以上的整數。");
      return;
    }
    const parsedThreshold = parseNonNegInt(lowStockThreshold);
    if (parsedThreshold === null) {
      setError("低庫存門檻需為 0 以上的整數。");
      return;
    }
    setPending(true);
    try {
      const result = await saveProductAction({
        id: product?.id ?? null,
        name: trimmedName,
        price: parsedPrice,
        cost: parsedCost,
        imageUrl: imageUrl || null,
        description: description.trim(),
        stockQuantity: parsedStock,
        lowStockThreshold: parsedThreshold,
        isActive,
        sortOrder: product?.sortOrder ?? 0,
        stockReason,
        stockNote,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      // 整頁導覽：確保商品列表取得最新資料
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(
        `/admin/products?notice=${encodeURIComponent(result.notice)}`,
      );
    } catch {
      setError("儲存商品失敗，請檢查網路後再試。");
    } finally {
      setPending(false);
    }
  };

  const handleDelete = async () => {
    if (!product || pending || deleting) return;
    if (!window.confirm(`確定要刪除「${product.name}」嗎？刪除後無法復原。`)) {
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      const result = await deleteProductAction({ id: product.id });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      // 整頁導覽：確保商品列表取得最新資料
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(
        `/admin/products?notice=${encodeURIComponent("已刪除商品。")}`,
      );
    } catch {
      setError("刪除商品失敗，請檢查網路後再試。");
    } finally {
      setDeleting(false);
    }
  };

  const metrics = crop
    ? getCropMetrics(crop.image.width, crop.image.height, cropViewWidth)
    : null;

  return (
    <>
      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        {migrationMissing && (
          <p className={styles.errorBox} role="alert">
            資料庫尚未套用商品 migration，儲存前請先執行
            20261222_0025_products_inventory.sql。
          </p>
        )}
        {mode === "off" && (
          <p className={styles.infoBanner} role="status">
            目前商品模式為「關閉商品」，儲存後商品仍不會出現在客人端與結帳。
          </p>
        )}
        {mode === "simple" && (
          <p className={styles.infoBanner} role="status">
            目前為簡單模式：庫存數量僅供後台參考，結帳只會累計售出數量。
          </p>
        )}

        <div className={styles.pageHeader}>
          <div>
            <h1 className={`${styles.pageTitle} ${styles.serif}`}>
              {product ? "編輯商品" : "新增商品"}
            </h1>
            <p className={styles.pageSubtitle}>
              {product
                ? `${product.name}・${PRODUCT_MODE_LABELS[mode]}`
                : PRODUCT_MODE_LABELS[mode]}
            </p>
          </div>
        </div>

        <section className={styles.formCard}>
          <h2 className={styles.sectionTitle}>商品照片</h2>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className={styles.hiddenInput}
            onChange={handleFileChange}
            disabled={uploading}
            aria-label="選擇商品照片"
          />
          {imageUrl ? (
            <div className={styles.photoPreviewWrap}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageUrl}
                alt="商品照片預覽"
                className={styles.photoPreview}
              />
              <div className={styles.photoActions}>
                <button
                  type="button"
                  className={styles.smallGhostButton}
                  disabled={uploading}
                  onClick={() => inputRef.current?.click()}
                >
                  更換照片
                </button>
                <button
                  type="button"
                  className={styles.smallGhostButton}
                  disabled={uploading}
                  onClick={() => setImageUrl("")}
                >
                  移除照片
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className={styles.photoAddButton}
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
            >
              {uploading ? "上傳中…" : "＋ 上傳照片"}
              <span>建議方形照片，會開啟裁切框</span>
            </button>
          )}
          {imageError && (
            <p className={styles.noticeError} role="alert">
              {imageError}
            </p>
          )}
        </section>

        <section className={styles.formCard}>
          <h2 className={styles.sectionTitle}>商品資訊</h2>
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="product-name">
              商品名稱
            </label>
            <input
              id="product-name"
              className={styles.input}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={100}
              placeholder="例如：保濕精華液"
            />
          </div>
          <div className={styles.fieldRow}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="product-price">
                售價（NT$）
              </label>
              <input
                id="product-price"
                className={styles.input}
                value={price}
                onChange={(event) => setPrice(event.target.value)}
                inputMode="numeric"
                placeholder="1280"
              />
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="product-cost">
                成本（選填）
              </label>
              <input
                id="product-cost"
                className={styles.input}
                value={cost}
                onChange={(event) => setCost(event.target.value)}
                inputMode="numeric"
                placeholder="選填"
              />
            </div>
          </div>
          <div className={styles.fieldRow}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="product-stock">
                庫存數量
              </label>
              <input
                id="product-stock"
                className={styles.input}
                value={stockQuantity}
                onChange={(event) => setStockQuantity(event.target.value)}
                inputMode="numeric"
              />
            </div>
            <div className={styles.field}>
              <label
                className={styles.fieldLabel}
                htmlFor="product-threshold"
              >
                低庫存門檻
              </label>
              <input
                id="product-threshold"
                className={styles.input}
                value={lowStockThreshold}
                onChange={(event) => setLowStockThreshold(event.target.value)}
                inputMode="numeric"
              />
            </div>
          </div>
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="product-description">
              商品說明
            </label>
            <textarea
              id="product-description"
              className={styles.textarea}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={2000}
              rows={4}
              placeholder="使用方法、適合膚質或注意事項"
            />
          </div>
        </section>

        {product && (
          <section className={styles.formCard}>
            <h2 className={styles.sectionTitle}>庫存調整</h2>
            <p className={styles.sectionHint}>
              直接修改上方庫存數量後，儲存時會留下異動紀錄。
            </p>
            <div className={styles.fieldRow}>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="stock-reason">
                  異動原因
                </label>
                <select
                  id="stock-reason"
                  className={styles.input}
                  value={stockReason}
                  onChange={(event) =>
                    setStockReason(
                      event.target.value as "restock" | "stocktake" | "adjust",
                    )
                  }
                >
                  <option value="restock">進貨</option>
                  <option value="stocktake">盤點</option>
                  <option value="adjust">其他調整</option>
                </select>
              </div>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="stock-note">
                  原因備註
                </label>
                <input
                  id="stock-note"
                  className={styles.input}
                  value={stockNote}
                  onChange={(event) => setStockNote(event.target.value)}
                  maxLength={200}
                  placeholder="例如：廠商到貨"
                />
              </div>
            </div>
          </section>
        )}

        <section className={styles.formCard}>
          <div className={styles.switchRow}>
            <div>
              <p className={styles.switchTitle}>上架開關</p>
              <p className={styles.switchHint}>
                開啟後才會顯示在客人首頁與結帳商品清單
              </p>
            </div>
            <label className={styles.switch}>
              <input
                type="checkbox"
                checked={isActive}
                onChange={(event) => setIsActive(event.target.checked)}
                aria-label="商品上架"
              />
              <span className={styles.switchTrack} />
            </label>
          </div>
        </section>

        {product?.isDemo && (
          <p className={styles.demoHint}>
            這是示範商品，可自由修改內容或直接刪除。
          </p>
        )}

        {error && (
          <p className={styles.noticeError} role="alert">
            {error}
          </p>
        )}

        <div className={styles.formActions}>
          <BusyButton
            type="submit"
            className={styles.saveButton}
            busy={pending}
            busyText="儲存中…"
            disabled={deleting || uploading}
          >
            儲存商品
          </BusyButton>
          <Link href="/admin/products" className={styles.cancelButton}>
            取消返回
          </Link>
        </div>

        {product && (
          <section className={styles.deleteBlock}>
            <BusyButton
              type="button"
              className={styles.deleteButton}
              busy={deleting}
              busyText="刪除中…"
              disabled={pending || uploading}
              onClick={() => void handleDelete()}
            >
              刪除商品
            </BusyButton>
            <p className={styles.deleteHint}>
              刪除後商品與庫存紀錄都會移除，已完成的結帳紀錄仍會保留商品名稱與金額。
            </p>
          </section>
        )}
      </form>

      {product && (
        <section className={`${styles.formCard} ${styles.logsCard}`}>
          <h2 className={styles.sectionTitle}>庫存異動紀錄</h2>
          {logs.length === 0 ? (
            <p className={styles.sectionHint}>目前沒有庫存異動紀錄。</p>
          ) : (
            <div className={styles.logList}>
              {logs.map((log) => (
                <div key={log.id} className={styles.logRow}>
                  <div className={styles.logMain}>
                    <p className={styles.logReason}>
                      {STOCK_LOG_REASON_LABELS[log.reason]}
                      <span
                        className={
                          log.changeQty >= 0
                            ? styles.logPlus
                            : styles.logMinus
                        }
                      >
                        {log.changeQty >= 0 ? "+" : ""}
                        {log.changeQty}
                      </span>
                    </p>
                    <p className={styles.logMeta}>
                      {formatLogTime(log.createdAt)}・{log.operator}
                      {log.note ? `・${log.note}` : ""}
                    </p>
                  </div>
                  <span className={styles.logBalance}>
                    餘 {log.balanceAfter}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {crop && metrics && (
        <div
          className={styles.cropModal}
          role="dialog"
          aria-modal="true"
          aria-label="裁切商品照片"
        >
          <div className={styles.cropPanel}>
            <h2 className={styles.cropTitle}>裁切商品照片</h2>
            <p className={styles.cropHint}>
              拖曳照片調整方形構圖，確定的區域會作為商品卡片與詳情照片。
            </p>
            <div
              ref={cropViewportRef}
              className={styles.cropViewport}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={crop.previewUrl}
                alt="裁切預覽"
                draggable={false}
                className={styles.cropImage}
                style={{
                  width: `${crop.image.width * metrics.scale}px`,
                  height: `${crop.image.height * metrics.scale}px`,
                  transform: `translate(calc(-50% + ${crop.offsetX}px), calc(-50% + ${crop.offsetY}px))`,
                }}
              />
              <span className={styles.cropFrame} aria-hidden="true" />
            </div>
            {imageError && (
              <p className={styles.noticeError} role="alert">
                {imageError}
              </p>
            )}
            <div className={styles.cropActions}>
              <button
                type="button"
                className={styles.cancelCropButton}
                disabled={uploading}
                onClick={() => {
                  if (cropRef.current) discardCrop(cropRef.current);
                  setImageError(null);
                }}
              >
                取消
              </button>
              <BusyButton
                type="button"
                className={styles.saveButton}
                busy={uploading}
                busyText="上傳中…"
                onClick={() => void handleConfirmCrop()}
              >
                使用這張照片
              </BusyButton>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
