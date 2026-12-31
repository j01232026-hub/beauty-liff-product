"use client";

import { useRouter } from "next/navigation";
import {
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import BusyButton from "@/components/busy-button";
import { PORTFOLIO_MAX_IMAGES, type PortfolioImage } from "@/lib/portfolio";
import { formatPriceOverride } from "@/lib/portfolio-price";
import {
  addPortfolioCustomTagAction,
  removePortfolioItemImageAction,
  setPortfolioCoverAction,
  deletePortfolioItemAction,
  updatePortfolioItemAction,
  uploadPortfolioItemImageAction,
} from "./actions";
import {
  PORTFOLIO_ALLOWED_MIME_TYPES,
  compressPortfolioImage,
} from "./image-utils";
import type {
  PortfolioCategoryOption,
  PortfolioItemView,
  PortfolioServiceOption,
  PortfolioStaffOption,
} from "./types";
import styles from "./portfolio.module.css";

export default function PortfolioEditForm({
  item,
  services,
  staff,
  categories,
  customTags,
}: {
  item: PortfolioItemView;
  services: PortfolioServiceOption[];
  staff: PortfolioStaffOption[];
  categories: PortfolioCategoryOption[];
  customTags: string[];
}) {
  const router = useRouter();
  const rootCategoryNames = Array.from(
    new Set(
      categories
        .filter((category) => category.parentId === null)
        .map((category) => category.name.trim())
        .filter(Boolean),
    ),
  );
  const [currentItem, setCurrentItem] = useState(item);
  const [title, setTitle] = useState(item.title);
  const [feature, setFeature] = useState(item.feature);
  const [priceOverride, setPriceOverride] = useState(item.priceOverride);
  const [description, setDescription] = useState(item.description);
  const [serviceId, setServiceId] = useState(item.serviceId ?? "");
  const [staffId, setStaffId] = useState(item.staffId ?? "");
  const [selectedTags, setSelectedTags] = useState<string[]>(() =>
    Array.from(
      new Set(item.tags.map((tag) => tag.trim()).filter(Boolean)),
    ),
  );
  const [customTagList, setCustomTagList] = useState<string[]>(() => {
    const roots = new Set(rootCategoryNames);
    return Array.from(
      new Set(
        [...customTags, ...item.tags]
          .map((tag) => tag.trim())
          .filter(Boolean)
          .filter((tag) => !roots.has(tag)),
      ),
    );
  });
  const [newTag, setNewTag] = useState("");
  const [tagPending, setTagPending] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);
  const [tagNotice, setTagNotice] = useState<string | null>(null);
  const [consent, setConsent] = useState(item.consent);
  const [isPublished, setIsPublished] = useState(
    Boolean(item.consent && item.isPublished),
  );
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

  const photos: PortfolioImage[] = useMemo(
    () =>
      currentItem.images.length > 0
        ? currentItem.images
        : [
            {
              url: currentItem.imageUrl,
              width: currentItem.width,
              height: currentItem.height,
            },
          ],
    [currentItem],
  );
  const coverIndex = currentItem.images.length
    ? Math.min(Math.max(currentItem.coverIndex, 0), photos.length - 1)
    : 0;
  const photosBusy = photoPending || Boolean(photoUploading);

  const selectedService = services.find((service) => service.id === serviceId);
  const selectedServicePath = selectedService
    ? selectedService.categoryPath
      ? `${selectedService.categoryPath} › ${selectedService.name}`
      : selectedService.name
    : "";
  const formattedPriceOverride = formatPriceOverride(priceOverride);

  const toggleTag = (tag: string) => {
    setTagError(null);
    setTagNotice(null);
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((entry) => entry !== tag) : [...prev, tag],
    );
  };

  const handleAddCustomTag = async () => {
    if (tagPending || pending || deleting || photosBusy) return;
    const name = newTag.trim().replace(/\s+/g, " ");
    setTagError(null);
    setTagNotice(null);
    if (!name) {
      setTagError("請輸入自訂標籤名稱。");
      return;
    }
    if (name.length > 30) {
      setTagError("自訂標籤不可超過 30 個字。");
      return;
    }
    if (rootCategoryNames.includes(name) || customTagList.includes(name)) {
      setSelectedTags((prev) =>
        prev.includes(name) ? prev : [...prev, name],
      );
      setNewTag("");
      setTagNotice(`已勾選「${name}」`);
      return;
    }
    if (customTagList.length >= 30) {
      setTagError("自訂標籤最多 30 個。");
      return;
    }

    setTagPending(true);
    let result;
    try {
      result = await addPortfolioCustomTagAction({ name });
    } catch {
      setTagError("新增自訂標籤失敗，請檢查網路後再試。");
      return;
    } finally {
      setTagPending(false);
    }
    if (!result.ok) {
      setTagError(result.error);
      return;
    }
    setCustomTagList(
      Array.from(new Set([...customTagList, ...result.customTags]))
        .map((tag) => tag.trim())
        .filter(Boolean)
        .filter((tag) => !rootCategoryNames.includes(tag)),
    );
    setSelectedTags((prev) => (prev.includes(name) ? prev : [...prev, name]));
    setNewTag("");
    setTagNotice(`已新增並勾選自訂標籤「${name}」`);
  };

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

    try {
      for (let index = 0; index < toUpload.length; index += 1) {
        const file = toUpload[index];
        setPhotoUploading({
          done: index,
          total: toUpload.length,
          current: file.name,
        });
        try {
          if (!PORTFOLIO_ALLOWED_MIME_TYPES.includes(file.type)) {
            throw new Error("只支援 JPG、PNG、WebP 圖片");
          }
          const compressed = await compressPortfolioImage(file);
          const formData = new FormData();
          formData.append("id", currentItem.id);
          formData.append(
            "file",
            new File([compressed.blob], "portfolio.webp", {
              type: "image/webp",
            }),
          );
          formData.append("width", String(compressed.width));
          formData.append("height", String(compressed.height));
          const result = await uploadPortfolioItemImageAction(formData);
          if (!result.ok) throw new Error(result.error);
          uploaded += 1;
          setCurrentItem(result.item);
        } catch (uploadError) {
          failures.push(
            `${file.name}：${
              uploadError instanceof Error ? uploadError.message : "上傳失敗"
            }`,
          );
        }
      }
    } finally {
      setPhotoUploading(null);
    }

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
    let result;
    try {
      result = await setPortfolioCoverAction({
        id: currentItem.id,
        coverIndex: index,
      });
    } catch {
      setError("設定代表圖失敗，請檢查網路後再試。");
      return;
    } finally {
      setPhotoPending(false);
    }
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setCurrentItem(result.item);
    setPhotoNotice("已更新代表圖");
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
    let result;
    try {
      result = await removePortfolioItemImageAction({
        id: currentItem.id,
        index,
      });
    } catch {
      setError("移除照片失敗，請檢查網路後再試。");
      return;
    } finally {
      setPhotoPending(false);
    }
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setCurrentItem(result.item);
    setPhotoNotice("已移除照片");
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (pending || deleting || photosBusy) return;
    setError(null);
    setPending(true);
    let result;
    try {
      result = await updatePortfolioItemAction({
        id: currentItem.id,
        title,
        feature,
        priceOverride,
        description,
        serviceId: serviceId || null,
        staffId: staffId || null,
        tags: selectedTags,
        consent,
        isPublished: consent && isPublished,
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
    router.push(
      `/admin/portfolio?notice=${encodeURIComponent("已儲存作品設定")}`,
    );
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
      result = await deletePortfolioItemAction({ id: currentItem.id });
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
    router.push(`/admin/portfolio?notice=${encodeURIComponent("已刪除作品")}`);
  };

  return (
    <>
      <header className={styles.editHeader}>
        <h1 className={styles.pageTitle}>編輯作品</h1>
        <p className={styles.pageSubtitle}>照片 3–5 張，選一張當代表圖</p>
      </header>

      <form className={styles.editForm} onSubmit={handleSave}>
        <section className={styles.editCard} aria-label="作品照片">
          <div className={styles.sectionHeadRow}>
            <h2 className={styles.sectionTitle}>作品照片</h2>
            <span className={styles.photoCount}>
              {photos.length} / {PORTFOLIO_MAX_IMAGES}
            </span>
          </div>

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

          <div className={styles.photoRow}>
            {photos.map((photo, index) => {
              const isCover = index === coverIndex;
              return (
                <div
                  key={`${photo.url}-${index}`}
                  className={styles.photoTile}
                >
                  <button
                    type="button"
                    className={`${styles.photoSelectButton} ${
                      isCover ? styles.photoSelectCover : ""
                    }`}
                    onClick={() => handleSetCover(index)}
                    disabled={photosBusy}
                    aria-label={
                      isCover
                        ? `第 ${index + 1} 張照片（代表圖）`
                        : `設為代表：第 ${index + 1} 張照片`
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
                    {isCover ? (
                      <span className={styles.coverBadge}>代表圖</span>
                    ) : (
                      <span className={styles.setCoverChip}>設為代表</span>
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

            {photos.length < PORTFOLIO_MAX_IMAGES && (
              <label
                className={`${styles.photoAddTile} ${
                  photosBusy ? styles.photoAddDisabled : ""
                }`}
              >
                {photoUploading ? "上傳中…" : "＋ 加照片"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className={styles.fileInput}
                  onChange={handleAddPhotos}
                  disabled={photosBusy}
                  aria-label="新增作品照片"
                />
              </label>
            )}
          </div>

          <p className={styles.photoHint}>
            客人可在作品頁左右滑動查看全部照片；點選「設為代表」的照片會顯示在首頁並作為作品頁第一張。最多{" "}
            {PORTFOLIO_MAX_IMAGES} 張，上傳時自動壓縮為寬 1200px、WebP、
            2MB 以下。
          </p>
        </section>

        <section className={styles.editCard}>
          <h2 className={styles.sectionTitle}>作品資料</h2>
          <div className={styles.fieldGroup}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>作品名稱</span>
              <input
                className={styles.input}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={120}
                placeholder="例如：奶茶色霧面美甲"
              />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>作品特色（選填）</span>
              <input
                className={styles.input}
                value={feature}
                onChange={(event) => setFeature(event.target.value)}
                maxLength={30}
                placeholder="例如：奶茶色霧面、顯白不挑膚"
              />
              <span className={styles.fieldHint}>
                顯示在客人端作品卡名稱下方與作品詳情，建議 20 字內；未填則不顯示。
              </span>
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
              <span className={styles.fieldHint}>
                {selectedServicePath
                  ? `目前：${selectedServicePath}${
                      selectedService?.priceLabel
                        ? `・自動價格 ${selectedService.priceLabel}`
                        : ""
                    }`
                  : "尚未指定對應服務；未指定且未填價格覆寫時，客人端不顯示價格"}
              </span>
            </label>

            <div className={styles.fieldRow}>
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
                <span className={styles.fieldLabel}>顯示價格覆寫（選填）</span>
                <span className={styles.priceInputWrap}>
                  <span className={styles.priceInputPrefix} aria-hidden="true">
                    NT$
                  </span>
                  <input
                    className={styles.priceInput}
                    value={priceOverride}
                    onChange={(event) => setPriceOverride(event.target.value)}
                    maxLength={40}
                    placeholder="例如：300 或 1200 起"
                    aria-label="顯示價格覆寫"
                  />
                </span>
                <span className={styles.fieldHint}>
                  只需填數字，NT$ 自動加上
                  {priceOverride.trim()
                    ? `；客人端將顯示「${
                        formattedPriceOverride ?? priceOverride.trim()
                      }」`
                    : selectedService?.priceLabel
                      ? `；留空時自動顯示 ${selectedService.priceLabel}`
                      : selectedService
                        ? "；此服務尚未設定價格，留空時不顯示價格"
                        : "；未指定服務且未填時不顯示價格"}
                </span>
              </label>
            </div>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>說明（選填）</span>
              <textarea
                className={styles.textarea}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={500}
                rows={3}
                placeholder="補充作品細節、適合族群或注意事項"
              />
            </label>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>
                標籤（用於客人端分類篩選）
              </span>
              <div
                className={styles.tagChipList}
                role="group"
                aria-label="作品標籤"
              >
                <div className={styles.tagChipGroup}>
                  <span className={styles.tagChipGroupLabel}>分類</span>
                  <div className={styles.tagChipWrap}>
                    {rootCategoryNames.map((tag) => (
                      <button
                        key={`root-${tag}`}
                        type="button"
                        className={
                          selectedTags.includes(tag)
                            ? styles.tagChipActive
                            : styles.tagChip
                        }
                        aria-pressed={selectedTags.includes(tag)}
                        onClick={() => toggleTag(tag)}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>
                <div className={styles.tagChipGroup}>
                  <span className={styles.tagChipGroupLabel}>自訂標籤</span>
                  {customTagList.length > 0 ? (
                    <div className={styles.tagChipWrap}>
                      {customTagList.map((tag) => (
                        <button
                          key={`custom-${tag}`}
                          type="button"
                          className={
                            selectedTags.includes(tag)
                              ? styles.tagChipActive
                              : styles.tagChip
                          }
                          aria-pressed={selectedTags.includes(tag)}
                          onClick={() => toggleTag(tag)}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <span className={styles.fieldHint}>
                      尚無自訂標籤，可在下方新增。
                    </span>
                  )}
                </div>
              </div>
              <div className={styles.tagAddRow}>
                <input
                  className={styles.input}
                  value={newTag}
                  onChange={(event) => setNewTag(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void handleAddCustomTag();
                    }
                  }}
                  maxLength={30}
                  placeholder="新增自訂標籤，例如：奶茶色"
                  aria-label="新增自訂標籤名稱"
                />
                <BusyButton
                  type="button"
                  className={styles.tagAddButton}
                  busy={tagPending}
                  disabled={
                    !newTag.trim() || pending || deleting || photosBusy
                  }
                  onClick={() => {
                    void handleAddCustomTag();
                  }}
                >
                  新增
                </BusyButton>
              </div>
              {tagError && (
                <p className={styles.inlineError} role="alert">
                  {tagError}
                </p>
              )}
              {tagNotice && (
                <p className={styles.inlineNotice} role="status">
                  {tagNotice}
                </p>
              )}
              <span className={styles.fieldHint}>
                標籤只用於客人端分類篩選，不會顯示在作品卡上；既有標籤若對不上選項，會保留為自訂標籤。
              </span>
            </div>
          </div>
        </section>

        <section className={styles.editCard}>
          <h2 className={styles.sectionTitle}>公開設定</h2>
          <div className={styles.switchList}>
            <div className={styles.switchRow}>
              <div className={styles.switchText}>
                <span className={styles.switchTitle}>客人已同意公開</span>
                <span className={styles.switchHint}>
                  未開啟時，作品不會顯示在客人端，也無法發布
                </span>
              </div>
              <label className={styles.switch}>
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setConsent(checked);
                    if (!checked) setIsPublished(false);
                  }}
                  aria-label="客人已同意公開"
                />
                <span className={styles.switchTrack} />
              </label>
            </div>

            <div className={styles.switchRow}>
              <div className={styles.switchText}>
                <span className={styles.switchTitle}>發布到客人首頁</span>
                <span className={styles.switchHint}>
                  {consent
                    ? "關閉後暫時從客人端隱藏，可隨時再開啟"
                    : "需先開啟「客人已同意公開」才能發布"}
                </span>
              </div>
              <label
                className={`${styles.switch} ${
                  !consent ? styles.switchDisabled : ""
                }`}
              >
                <input
                  type="checkbox"
                  checked={consent && isPublished}
                  disabled={!consent}
                  onChange={(event) => setIsPublished(event.target.checked)}
                  aria-label="發布到客人首頁"
                />
                <span className={styles.switchTrack} />
              </label>
            </div>
          </div>
        </section>

        <section className={styles.deleteBlock}>
          <BusyButton
            type="button"
            className={styles.deleteButton}
            busy={deleting}
            disabled={pending || photosBusy}
            onClick={handleDelete}
          >
            刪除此作品
          </BusyButton>
          <p className={styles.deleteHint}>
            刪除後照片與設定都會移除，無法復原。
          </p>
        </section>

        <div className={styles.saveBar}>
          <div className={styles.saveBarInner}>
            {error && (
              <p className={styles.formError} role="alert">
                {error}
              </p>
            )}
            <BusyButton
              type="submit"
              className={styles.saveButton}
              busy={pending}
              disabled={deleting || photosBusy}
            >
              儲存作品
            </BusyButton>
          </div>
        </div>
      </form>
    </>
  );
}
