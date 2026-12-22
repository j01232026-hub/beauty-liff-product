"use client";

import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import {
  deletePortfolioItemAction,
  removePortfolioItemImageAction,
  setPortfolioCoverAction,
  updatePortfolioItemAction,
  uploadPortfolioImageAction,
  uploadPortfolioItemImageAction,
} from "./actions";
import { PORTFOLIO_MAX_IMAGES, type PortfolioImage } from "@/lib/portfolio";
import type {
  PortfolioItemView,
  PortfolioServiceOption,
  PortfolioStaffOption,
} from "./types";
import styles from "./portfolio.module.css";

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

// 前端壓縮：寬度上限 1200px 並保留比例，輸出 JPEG；超過 2MB 時逐步降低品質與尺寸
async function compressImage(file: File): Promise<{
  blob: Blob;
  width: number;
  height: number;
}> {
  const loaded = await loadImage(file);
  try {
    const initialWidth = Math.min(MAX_UPLOAD_WIDTH, loaded.width);
    let canvasWidth = Math.max(1, Math.round(initialWidth));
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
        canvas.toBlob(resolve, "image/jpeg", quality);
      });
      if (!blob) throw new Error("圖片壓縮失敗");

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
      throw new Error("圖片壓縮後仍超過 2MB，請改用較小的照片");
    }

    return { blob, width: canvasWidth, height: canvasHeight };
  } finally {
    loaded.cleanup();
  }
}

function parseTags(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[,，、\n]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  );
}

export default function PortfolioManager({
  shopName,
  initialItems,
  services,
  staff,
}: {
  shopName: string;
  initialItems: PortfolioItemView[];
  services: PortfolioServiceOption[];
  staff: PortfolioStaffOption[];
}) {
  const [items, setItems] = useState<PortfolioItemView[]>(initialItems);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [uploading, setUploading] = useState<{
    done: number;
    total: number;
    current: string;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const editingItem = editingId
    ? items.find((item) => item.id === editingId) ?? null
    : null;

  const handleFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;

    const files = Array.from(fileList);
    const input = event.target;
    setNotice(null);
    setError(null);
    setUploading({ done: 0, total: files.length, current: files[0]?.name ?? "" });

    let uploaded = 0;
    const failures: string[] = [];

    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      setUploading({
        done: index,
        total: files.length,
        current: file.name,
      });
      try {
        if (!ALLOWED_TYPES.includes(file.type)) {
          throw new Error("只支援 JPG、PNG、WebP 圖片");
        }
        const compressed = await compressImage(file);
        const formData = new FormData();
        formData.append(
          "file",
          new File([compressed.blob], "portfolio.jpg", { type: "image/jpeg" }),
        );
        formData.append(
          "title",
          file.name.replace(/\.[^.]+$/, "").trim().slice(0, 120),
        );
        formData.append("width", String(compressed.width));
        formData.append("height", String(compressed.height));

        const result = await uploadPortfolioImageAction(formData);
        if (!result.ok) throw new Error(result.error);
        uploaded += 1;
        setItems((prev) => [result.item, ...prev]);
      } catch (uploadError) {
        failures.push(
          `${file.name}：${
            uploadError instanceof Error ? uploadError.message : "上傳失敗"
          }`,
        );
      }
    }

    setUploading(null);
    input.value = "";
    if (uploaded > 0) setNotice(`已上傳 ${uploaded} 張作品照片`);
    if (failures.length > 0) setError(failures.join("；"));
  };

  return (
    <div className={styles.content}>
      <div className={styles.headerRow}>
        <div>
          <h1 className={styles.pageTitle}>作品牆</h1>
          {shopName && <p className={styles.pageSub}>{shopName}</p>}
        </div>
        <label
          className={`${styles.uploadButton} ${
            uploading ? styles.uploadButtonDisabled : ""
          }`}
        >
          {uploading ? "上傳中…" : "＋ 上傳照片"}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className={styles.uploadFileInput}
            onChange={handleFiles}
            disabled={Boolean(uploading)}
            aria-label="選擇要上傳的作品照片（可多選）"
          />
        </label>
      </div>

      <p className={styles.hint}>
        手機可一次多選照片，系統會自動壓縮至寬 1200px 以內、單張不超過 2MB。上傳後請點選照片設定標題、對應服務與公開狀態。
      </p>

      {uploading && (
        <p className={styles.progress} role="status">
          正在處理第 {uploading.done + 1}／{uploading.total} 張：{uploading.current}
        </p>
      )}
      {notice && (
        <p className={styles.noticeSuccess} role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className={styles.noticeError} role="alert">
          {error}
        </p>
      )}

      {items.length === 0 ? (
        <section className={styles.emptyState}>
          <p className={styles.emptyTitle}>還沒有作品照片</p>
          <p className={styles.emptyText}>
            點右上角「上傳照片」，把完成的作品放上作品牆吧。記得開啟「同意公開」，作品才會顯示在客人端首頁。
          </p>
        </section>
      ) : (
        <div className={styles.grid}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className={styles.thumbButton}
              onClick={() => setEditingId(item.id)}
              aria-label={`編輯作品 ${item.title || "未命名作品"}`}
            >
              <span
                className={styles.thumbImageWrap}
                style={{ aspectRatio: `${item.width} / ${item.height}` }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.imageUrl}
                  alt={item.title || "作品照片"}
                  loading="lazy"
                  decoding="async"
                  className={styles.thumbImage}
                />
                {(!item.consent || !item.isPublished) && (
                  <span className={styles.badgeRow}>
                    {!item.consent && (
                      <span className={styles.badgeWarn}>未同意公開</span>
                    )}
                    {!item.isPublished && (
                      <span className={styles.badgeMuted}>未發布</span>
                    )}
                  </span>
                )}
              </span>
              <span className={styles.thumbCaption}>
                {item.title || "未命名作品"}
              </span>
              {item.tags.length > 0 && (
                <span className={styles.thumbTags}>
                  {item.tags.join("・")}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {editingItem && (
        <EditSheet
          key={editingItem.id}
          item={editingItem}
          services={services}
          staff={staff}
          onClose={() => setEditingId(null)}
          onUpdated={(updated) => {
            setItems((prev) =>
              prev.map((item) => (item.id === updated.id ? updated : item)),
            );
          }}
          onSaved={(updated) => {
            setItems((prev) =>
              prev.map((item) => (item.id === updated.id ? updated : item)),
            );
            setEditingId(null);
            setError(null);
            setNotice("已儲存作品設定");
          }}
          onDeleted={(id) => {
            setItems((prev) => prev.filter((item) => item.id !== id));
            setEditingId(null);
            setNotice("已刪除作品");
          }}
        />
      )}
    </div>
  );
}

function EditSheet({
  item,
  services,
  staff,
  onClose,
  onUpdated,
  onSaved,
  onDeleted,
}: {
  item: PortfolioItemView;
  services: PortfolioServiceOption[];
  staff: PortfolioStaffOption[];
  onClose: () => void;
  onUpdated: (item: PortfolioItemView) => void;
  onSaved: (item: PortfolioItemView) => void;
  onDeleted: (id: string) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [serviceId, setServiceId] = useState(item.serviceId ?? "");
  const [staffId, setStaffId] = useState(item.staffId ?? "");
  const [tagsText, setTagsText] = useState(item.tags.join(", "));
  const [consent, setConsent] = useState(item.consent);
  const [isPublished, setIsPublished] = useState(item.isPublished);
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photoNotice, setPhotoNotice] = useState<string | null>(null);
  const [photoPending, setPhotoPending] = useState(false);
  const [photoUploading, setPhotoUploading] = useState<{
    done: number;
    total: number;
    current: string;
  } | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const photos: PortfolioImage[] =
    item.images.length > 0
      ? item.images
      : [{ url: item.imageUrl, width: item.width, height: item.height }];
  const coverIndex = item.images.length
    ? Math.min(Math.max(item.coverIndex, 0), photos.length - 1)
    : 0;
  const photosBusy = photoPending || Boolean(photoUploading);

  const handleAddPhotos = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    const input = event.target;
    if (!fileList || fileList.length === 0) return;

    const files = Array.from(fileList);
    input.value = "";
    setError(null);
    setPhotoNotice(null);

    const remaining = Math.max(0, PORTFOLIO_MAX_IMAGES - photos.length);
    if (remaining === 0) {
      setError(`每件作品最多 ${PORTFOLIO_MAX_IMAGES} 張照片。`);
      return;
    }
    const toUpload = files.slice(0, remaining);
    const skipped = files.length - toUpload.length;
    setPhotoUploading({
      done: 0,
      total: toUpload.length,
      current: toUpload[0]?.name ?? "",
    });

    let uploaded = 0;
    const failures: string[] = [];

    for (let index = 0; index < toUpload.length; index += 1) {
      const file = toUpload[index];
      setPhotoUploading({
        done: index,
        total: toUpload.length,
        current: file.name,
      });
      try {
        if (!ALLOWED_TYPES.includes(file.type)) {
          throw new Error("只支援 JPG、PNG、WebP 圖片");
        }
        const compressed = await compressImage(file);
        const formData = new FormData();
        formData.append("id", item.id);
        formData.append(
          "file",
          new File([compressed.blob], "portfolio.jpg", { type: "image/jpeg" }),
        );
        formData.append("width", String(compressed.width));
        formData.append("height", String(compressed.height));
        const result = await uploadPortfolioItemImageAction(formData);
        if (!result.ok) throw new Error(result.error);
        uploaded += 1;
        onUpdated(result.item);
      } catch (uploadError) {
        failures.push(
          `${file.name}：${
            uploadError instanceof Error ? uploadError.message : "上傳失敗"
          }`,
        );
      }
    }

    setPhotoUploading(null);
    if (skipped > 0) {
      failures.push(`最多 ${PORTFOLIO_MAX_IMAGES} 張照片，已略過 ${skipped} 張`);
    }
    if (uploaded > 0) setPhotoNotice(`已新增 ${uploaded} 張照片`);
    if (failures.length > 0) setError(failures.join("；"));
  };

  const handleSetCover = async (index: number) => {
    if (photosBusy || index === coverIndex) return;
    setError(null);
    setPhotoNotice(null);
    setPhotoPending(true);
    const result = await setPortfolioCoverAction({ id: item.id, coverIndex: index });
    setPhotoPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onUpdated(result.item);
  };

  const handleRemovePhoto = async (index: number) => {
    if (photosBusy) return;
    if (photos.length <= 1) {
      setError("作品至少需要保留一張照片。");
      return;
    }
    setError(null);
    setPhotoNotice(null);
    setPhotoPending(true);
    const result = await removePortfolioItemImageAction({ id: item.id, index });
    setPhotoPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onUpdated(result.item);
    setPhotoNotice("已移除照片");
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (pending || deleting) return;
    setError(null);
    setPending(true);
    let result;
    try {
      result = await updatePortfolioItemAction({
        id: item.id,
        title,
        serviceId: serviceId || null,
        staffId: staffId || null,
        tags: parseTags(tagsText),
        consent,
        isPublished,
      });
    } catch {
      setError("儲存失敗，請檢查網路後再試。");
      return;
    } finally {
      setPending(false);
    }
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onSaved(result.item);
  };

  const handleDelete = async () => {
    if (pending || deleting) return;
    if (!window.confirm("確定要刪除這件作品嗎？照片與設定都會移除，無法復原。")) {
      return;
    }
    setError(null);
    setDeleting(true);
    let result;
    try {
      result = await deletePortfolioItemAction({ id: item.id });
    } catch {
      setError("刪除失敗，請檢查網路後再試。");
      return;
    } finally {
      setDeleting(false);
    }
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onDeleted(item.id);
  };

  return (
    <div className={styles.overlay} role="presentation" onClick={onClose}>
      <div
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-label="編輯作品"
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.sheetHeader}>
          <h2 className={styles.sheetTitle}>編輯作品</h2>
          <button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="關閉"
          >
            ✕
          </button>
        </div>

        <form className={styles.editForm} onSubmit={handleSave}>
          <section className={styles.photoSection} aria-label="作品照片">
            <div className={styles.photoHeader}>
              <div className={styles.photoTitleRow}>
                <span className={styles.photoTitle}>作品照片</span>
                <span className={styles.photoCount}>
                  {photos.length} / {PORTFOLIO_MAX_IMAGES}
                </span>
              </div>
              <label
                className={`${styles.addPhotoButton} ${
                  photos.length >= PORTFOLIO_MAX_IMAGES || photosBusy
                    ? styles.addPhotoButtonDisabled
                    : ""
                }`}
              >
                {photoUploading ? "上傳中…" : "＋ 新增照片"}
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className={styles.photoFileInput}
                  onChange={handleAddPhotos}
                  disabled={
                    photos.length >= PORTFOLIO_MAX_IMAGES || photosBusy
                  }
                  aria-label="新增作品照片"
                />
              </label>
            </div>
            <p className={styles.photoHint}>
              點選照片設為代表圖；代表圖會顯示在首頁並作為作品頁輪播的第一張外觀基準。最多{" "}
              {PORTFOLIO_MAX_IMAGES} 張，上傳時自動壓縮為寬 1200px、JPEG、2MB 以下。
            </p>
            {photoUploading && (
              <p className={styles.progress} role="status">
                正在新增第 {photoUploading.done + 1}／{photoUploading.total} 張：
                {photoUploading.current}
              </p>
            )}
            {photoNotice && (
              <p className={styles.noticeSuccess} role="status">
                {photoNotice}
              </p>
            )}
            <div className={styles.photoGrid}>
              {photos.map((photo, index) => {
                const isCover = index === coverIndex;
                return (
                  <div
                    key={`${photo.url}-${index}`}
                    className={`${styles.photoTile} ${
                      isCover ? styles.photoTileCover : ""
                    }`}
                  >
                    <button
                      type="button"
                      className={styles.photoSelectButton}
                      onClick={() => handleSetCover(index)}
                      disabled={photosBusy}
                      aria-label={
                        isCover
                          ? `第 ${index + 1} 張照片（代表圖）`
                          : `設為代表圖：第 ${index + 1} 張照片`
                      }
                      aria-pressed={isCover}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo.url}
                        alt={`作品照片 ${index + 1}`}
                        loading="lazy"
                        decoding="async"
                        className={styles.photoThumb}
                      />
                      {isCover && (
                        <span className={styles.coverBadge}>代表</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className={styles.photoRemoveButton}
                      onClick={() => handleRemovePhoto(index)}
                      disabled={photosBusy || photos.length <= 1}
                      aria-label={`移除第 ${index + 1} 張照片`}
                    >
                      <span className={styles.photoRemoveX} aria-hidden="true">
                        ✕
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>標題</span>
            <input
              className={styles.input}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={120}
              placeholder="例如：奶茶色霧面美甲"
            />
          </label>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>對應服務</span>
            <select
              className={styles.select}
              value={serviceId}
              onChange={(event) => setServiceId(event.target.value)}
            >
              <option value="">未指定</option>
              {services.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.categoryPath
                    ? `${service.categoryPath} › ${service.name}`
                    : service.name}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>美容師</span>
            <select
              className={styles.select}
              value={staffId}
              onChange={(event) => setStaffId(event.target.value)}
            >
              <option value="">未指定</option>
              {staff.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                  {member.isActive ? "" : "（已停用）"}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>標籤（以逗號分隔）</span>
            <input
              className={styles.input}
              value={tagsText}
              onChange={(event) => setTagsText(event.target.value)}
              placeholder="例如：奶茶色, 霧面, 短指甲"
            />
          </label>

          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <span className={styles.switchTitle}>同意公開</span>
              <span className={styles.switchHint}>
                未開啟時，作品不會顯示在客人端
              </span>
            </div>
            <label className={styles.switch}>
              <input
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
                aria-label="同意公開"
              />
              <span className={styles.switchTrack} />
            </label>
          </div>

          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <span className={styles.switchTitle}>發布</span>
              <span className={styles.switchHint}>
                關閉後暫時從客人端隱藏，可隨時再開啟
              </span>
            </div>
            <label className={styles.switch}>
              <input
                type="checkbox"
                checked={isPublished}
                onChange={(event) => setIsPublished(event.target.checked)}
                aria-label="發布"
              />
              <span className={styles.switchTrack} />
            </label>
          </div>

          {error && (
            <div className={styles.errorBox} role="alert">
              {error}
            </div>
          )}

          <div className={styles.formActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={onClose}
              disabled={pending || deleting}
            >
              取消
            </button>
            <BusyButton
              type="submit"
              className={styles.primaryButton}
              busy={pending}
              disabled={deleting}
            >
              儲存設定
            </BusyButton>
          </div>

          <BusyButton
            type="button"
            className={styles.dangerButton}
            busy={deleting}
            disabled={pending}
            onClick={handleDelete}
          >
            刪除此作品
          </BusyButton>
        </form>
      </div>
    </div>
  );
}
