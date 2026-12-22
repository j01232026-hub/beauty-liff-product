"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LineLoginButton } from "@/components/line-auth-provider";
import type {
  WallCategory,
  WallPortfolio,
  WallService,
  WallShop,
} from "@/lib/home-wall-data";
import type { ProductMode, PublicProduct } from "@/lib/products";
import { toggleFavoriteAction, type FavoriteItemType } from "./favorites-actions";
import CustomerAvatar from "./customer-avatar";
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
  const [headerHidden, setHeaderHidden] = useState(false);
  const [failedHeaderBgUrl, setFailedHeaderBgUrl] = useState<string | null>(
    null,
  );
  const showHeaderBg =
    Boolean(shop.headerBgImageUrl) &&
    failedHeaderBgUrl !== shop.headerBgImageUrl;

  // 智慧收放：往下滑超過門檻收起表頭與分類膠囊，往上滑超過門檻立刻彈回；頂部永遠顯示
  useEffect(() => {
    const HIDE_THRESHOLD = 16; // 小距離門檻，避免手指微動造成抖動
    const TOP_OFFSET = 8; // 距離頂部這段以內一律顯示
    let lastY = Math.max(0, window.scrollY);
    let accumulated = 0;
    let ticking = false;

    const update = () => {
      ticking = false;
      const y = Math.max(0, window.scrollY);
      const delta = y - lastY;
      lastY = y;

      if (y <= TOP_OFFSET) {
        accumulated = 0;
        setHeaderHidden(false);
        return;
      }

      if (Math.abs(delta) < 1) return;

      // 同方向累加、反向重新累計，避免交替微幅移動觸發切換
      if (
        (delta > 0 && accumulated >= 0) ||
        (delta < 0 && accumulated <= 0)
      ) {
        accumulated += delta;
      } else {
        accumulated = delta;
      }

      if (accumulated > HIDE_THRESHOLD) {
        accumulated = 0;
        setHeaderHidden(true);
      } else if (accumulated < -HIDE_THRESHOLD) {
        accumulated = 0;
        setHeaderHidden(false);
      }
    };

    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(update);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const showToast = (message: string) => {
    setToast(message);
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const toggleLike = async (
    key: string,
    persist?: { type: FavoriteItemType; id: string },
  ) => {
    const nextLiked = !liked[key];
    if (!customer || !persist) {
      setLiked((prev) => ({ ...prev, [key]: nextLiked }));
      if (!customer) showToast("登入 LINE 後即可永久收藏作品。");
      return;
    }
    if (favoritePending[key]) return;
    setLiked((prev) => ({ ...prev, [key]: nextLiked }));
    setFavoritePending((prev) => ({ ...prev, [key]: true }));
    try {
      const result = await toggleFavoriteAction(persist);
      if (!result.ok) {
        setLiked((prev) => ({ ...prev, [key]: !nextLiked }));
        showToast(result.error);
        return;
      }
      setLiked((prev) => ({ ...prev, [key]: result.liked }));
    } catch {
      setLiked((prev) => ({ ...prev, [key]: !nextLiked }));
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

  const firstChar = Array.from(shop.name.trim())[0] ?? "店";

  const handleSelectCategory = (categoryId: string) => {
    setActiveCategory(categoryId);
    setActiveTag(null);
  };

  const handleSelectTag = (tag: string) => {
    setActiveTag((current) => (current === tag ? null : tag));
  };

  return (
    <div className={styles.page}>
      <div
        className={`${styles.topBar} ${
          headerHidden ? styles.topBarHidden : ""
        }`}
      >
        <header
          className={`${styles.header} ${
            showHeaderBg ? styles.headerWithBg : ""
          }`}
        >
          {showHeaderBg && (
            <div className={styles.headerBgLayer} aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={shop.headerBgImageUrl}
                alt=""
                decoding="async"
                fetchPriority="high"
                className={styles.headerBgImage}
                onError={() => setFailedHeaderBgUrl(shop.headerBgImageUrl)}
              />
              <span className={styles.headerBgOverlay} />
            </div>
          )}
          <div className={styles.headerInner}>
            <div className={styles.brand}>
              {shop.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={shop.logoUrl}
                  alt={shop.name}
                  width={44}
                  height={44}
                  decoding="async"
                  className={styles.logoImage}
                />
              ) : (
                <span className={styles.logoBadge} aria-hidden="true">
                  {firstChar}
                </span>
              )}
              <div className={styles.brandText}>
                <p className={`${styles.brandName} ${styles.serif}`}>
                  {shop.name}
                </p>
                {shop.nameEn && (
                  <p className={styles.brandEn}>{shop.nameEn}</p>
                )}
              </div>
            </div>

            {customer ? (
              // 原生連結：確保每次進入都向伺服器取得最新資料
              <a
                href="/wallet"
                className={styles.accountLink}
                aria-label={`會員錢包，${customer.name || "會員"}`}
              >
                <CustomerAvatar
                  avatarUrl={customer.avatarUrl}
                  alt={customer.name || "會員頭像"}
                />
              </a>
            ) : (
              <LineLoginButton className={styles.headerLoginButton}>
                LINE 登入
              </LineLoginButton>
            )}
          </div>
        </header>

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
      </div>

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
                        loading="lazy"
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
                            loading="lazy"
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

      <nav className={styles.bottomNav} aria-label="主要導覽">
        {toast && (
          <p className={styles.toast} role="status">
            {toast}
          </p>
        )}
        <div className={styles.bottomNavInner}>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className={styles.navItemActive} aria-current="page">
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 10.5 12 3l9 7.5" />
              <path d="M5 9.5V21h14V9.5" />
            </svg>
            <span>首頁</span>
          </a>

          {productMode === "off" ? (
            <>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/services" className={styles.navItem}>
                <svg
                  viewBox="0 0 24 24"
                  width="22"
                  height="22"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 6h16M4 12h16M4 18h10" />
                </svg>
                <span>服務價目</span>
              </a>
            </>
          ) : (
            <>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/products" className={styles.navItem}>
                <svg
                  viewBox="0 0 24 24"
                  width="22"
                  height="22"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5.5 8.5h13l-.8 10.2a1.5 1.5 0 0 1-1.5 1.3H7.8a1.5 1.5 0 0 1-1.5-1.3L5.5 8.5Z" />
                  <path d="M9 8.5V7a3 3 0 0 1 6 0v1.5" />
                  <path d="M9.5 12.5h5" />
                </svg>
                <span>好物推薦</span>
              </a>
            </>
          )}

          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/services" className={styles.navCenter} aria-label="預約">
            <span className={styles.centerCircle}>
              <svg
                viewBox="0 0 24 24"
                width="24"
                height="24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="5" width="18" height="16" rx="2" />
                <path d="M3 10h18M8 3v4M16 3v4" />
              </svg>
            </span>
            <span>預約</span>
          </a>

          <a href="/my-bookings" className={styles.navItem}>
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" />
            </svg>
            <span>我的預約</span>
          </a>

          <a href="/wallet" className={styles.navItem}>
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="6" width="18" height="14" rx="2" />
              <path d="M3 10h18M16 15h2" />
            </svg>
            <span>會員錢包</span>
          </a>
        </div>
      </nav>
    </div>
  );
}
