"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CustomerBottomNav,
  CustomerHeader,
  useSmartHeader,
} from "@/components/customer-frame";
import type {
  WallCategory,
  WallPortfolio,
  WallService,
  WallShop,
} from "@/lib/home-wall-data";
import {
  runFavoriteSync,
  subscribeFavoriteCache,
  syncFavoriteToClientCache,
} from "@/lib/client-favorites-cache";
import {
  CLIENT_CACHE_KEYS,
  peekCachedData,
} from "@/lib/client-data-cache";
import type { ProductMode, PublicProduct } from "@/lib/products";
import { toggleFavoriteAction, type FavoriteItemType } from "./favorites-actions";
import styles from "./page.module.css";

const PORTFOLIO_PAGE_SIZE = 12;

type WallCustomer = {
  name: string;
  avatarUrl: string | null;
  needsPhone: boolean;
};

type HomeWallProps = {
  categories: WallCategory[];
  services: WallService[];
  portfolio: WallPortfolio[];
  initialPortfolioHasMore?: boolean;
  portfolioTagsByCategory?: Record<string, string[]>;
  products?: PublicProduct[];
  productMode?: ProductMode;
  shop: WallShop;
  customer?: WallCustomer | null;
  adminEntry?: boolean;
  initialFavoriteKeys?: string[];
};

type WallItem =
  | { key: string; type: "portfolio"; portfolio: WallPortfolio }
  | { key: string; type: "service"; service: WallService; height: number }
  | { key: string; type: "product"; product: PublicProduct }
  | { key: string; type: "promo" }
  | { key: string; type: "info" };

// 以固定循環高度模擬作品照片不同比例，之後接真實作品圖時可移除
const BLOCK_HEIGHTS = [128, 168, 104, 150, 184, 116];

// 兩欄等寬，以固定基準寬度估算卡片高度（不隨視窗寬度改變，避免 resize 時跳版）
const ESTIMATE_COLUMN_WIDTH = 160;
// 作品卡有內容才顯示特色／價格列；上下內距 12px、名稱列 24px、特色／價格列 20px、列距 4px
const PORTFOLIO_CARD_PADDING_Y = 12;
const PORTFOLIO_TITLE_ROW_HEIGHT = 24;
const PORTFOLIO_META_ROW_HEIGHT = 20;
const PORTFOLIO_ROW_GAP = 4;

function estimateWallItemHeight(item: WallItem): number {
  if (item.type === "portfolio") {
    const ratio =
      item.portfolio.width > 0
        ? item.portfolio.height / item.portfolio.width
        : 1;
    const imageHeight = ESTIMATE_COLUMN_WIDTH * ratio;
    const metaRows =
      (item.portfolio.feature ? 1 : 0) +
      (item.portfolio.priceLabel ? 1 : 0);
    let bodyHeight =
      PORTFOLIO_CARD_PADDING_Y * 2 + PORTFOLIO_TITLE_ROW_HEIGHT;
    if (metaRows > 0) {
      bodyHeight +=
        PORTFOLIO_ROW_GAP +
        metaRows * PORTFOLIO_META_ROW_HEIGHT +
        (metaRows - 1) * PORTFOLIO_ROW_GAP;
    }
    return imageHeight + bodyHeight;
  }
  if (item.type === "service") {
    return item.height + 104;
  }
  if (item.type === "product") {
    return 160 + 108;
  }
  if (item.type === "promo") {
    return 248;
  }
  return 236;
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20.5 4.7 13.6a4.6 4.6 0 0 1 6.5-6.5L12 7.9l.8-.8a4.6 4.6 0 0 1 6.5 6.5Z" />
    </svg>
  );
}

function HeartButton({
  liked,
  onToggle,
  label,
}: {
  liked: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className={styles.heartButton}
      aria-pressed={liked}
      aria-label={liked ? `取消收藏 ${label}` : `收藏 ${label}`}
      onClick={onToggle}
    >
      <HeartIcon filled={liked} />
    </button>
  );
}

export default function HomeWall({
  categories,
  services,
  portfolio,
  initialPortfolioHasMore = false,
  portfolioTagsByCategory = {},
  products = [],
  productMode = "inventory",
  shop,
  customer = null,
  adminEntry = false,
  initialFavoriteKeys = [],
}: HomeWallProps) {
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [portfolioItems, setPortfolioItems] =
    useState<WallPortfolio[]>(portfolio);
  const [portfolioHasMore, setPortfolioHasMore] = useState(
    initialPortfolioHasMore,
  );
  const [portfolioLoading, setPortfolioLoading] = useState(false);
  const [portfolioError, setPortfolioError] = useState<string | null>(null);
  const portfolioItemsRef = useRef<WallPortfolio[]>(portfolio);
  const portfolioHasMoreRef = useRef(initialPortfolioHasMore);
  const portfolioLoadingRef = useRef(false);
  const portfolioRequestSeqRef = useRef(0);
  const portfolioLoadedFilterKeyRef = useRef("all");
  const portfolioFilterRef = useRef<{ category: string; tag: string | null }>({
    category: "all",
    tag: null,
  });
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const didInitFilterRef = useRef(false);
  const [liked, setLiked] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const key of initialFavoriteKeys) initial[key] = true;
    return initial;
  });
  const [toast, setToast] = useState<string | null>(null);
  const [favoritePending, setFavoritePending] = useState<Record<string, boolean>>({});
  const headerHidden = useSmartHeader();

  const showToast = (message: string) => {
    setToast(message);
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 會員中心取消收藏或回首頁重新顯示時，同步目前畫面愛心狀態
  useEffect(() => {
    const applyCachedFavorites = () => {
      const cached = peekCachedData<{ favoriteKeys?: unknown }>(
        CLIENT_CACHE_KEYS.homeMe,
      );
      if (!cached || !Array.isArray(cached.favoriteKeys)) return;
      const favoriteKeys = new Set(
        cached.favoriteKeys.filter((key): key is string => typeof key === "string"),
      );
      setLiked((prev) => {
        const next = { ...prev };
        for (const key of Object.keys(next)) {
          if (
            (key.startsWith("portfolio-") || key.startsWith("service-")) &&
            !favoriteKeys.has(key)
          ) {
            next[key] = false;
          }
        }
        for (const key of favoriteKeys) next[key] = true;
        return next;
      });
    };
    const timer = window.setTimeout(applyCachedFavorites, 0);
    const unsubscribe = subscribeFavoriteCache(applyCachedFavorites);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  const toggleLike = async (
    key: string,
    persist?: {
      type: FavoriteItemType;
      id: string;
      portfolio?: WallPortfolio | null;
    },
  ) => {
    const nextLiked = !liked[key];
    if (!customer || !persist) {
      setLiked((prev) => ({ ...prev, [key]: nextLiked }));
      if (!customer) showToast("登入 LINE 後即可永久收藏作品。");
      return;
    }
    if (favoritePending[key]) return;
    setLiked((prev) => ({ ...prev, [key]: nextLiked }));
    syncFavoriteToClientCache({
      liked: nextLiked,
      type: persist.type,
      id: persist.id,
      portfolio: persist.portfolio ?? null,
    });
    setFavoritePending((prev) => ({ ...prev, [key]: true }));
    try {
      const result = await runFavoriteSync(() =>
        toggleFavoriteAction({
          type: persist.type,
          id: persist.id,
        }),
      );
      if (!result.ok) {
        setLiked((prev) => ({ ...prev, [key]: !nextLiked }));
        syncFavoriteToClientCache({
          liked: !nextLiked,
          type: persist.type,
          id: persist.id,
          portfolio: persist.portfolio ?? null,
        });
        showToast(result.error);
        return;
      }
      setLiked((prev) => ({ ...prev, [key]: result.liked }));
      syncFavoriteToClientCache({
        liked: result.liked,
        type: persist.type,
        id: persist.id,
        portfolio: persist.portfolio ?? null,
      });
    } catch {
      setLiked((prev) => ({ ...prev, [key]: !nextLiked }));
      syncFavoriteToClientCache({
        liked: !nextLiked,
        type: persist.type,
        id: persist.id,
        portfolio: persist.portfolio ?? null,
      });
      showToast("收藏操作失敗，請稍後再試。");
    } finally {
      setFavoritePending((prev) => ({ ...prev, [key]: false }));
    }
  };

  const mainCategories = useMemo(
    () => categories.filter((category) => category.kind === "category"),
    [categories],
  );
  const activeCategoryEntry = mainCategories.find(
    (category) => category.id === activeCategory,
  );
  const activeCategoryId = activeCategoryEntry?.id ?? "all";
  const categoryTags =
    activeCategoryId === "all"
      ? []
      : (portfolioTagsByCategory[activeCategoryId] ?? []);
  const activeTagForQuery =
    activeTag && categoryTags.includes(activeTag) ? activeTag : null;
  const activeFilterKey =
    activeCategoryId === "all"
      ? "all"
      : `category:${activeCategoryId}|tag:${activeTagForQuery ?? ""}`;
  const showTagRow = activeCategoryId !== "all" && categoryTags.length > 0;

  const loadPortfolioPage = useCallback(
    async (
      categoryId: string,
      tagName: string | null,
      filterKey: string,
      offset: number,
      append: boolean,
    ) => {
      const seq = portfolioRequestSeqRef.current + 1;
      portfolioRequestSeqRef.current = seq;
      portfolioLoadingRef.current = true;
      setPortfolioLoading(true);
      setPortfolioError(null);

      try {
        const params = new URLSearchParams({
          offset: String(offset),
          limit: String(PORTFOLIO_PAGE_SIZE),
        });
        if (categoryId !== "all") params.set("category", categoryId);
        if (tagName) params.set("tag", tagName);
        const response = await fetch(
          `/api/home-portfolio?${params.toString()}`,
          { cache: "no-store" },
        );
        const data = (await response.json()) as {
          items?: WallPortfolio[];
          hasMore?: boolean;
          error?: string;
        };
        if (!response.ok || !Array.isArray(data.items)) {
          throw new Error(data.error || "目前無法載入作品");
        }
        if (seq !== portfolioRequestSeqRef.current) return;

        if (append) {
          setPortfolioItems((prev) => {
            const existing = new Set(prev.map((item) => item.id));
            const next = [
              ...prev,
              ...data.items!.filter((item) => !existing.has(item.id)),
            ];
            portfolioItemsRef.current = next;
            return next;
          });
        } else {
          const next = data.items;
          portfolioItemsRef.current = next;
          setPortfolioItems(next);
        }
        const nextHasMore = Boolean(data.hasMore);
        portfolioHasMoreRef.current = nextHasMore;
        setPortfolioHasMore(nextHasMore);
        portfolioLoadedFilterKeyRef.current = filterKey;
      } catch (error) {
        if (seq !== portfolioRequestSeqRef.current) return;
        setPortfolioError(
          error instanceof Error && error.message
            ? error.message
            : "目前無法載入作品，請稍後再試。",
        );
      } finally {
        if (seq === portfolioRequestSeqRef.current) {
          portfolioLoadingRef.current = false;
          setPortfolioLoading(false);
        }
      }
    },
    [],
  );

  // 分類／子標籤切換時重新抓第一頁作品，篩選結果由伺服器分頁維持正確
  useEffect(() => {
    if (!didInitFilterRef.current) {
      didInitFilterRef.current = true;
      portfolioFilterRef.current = {
        category: activeCategoryId,
        tag: activeTagForQuery,
      };
      return;
    }
    if (activeFilterKey === portfolioLoadedFilterKeyRef.current) return;
    portfolioFilterRef.current = {
      category: activeCategoryId,
      tag: activeTagForQuery,
    };
    void loadPortfolioPage(
      activeCategoryId,
      activeTagForQuery,
      activeFilterKey,
      0,
      false,
    );
  }, [
    activeCategoryId,
    activeTagForQuery,
    activeFilterKey,
    loadPortfolioPage,
  ]);

  // 滾動接近作品牆底部時載入下一頁作品
  useEffect(() => {
    const node = loadMoreSentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (portfolioLoadingRef.current || !portfolioHasMoreRef.current) return;
        const current = portfolioFilterRef.current;
        void loadPortfolioPage(
          current.category,
          current.tag,
          portfolioLoadedFilterKeyRef.current,
          portfolioItemsRef.current.length,
          true,
        );
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [loadPortfolioPage, portfolioHasMore, activeFilterKey]);

  const visibleServices = useMemo(
    () =>
      activeCategoryId === "all"
        ? services
        : services.filter((service) => service.rootId === activeCategoryId),
    [services, activeCategoryId],
  );

  const visiblePortfolio = useMemo(() => {
    if (activeCategoryId === "all") return portfolioItems;
    return portfolioItems.filter(
      (item) =>
        item.rootId === activeCategoryId &&
        (!activeTagForQuery || item.tags.includes(activeTagForQuery)),
    );
  }, [portfolioItems, activeCategoryId, activeTagForQuery]);

  const items = useMemo<WallItem[]>(() => {
    const list: WallItem[] = [];
    let insertCount = 0;
    let serviceIndex = 0;
    let productIndex = 0;
    let sinceProduct = 0;
    const productGaps = [6, 7, 8];

    const entries: WallItem[] = [
      ...visiblePortfolio.map(
        (item): WallItem => ({
          key: `portfolio-${item.id}`,
          type: "portfolio",
          portfolio: item,
        }),
      ),
      ...visibleServices.map((service): WallItem => {
        const entry: WallItem = {
          key: `service-${service.id}`,
          type: "service",
          service,
          height: BLOCK_HEIGHTS[serviceIndex % BLOCK_HEIGHTS.length],
        };
        serviceIndex += 1;
        return entry;
      }),
    ];

    entries.forEach((entry, index) => {
      list.push(entry);
      sinceProduct += 1;

      // 商品模式開啟時約每 6–8 張卡片穿插 1 張商品卡（循環使用商品清單）
      if (products.length > 0) {
        const gap = productGaps[productIndex % productGaps.length];
        if (sinceProduct >= gap) {
          const product = products[productIndex % products.length];
          list.push({
            key: `product-${product.id}-${productIndex}`,
            type: "product",
            product,
          });
          productIndex += 1;
          sinceProduct = 0;
          return;
        }
      }

      // 每 6 張卡片穿插 1 張插入卡（優惠活動、店家資訊交替）
      if ((index + 1) % 6 === 0) {
        list.push({
          key: `insert-${insertCount}`,
          type: insertCount % 2 === 0 ? "promo" : "info",
        });
        insertCount += 1;
      }
    });

    return list;
  }, [visiblePortfolio, visibleServices, products]);

  // 左右交錯分配：每張卡片（作品、服務、插入卡）依序放入目前估算較矮的那一欄
  const columns = useMemo(() => {
    const left: WallItem[] = [];
    const right: WallItem[] = [];
    let leftHeight = 0;
    let rightHeight = 0;

    for (const item of items) {
      const estimated = estimateWallItemHeight(item);
      if (leftHeight <= rightHeight) {
        left.push(item);
        leftHeight += estimated;
      } else {
        right.push(item);
        rightHeight += estimated;
      }
    }

    return { left, right };
  }, [items]);

  // 首屏卡片圖片優先載入（eager + high），下方卡片才延遲載入
  const priorityKeys = useMemo(
    () => new Set(items.slice(0, 6).map((item) => item.key)),
    [items],
  );

  const handleSelectCategory = (categoryId: string) => {
    setActiveCategory(categoryId);
    setActiveTag(null);
  };

  const handleSelectTag = (tag: string) => {
    setActiveTag((current) => (current === tag ? null : tag));
  };

  return (
    <div className={styles.page}>
      <CustomerHeader
        shop={shop}
        customer={customer}
        adminEntry={adminEntry}
        hidden={headerHidden}
      >
        <div className={styles.pills} role="group" aria-label="分類篩選">
          <button
            type="button"
            aria-pressed={activeCategoryId === "all"}
            className={
              activeCategoryId === "all" ? styles.pillActive : styles.pill
            }
            onClick={() => handleSelectCategory("all")}
          >
            全部
          </button>
          {mainCategories.map((category) => (
            <button
              key={category.id}
              type="button"
              aria-pressed={activeCategoryId === category.id}
              className={
                activeCategoryId === category.id
                  ? styles.pillActive
                  : styles.pill
              }
              onClick={() => handleSelectCategory(category.id)}
            >
              {category.name}
            </button>
          ))}
        </div>
        {showTagRow && (
          <div
            className={styles.tagPills}
            role="group"
            aria-label="作品標籤篩選"
          >
            {categoryTags.map((tag) => (
              <button
                key={tag}
                type="button"
                aria-pressed={activeTag === tag}
                className={
                  activeTag === tag ? styles.tagPillActive : styles.tagPill
                }
                onClick={() => handleSelectTag(tag)}
              >
                {tag}
              </button>
            ))}
          </div>
        )}
      </CustomerHeader>

      <main
        className={`${styles.main} ${showTagRow ? styles.mainWithTags : ""}`}
      >
        {items.length === 0 && !portfolioLoading ? (
          <p className={styles.emptyWall}>此分類目前沒有可顯示的作品或服務。</p>
        ) : items.length > 0 ? (
          <section className={styles.masonry} aria-label="服務作品牆">
            {[columns.left, columns.right].map((column, columnIndex) => (
              <div
                key={columnIndex === 0 ? "left" : "right"}
                className={styles.masonryColumn}
              >
                {column.map((item) => {
              if (item.type === "portfolio") {
                const { portfolio: work } = item;
                return (
                  <article
                    key={item.key}
                    className={`${styles.card} ${styles.portfolioCard}`}
                  >
                    <a
                      href={`/portfolio/${work.id}`}
                      className={styles.cardLink}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={work.imageUrl}
                        alt={work.title || "作品照片"}
                        width={work.width}
                        height={work.height}
                        loading={
                          priorityKeys.has(item.key) ? "eager" : "lazy"
                        }
                        fetchPriority={
                          priorityKeys.has(item.key) ? "high" : undefined
                        }
                        decoding="async"
                        className={styles.portfolioImage}
                        style={{
                          aspectRatio: `${work.width} / ${work.height}`,
                        }}
                      />
                    </a>
                    <div className={styles.portfolioBody}>
                      <div className={styles.portfolioHead}>
                        <a
                          href={`/portfolio/${work.id}`}
                          className={styles.portfolioTitleLink}
                        >
                          <h2
                            className={styles.cardName}
                            aria-hidden={!work.title}
                          >
                            {work.title || ""}
                          </h2>
                        </a>
                        <HeartButton
                          liked={Boolean(liked[item.key])}
                          onToggle={() =>
                            void toggleLike(item.key, {
                              type: "portfolio",
                              id: work.id,
                              portfolio: work,
                            })
                          }
                          label={work.title || "作品"}
                        />
                      </div>
                      {(work.feature || work.priceLabel) && (
                        <a
                          href={`/portfolio/${work.id}`}
                          className={styles.portfolioMetaLink}
                        >
                          {work.feature && (
                            <p className={styles.portfolioFeature}>
                              {work.feature}
                            </p>
                          )}
                          {work.priceLabel && (
                            <span className={styles.portfolioPrice}>
                              {work.priceLabel}
                            </span>
                          )}
                        </a>
                      )}
                    </div>
                  </article>
                );
              }

              if (item.type === "service") {
                const { service } = item;
                const colorVar = `var(--cat-${(service.rootIndex % 5) + 1})`;
                return (
                  <article key={item.key} className={styles.card}>
                    <a
                      href={`/services/item/${service.id}`}
                      className={styles.cardLink}
                    >
                      <div
                        className={styles.serviceBlock}
                        style={{ background: colorVar, height: item.height }}
                        aria-hidden="true"
                      />
                      <div className={styles.cardBody}>
                        <h2 className={styles.cardName}>{service.name}</h2>
                        <p className={styles.cardPath}>
                          {service.categoryPath}
                        </p>
                        <p className={styles.cardPrice}>
                          {service.priceLabel}
                        </p>
                      </div>
                    </a>
                    <HeartButton
                      liked={Boolean(liked[item.key])}
                      onToggle={() =>
                        void toggleLike(item.key, {
                          type: "service",
                          id: service.id,
                        })
                      }
                      label={service.name}
                    />
                  </article>
                );
              }

              if (item.type === "product") {
                const { product } = item;
                return (
                  <article
                    key={item.key}
                    className={`${styles.card} ${styles.productCard}`}
                  >
                    <a
                      href={`/products/${product.id}`}
                      className={styles.cardLink}
                    >
                      <div className={styles.productMedia}>
                        {product.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            width={1200}
                            height={1200}
                            loading={
                              priorityKeys.has(item.key) ? "eager" : "lazy"
                            }
                            fetchPriority={
                              priorityKeys.has(item.key) ? "high" : undefined
                            }
                            decoding="async"
                            className={styles.productImage}
                          />
                        ) : (
                          <span
                            className={styles.productPlaceholder}
                            style={{ background: "var(--cat-1)" }}
                            aria-hidden="true"
                          >
                            {Array.from(product.name.trim())[0] ?? "商"}
                          </span>
                        )}
                        <span className={styles.productTag}>商品</span>
                      </div>
                      <div className={styles.productBody}>
                        <h2 className={styles.cardName}>{product.name}</h2>
                        <div className={styles.productPriceRow}>
                          <span className={styles.productPrice}>
                            NT$ {product.price.toLocaleString("zh-TW")}
                          </span>
                          {product.stockStatus === "sold_out" && (
                            <span className={styles.productSoldOut}>已售完</span>
                          )}
                          {product.stockStatus === "low" && (
                            <span className={styles.productLowStock}>剩少量</span>
                          )}
                        </div>
                      </div>
                    </a>
                  </article>
                );
              }

              if (item.type === "promo") {
                return (
                  <article
                    key={item.key}
                    className={`${styles.card} ${styles.promoCard}`}
                  >
                    <div className={styles.promoBody}>
                      <p className={styles.promoEyebrow}>優惠活動</p>
                      <h2 className={`${styles.promoTitle} ${styles.serif}`}>
                        儲值回饋活動
                      </h2>
                      <p className={styles.promoText}>
                        儲值 NT$ 5,000 贈 NT$ 500；儲值 NT$ 10,000 贈 NT$
                        1,200。
                      </p>
                      <p className={styles.promoNote}>
                        活動內容之後由後台設定，此為示意。
                      </p>
                    </div>
                    <HeartButton
                      liked={Boolean(liked[item.key])}
                      onToggle={() => void toggleLike(item.key)}
                      label="儲值回饋活動"
                    />
                  </article>
                );
              }

              return (
                <article
                  key={item.key}
                  className={`${styles.card} ${styles.infoCard}`}
                >
                  <div className={styles.infoBody}>
                    <p className={styles.infoEyebrow}>店家資訊</p>
                    {shop.hours && (
                      <div className={styles.infoRow}>
                        <span className={styles.infoLabel}>營業時間</span>
                        <span className={styles.infoValue}>{shop.hours}</span>
                      </div>
                    )}
                    {shop.address && (
                      <div className={styles.infoRow}>
                        <span className={styles.infoLabel}>地址</span>
                        <span className={styles.infoValue}>
                          {shop.address}
                        </span>
                      </div>
                    )}
                    {shop.phone && (
                      <div className={styles.infoRow}>
                        <span className={styles.infoLabel}>電話</span>
                        <span className={styles.infoValue}>{shop.phone}</span>
                      </div>
                    )}
                  </div>
                  <HeartButton
                    liked={Boolean(liked[item.key])}
                    onToggle={() => void toggleLike(item.key)}
                    label="店家資訊"
                  />
                </article>
              );
                })}
              </div>
            ))}
          </section>
        ) : null}
        {portfolioError && (
          <div className={styles.loadMoreError} role="status">
            <p>{portfolioError}</p>
            <button
              type="button"
              className={styles.loadMoreRetry}
              onClick={() => {
                const replace =
                  portfolioLoadedFilterKeyRef.current !== activeFilterKey ||
                  portfolioItemsRef.current.length === 0;
                void loadPortfolioPage(
                  activeCategoryId,
                  activeTagForQuery,
                  activeFilterKey,
                  replace ? 0 : portfolioItemsRef.current.length,
                  !replace,
                );
              }}
            >
              重試
            </button>
          </div>
        )}
        {portfolioLoading && (
          <p className={styles.loadMoreStatus} role="status">
            載入更多作品中…
          </p>
        )}
        <div
          ref={loadMoreSentinelRef}
          className={styles.loadMoreSentinel}
          aria-hidden="true"
        />
      </main>

      <CustomerBottomNav
        active="home"
        productMode={productMode}
        toast={toast}
      />
    </div>
  );
}
