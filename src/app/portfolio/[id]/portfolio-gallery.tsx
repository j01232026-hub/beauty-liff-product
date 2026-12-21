"use client";

import { useRef, useState, type UIEvent } from "react";
import type { PortfolioImage } from "@/lib/portfolio";
import styles from "../portfolio.module.css";

// 作品頁相簿：代表圖排第一張；高度固定以代表圖比例為準，其餘照片 object-fit cover，
// 左右滑動使用 scroll-snap，避免切換時版面跳動。
export default function PortfolioGallery({
  images,
  coverIndex,
  title,
}: {
  images: PortfolioImage[];
  coverIndex: number;
  title: string;
}) {
  const safeImages = images.length > 0 ? images : [];
  const cover =
    safeImages[Math.min(Math.max(coverIndex, 0), safeImages.length - 1)] ??
    safeImages[0];
  const orderedImages =
    safeImages.length > 0 && cover
      ? [
          cover,
          ...safeImages.filter((image, index) => index !== coverIndex),
        ]
      : [];
  const [active, setActive] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);

  if (!cover || orderedImages.length === 0) return null;

  if (orderedImages.length === 1) {
    const only = orderedImages[0];
    return (
      <div
        className={styles.singleImageWrap}
        style={{ aspectRatio: `${cover.width} / ${cover.height}` }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={only.url}
          alt={title || "作品照片"}
          width={only.width}
          height={only.height}
          decoding="async"
          className={styles.image}
        />
      </div>
    );
  }

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (!el.clientWidth) return;
    const index = Math.max(
      0,
      Math.min(
        orderedImages.length - 1,
        Math.round(el.scrollLeft / el.clientWidth),
      ),
    );
    setActive(index);
  };

  const goTo = (index: number) => {
    const el = trackRef.current;
    setActive(index);
    if (!el) return;
    // 直接指定 scrollLeft 搭配 CSS scroll-snap，點圓點可穩定跳轉（部分環境平滑捲動會失效）
    el.scrollLeft = index * el.clientWidth;
  };

  return (
    <div className={styles.gallerySection}>
      <div
        ref={trackRef}
        className={styles.galleryTrack}
        style={{ aspectRatio: `${cover.width} / ${cover.height}` }}
        onScroll={handleScroll}
        role="region"
        aria-roledescription="carousel"
        aria-label="作品照片輪播"
        tabIndex={0}
      >
        {orderedImages.map((image, index) => (
          <div
            key={`${image.url}-${index}`}
            className={styles.gallerySlide}
            aria-label={`第 ${index + 1} 張，共 ${orderedImages.length} 張`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={image.url}
              alt={
                title
                  ? `${title}（第 ${index + 1} 張）`
                  : `作品照片 ${index + 1}`
              }
              width={image.width}
              height={image.height}
              loading={index === 0 ? "eager" : "lazy"}
              decoding="async"
              draggable={false}
              className={styles.galleryImage}
            />
          </div>
        ))}
      </div>
      <div
        className={styles.dots}
        role="tablist"
        aria-label="選擇作品照片"
      >
        {orderedImages.map((image, index) => (
          <button
            key={`${image.url}-dot-${index}`}
            type="button"
            role="tab"
            aria-selected={index === active}
            aria-label={`第 ${index + 1} 張照片`}
            className={styles.dotButton}
            onClick={() => goTo(index)}
          >
            <span
              className={`${styles.dot} ${
                index === active ? styles.dotActive : ""
              }`}
              aria-hidden="true"
            />
          </button>
        ))}
      </div>
    </div>
  );
}
