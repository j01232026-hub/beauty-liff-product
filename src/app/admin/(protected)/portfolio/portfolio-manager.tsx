"use client";

import { useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  PORTFOLIO_ALLOWED_MIME_TYPES,
  compressPortfolioImage,
} from "./image-utils";
import { updatePortfolioItemAction, uploadPortfolioImageAction } from "./actions";
import type {
  PortfolioCategoryOption,
  PortfolioItemView,
  PortfolioServiceOption,
} from "./types";
import styles from "./portfolio.module.css";

type FilterKey = "all" | "published" | "unpublished" | `cat:${string}`;

export default function PortfolioManager({
  initialItems,
  services,
  categories,
  initialNotice,
}: {
  shopName: string;
  initialItems: PortfolioItemView[];
  services: PortfolioServiceOption[];
  categories: PortfolioCategoryOption[];
  initialNotice?: string | null;
}) {
  const [items, setItems] = useState<PortfolioItemView[]>(initialItems);
  const [activeFilter, setActiveFilter] = useState<FilterKey>("all");
  const [uploading, setUploading] = useState<{
    done: number;
    total: number;
    current: string;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null);
  const [error, setError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const toggleLockRef = useRef(false);

  const categoryById = useMemo(
    () => new Map(categories.map((category) => [category.id, category])),
    [categories],
  );
  const serviceById = useMemo(
    () => new Map(services.map((service) => [service.id, service])),
    [services],
  );
  const rootCategories = useMemo(
    () => categories.filter((category) => !category.parentId),
    [categories],
  );

  const resolveRootCategory = (item: PortfolioItemView) => {
    let current = item.categoryId
      ? categoryById.get(item.categoryId)
      : undefined;
    const seen = new Set<string>();
    while (current && current.parentId && !seen.has(current.id)) {
      seen.add(current.id);
      current = categoryById.get(current.parentId);
    }
    return current ?? null;
  };

  const rootCategoryIdFor = (item: PortfolioItemView): string | null => {
    const category = resolveRootCategory(item);
    if (category) return category.id;
    if (item.serviceId) {
      return serviceById.get(item.serviceId)?.rootCategoryId ?? null;
    }
    return null;
  };

  const cardSubtitle = (item: PortfolioItemView): string => {
    const categoryName =
      resolveRootCategory(item)?.name ||
      (item.serviceId
        ? serviceById.get(item.serviceId)?.rootCategoryName ?? ""
        : "") ||
      "未分類";
    const serviceName = item.serviceId
      ? serviceById.get(item.serviceId)?.name ?? ""
      : "";
    return `${categoryName}・${serviceName || "未指定服務"}`;
  };

  const isEffectivelyPublished = (item: PortfolioItemView) =>
    Boolean(item.consent && item.isPublished);

  const publishedCount = items.filter(isEffectivelyPublished).length;

  const filters: { key: FilterKey; label: string }[] = [
    { key: "all", label: "全部" },
    { key: "published", label: "已發布" },
    { key: "unpublished", label: "未發布" },
    ...rootCategories.map((category) => ({
      key: `cat:${category.id}` as FilterKey,
      label: category.name,
    })),
  ];

  const filteredItems = items.filter((item) => {
    if (activeFilter === "all") return true;
    if (activeFilter === "published") return isEffectivelyPublished(item);
    if (activeFilter === "unpublished") return !isEffectivelyPublished(item);
    const categoryId = activeFilter.slice(4);
    return rootCategoryIdFor(item) === categoryId;
  });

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
        if (!PORTFOLIO_ALLOWED_MIME_TYPES.includes(file.type)) {
          throw new Error("只支援 JPG、PNG、WebP 圖片");
        }
        const compressed = await compressPortfolioImage(file);
        const formData = new FormData();
        formData.append(
          "file",
          new File([compressed.blob], "portfolio.webp", { type: "image/webp" }),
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

  const handleTogglePublished = async (
    item: PortfolioItemView,
    nextPublished: boolean,
  ) => {
    if (toggleLockRef.current || uploading) return;
    if (nextPublished && !item.consent) {
      setError("請先開啟「客人已同意公開」才可發布作品。");
      return;
    }
    const previousItems = items;
    toggleLockRef.current = true;
    setTogglingId(item.id);
    setError(null);
    setNotice(null);
    setItems((prev) =>
      prev.map((entry) =>
        entry.id === item.id
          ? { ...entry, isPublished: nextPublished }
          : entry,
      ),
    );

    let result;
    try {
      result = await updatePortfolioItemAction({
        id: item.id,
        title: item.title,
        description: item.description,
        serviceId: item.serviceId,
        staffId: item.staffId,
        tags: item.tags,
        consent: item.consent,
        isPublished: nextPublished,
      });
    } catch {
      setItems(previousItems);
      setError("更新發布狀態失敗，請檢查網路後再試。");
      return;
    } finally {
      toggleLockRef.current = false;
      setTogglingId(null);
    }

    if (!result.ok) {
      setItems(previousItems);
      setError(result.error);
      return;
    }
    setItems((prev) =>
      prev.map((entry) =>
        entry.id === result.item.id ? result.item : entry,
      ),
    );
    setNotice(
      nextPublished ? "已發布到客人首頁" : "已從客人首頁隱藏",
    );
  };

  return (
    <>
      <header className={styles.listHeader}>
        <div className={styles.headerText}>
          <h1 className={styles.pageTitle}>作品牆</h1>
          <p className={styles.pageSubtitle}>
            共 {items.length} 件作品・已發布 {publishedCount} 件
          </p>
        </div>
        <label
          className={`${styles.primaryCapsule} ${
            uploading ? styles.capsuleDisabled : ""
          }`}
        >
          {uploading ? "上傳中…" : "＋ 新增作品"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className={styles.fileInput}
            onChange={handleFiles}
            disabled={Boolean(uploading)}
            aria-label="新增作品照片"
          />
        </label>
      </header>

      {uploading && (
        <p className={styles.progress} role="status">
          正在處理第 {uploading.done + 1}／{uploading.total} 張：
          {uploading.current}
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

      <div className={styles.filterRow} role="group" aria-label="作品篩選">
        {filters.map((filter) => {
          const active = activeFilter === filter.key;
          return (
            <button
              key={filter.key}
              type="button"
              className={`${styles.filterChip} ${
                active ? styles.filterChipActive : ""
              }`}
              aria-pressed={active}
              onClick={() => setActiveFilter(filter.key)}
            >
              {filter.label}
            </button>
          );
        })}
      </div>

      {items.length === 0 ? (
        <section className={styles.emptyState}>
          <p className={styles.emptyTitle}>還沒有作品</p>
          <p className={styles.emptyText}>
            點右上角「新增作品」上傳第一張照片，或使用下方「批次上傳照片」。上傳後請開啟「客人已同意公開」並發布，作品才會出現在客人首頁。
          </p>
        </section>
      ) : filteredItems.length === 0 ? (
        <section className={styles.emptyState}>
          <p className={styles.emptyTitle}>這個篩選還沒有作品</p>
          <p className={styles.emptyText}>
            換一個篩選條件，或上傳新的作品照片。
          </p>
        </section>
      ) : (
        <div className={styles.grid}>
          {filteredItems.map((item) => {
            const published = isEffectivelyPublished(item);
            const photosCount = Math.max(item.images.length, 1);
            const busy = togglingId === item.id;
            return (
              <article
                key={item.id}
                className={`${styles.card} ${
                  published ? "" : styles.cardMuted
                } ${busy ? styles.cardBusy : ""}`}
              >
                <a
                  href={`/admin/portfolio/${item.id}`}
                  className={styles.cardLink}
                  aria-label={`編輯作品 ${item.title || "未命名作品"}`}
                >
                  <span className={styles.cardImageWrap}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.imageUrl}
                      alt={item.title || "作品照片"}
                      loading="lazy"
                      decoding="async"
                      className={styles.cardImage}
                    />
                    <span className={styles.cardPhotoBadge}>
                      {photosCount} 張
                    </span>
                  </span>
                  <span className={styles.cardTitle}>
                    {item.title || "未命名作品"}
                  </span>
                  <span className={styles.cardMeta}>{cardSubtitle(item)}</span>
                </a>
                <div className={styles.cardFooter}>
                  <a
                    href={`/admin/portfolio/${item.id}`}
                    className={`${styles.cardStatusLink} ${
                      published ? styles.cardStatusPublished : ""
                    }`}
                  >
                    {published ? "已發布" : "未發布"}
                  </a>
                  <label
                    className={`${styles.switch} ${
                      !item.consent ? styles.switchDisabled : ""
                    }`}
                    title={
                      !item.consent
                        ? "請先進入作品開啟「客人已同意公開」"
                        : undefined
                    }
                  >
                    <input
                      type="checkbox"
                      checked={published}
                      disabled={!item.consent || togglingId !== null}
                      onChange={(event) =>
                        handleTogglePublished(item, event.target.checked)
                      }
                      aria-label={`${published ? "取消發布" : "發布"}作品 ${
                        item.title || "未命名作品"
                      }`}
                    />
                    <span className={styles.switchTrack} />
                  </label>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className={styles.batchArea}>
        <label
          className={`${styles.batchButton} ${
            uploading ? styles.batchButtonDisabled : ""
          }`}
        >
          {uploading ? "批次上傳中…" : "批次上傳照片"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className={styles.fileInput}
            onChange={handleFiles}
            disabled={Boolean(uploading)}
            aria-label="批次上傳作品照片（可多選）"
          />
        </label>
        <p className={styles.batchHint}>
          手機可一次多選照片，系統會自動壓縮至寬 1200px 以內、單張不超過
          2MB。上傳後請點進作品設定標題、對應服務與公開狀態。
        </p>
      </div>
    </>
  );
}
