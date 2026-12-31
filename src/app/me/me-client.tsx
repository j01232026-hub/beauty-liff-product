"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import CustomerFrame from "@/components/customer-frame";
import { LineLoginButton } from "@/components/line-auth-provider";
import { toggleFavoriteAction } from "@/app/favorites-actions";
import type { MyBookingItem } from "@/app/my-bookings/actions";
import {
  CLIENT_CACHE_KEYS,
  fetchJsonWithCache,
  peekCachedData,
} from "@/lib/client-data-cache";
import {
  runFavoriteSync,
  subscribeFavoriteCache,
  syncFavoriteToClientCache,
  waitForClientFavoriteSync,
} from "@/lib/client-favorites-cache";
import type { WallPortfolio } from "@/lib/home-wall-data";
import type { NotifyPrefs } from "@/lib/notify-prefs";
import {
  ENTITLEMENT_KIND_LABELS,
  ENTITLEMENT_STATUS_LABELS,
  WALLET_ACCOUNT_LABELS,
  WALLET_LEDGER_KIND_LABELS,
  formatLedgerChange,
  formatWalletAmount,
  type EntitlementKind,
  type EntitlementStatus,
  type WalletAccount,
  type WalletBalances,
  type WalletLedgerKind,
} from "@/lib/wallet";
import pageStyles from "../page.module.css";
import MeBookings from "./me-bookings";
import MeSettings from "./me-settings";
import styles from "./me.module.css";

type WalletResult =
  | { ok: true; balances: WalletBalances }
  | { ok: false; error: string };

type LedgerRow = {
  id: string;
  account: WalletAccount;
  change_amount: number;
  balance_after: number;
  kind: WalletLedgerKind;
  note: string | null;
  created_at: string;
};

type EntitlementRow = {
  id: string;
  title: string;
  kind: EntitlementKind;
  expires_at: string;
  status: EntitlementStatus;
};

type ShopInfo = {
  name: string;
  nameEn: string | null;
  logoUrl: string | null;
  headerBgImageUrl: string | null;
};

type MePayload =
  | {
      loggedIn: false;
      lineLoginEnabled: boolean;
      shop: ShopInfo | null;
    }
  | {
      loggedIn: true;
      lineLoginEnabled: boolean;
      shop: ShopInfo | null;
      customer: {
        name: string;
        lineDisplayName: string | null;
        linePictureUrl: string | null;
        phone: string | null;
        email: string | null;
        lineBound: boolean;
        notifyPrefs: NotifyPrefs;
      };
      counts: { bookings: number; favorites: number; benefits: number };
      walletResult: WalletResult | null;
      favorites: WallPortfolio[];
      bookings: MyBookingItem[];
      entitlements: EntitlementRow[];
      ledger: LedgerRow[];
      ledgerError: string | null;
    };

type TabKey = "favorites" | "bookings" | "benefits" | "settings" | "wallet";

const MAIN_TABS: { key: Exclude<TabKey, "wallet">; label: string }[] = [
  { key: "favorites", label: "收藏" },
  { key: "bookings", label: "預約" },
  { key: "benefits", label: "權益" },
  { key: "settings", label: "設定" },
];

function isTabKey(value: string | null): value is TabKey {
  return (
    value === "favorites" ||
    value === "bookings" ||
    value === "benefits" ||
    value === "settings" ||
    value === "wallet"
  );
}

function formatLedgerTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function splitFavorites(items: WallPortfolio[]) {
  const left: WallPortfolio[] = [];
  const right: WallPortfolio[] = [];
  let leftHeight = 0;
  let rightHeight = 0;
  for (const item of items) {
    const ratio = item.width > 0 && item.height > 0 ? item.height / item.width : 1;
    const estimate = ratio + 0.34;
    if (leftHeight <= rightHeight) {
      left.push(item);
      leftHeight += estimate;
    } else {
      right.push(item);
      rightHeight += estimate;
    }
  }
  return { left, right };
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8Z" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function HeroBackground({
  imageUrl,
  fallbackClass,
}: {
  imageUrl: string | null;
  fallbackClass?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!imageUrl || failedUrl === imageUrl) {
    return <div className={`${styles.heroOverlay} ${fallbackClass ?? ""}`} />;
  }
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className={styles.heroBg}
        src={imageUrl}
        alt=""
        width={1500}
        height={375}
        loading="eager"
        fetchPriority="high"
        decoding="async"
        aria-hidden="true"
        onError={() => setFailedUrl(imageUrl)}
      />
      <div className={styles.heroOverlay} />
    </>
  );
}

function LoadingShell() {
  return (
    <CustomerFrame active="wallet">
      <div className={styles.page} aria-busy="true">
        <section className={`${styles.hero} ${styles.heroLoading}`}>
          <div className={styles.heroOverlay} />
          <div className={styles.heroInner}>
            <div className={styles.identity}>
              <span className={`${styles.avatar} ${styles.skeletonLight}`} />
              <div className={styles.identityText}>
                <span className={`${styles.skeletonLight} ${styles.skeletonName}`} />
                <span className={`${styles.skeletonLight} ${styles.skeletonPill}`} />
              </div>
            </div>
            <div className={styles.stats}>
              {[0, 1, 2].map((item) => (
                <span key={item} className={`${styles.skeletonLight} ${styles.skeletonStat}`} />
              ))}
            </div>
            <span className={`${styles.skeletonLight} ${styles.skeletonWallet}`} />
            <div className={styles.quickGrid}>
              <span className={`${styles.skeletonCard} ${styles.skeletonLight}`} />
              <span className={`${styles.skeletonCard} ${styles.skeletonLight}`} />
            </div>
          </div>
        </section>
        <div className={styles.tabs} role="tablist" aria-label="會員中心載入中">
          {MAIN_TABS.map((tab) => (
            <span key={tab.key} className={`${styles.skeletonTab} ${styles.skeletonLight}`} />
          ))}
        </div>
        <div className={pageStyles.masonry} aria-hidden="true">
          {[0, 1].map((column) => (
            <div key={column} className={pageStyles.masonryColumn}>
              {[0, 1].map((row) => (
                <div key={row} className={styles.skeletonWorkCard}>
                  <span className={styles.skeletonWorkImage} />
                  <span className={styles.skeletonWorkLine} />
                  <span className={styles.skeletonWorkLineShort} />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </CustomerFrame>
  );
}

function GuestView({
  payload,
  onRetry,
}: {
  payload: Extract<MePayload, { loggedIn: false }>;
  onRetry: () => void;
}) {
  const shopName = payload.shop?.name || "會員中心";
  return (
    <CustomerFrame active="wallet">
      <div className={styles.page}>
        <section className={styles.hero}>
          <HeroBackground imageUrl={payload.shop?.headerBgImageUrl ?? null} />
          <div className={styles.heroInner}>
            <p className={styles.guestEyebrow}>會員中心</p>
            <h1 className={`${styles.guestShopName} ${styles.serif}`}>{shopName}</h1>
            {payload.shop?.nameEn && (
              <p className={styles.guestShopEn}>{payload.shop.nameEn}</p>
            )}
            <p className={styles.guestLead}>
              登入後可查看收藏作品、預約紀錄、售後權益與錢包。
            </p>
            <LineLoginButton className={styles.loginButton}>
              LINE 登入
            </LineLoginButton>
          </div>
        </section>

        <section className={styles.guestGuide}>
          <h2 className={styles.guestGuideTitle}>
            登入後可看收藏與預約
          </h2>
          <p className={styles.guestGuideText}>
            使用 LINE 登入即可同步你的收藏、即將到來的預約與售後權益。
          </p>
          <div className={styles.guideList}>
            <div className={styles.guideRow}>
              <span className={styles.guideIcon} aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8Z" />
                </svg>
              </span>
              <div>
                <p className={styles.guideLabel}>收藏作品</p>
                <p className={styles.guideDesc}>喜歡的作品一鍵收藏，隨時回來查看。</p>
              </div>
            </div>
            <div className={styles.guideRow}>
              <span className={styles.guideIcon} aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="5" width="18" height="16" rx="3" />
                  <path d="M3 10h18M8 3v4M16 3v4" />
                </svg>
              </span>
              <div>
                <p className={styles.guideLabel}>我的預約</p>
                <p className={styles.guideDesc}>查看即將到來與歷史預約，可線上改期或取消。</p>
              </div>
            </div>
            <div className={styles.guideRow}>
              <span className={styles.guideIcon} aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3l2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 16.5 6.8 19.3l1-5.9L3.5 9.2l5.9-.9L12 3Z" />
                </svg>
              </span>
              <div>
                <p className={styles.guideLabel}>售後權益</p>
                <p className={styles.guideDesc}>查看免費補色、半價補色等權益與到期日。</p>
              </div>
            </div>
          </div>
          <div className={styles.guestActions}>
            <a href="/my-bookings" className={styles.guestSecondaryLink}>
              改用手機查詢預約
            </a>
          </div>
        </section>
        {!payload.lineLoginEnabled && (
          <div className={styles.guestNotice}>
            <p>LINE 登入尚未設定，可先使用手機號碼查詢預約。</p>
            <button type="button" className={styles.retryButton} onClick={onRetry}>
              重新整理
            </button>
          </div>
        )}
      </div>
    </CustomerFrame>
  );
}

export default function MeClient() {
  const [payload, setPayload] = useState<MePayload | null>(() =>
    peekCachedData<MePayload>(CLIENT_CACHE_KEYS.meCenter),
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [activeTab, setActiveTab] = useState<TabKey>("favorites");
  const [avatarFailedUrl, setAvatarFailedUrl] = useState<string | null>(null);
  const [favoritePending, setFavoritePending] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const cached = peekCachedData<MePayload>(CLIENT_CACHE_KEYS.meCenter);
    void waitForClientFavoriteSync()
      .then(() =>
        fetchJsonWithCache<MePayload>(
          CLIENT_CACHE_KEYS.meCenter,
          "/api/me-center",
          { maxAgeMs: 0, force: reloadKey > 0 },
        ),
      )
      .then((data) => {
        if (cancelled) return;
        setLoadError(null);
        setPayload(data);
      })
      .catch(() => {
        if (!cancelled && !cached) {
          setLoadError("無法載入會員資料，請檢查網路後再試。");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const tab = new URLSearchParams(window.location.search).get("tab");
      if (isTabKey(tab)) setActiveTab(tab);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // 其他頁面點愛心或頁面重新顯示時，立即把快取中的收藏清單／數量套用到會員中心。
  useEffect(() => {
    const applyCachedPayload = () => {
      const cached = peekCachedData<MePayload>(CLIENT_CACHE_KEYS.meCenter);
      if (cached) {
        setLoadError(null);
        setPayload(cached);
      }
    };
    const timer = window.setTimeout(applyCachedPayload, 0);
    const unsubscribe = subscribeFavoriteCache(applyCachedPayload);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  const switchTab = useCallback((tab: TabKey) => {
    setActiveTab(tab);
    try {
      const url = tab === "favorites" ? "/me" : `/me?tab=${tab}`;
      window.history.replaceState(null, "", url);
    } catch {
      // 忽略 URL 更新失敗
    }
  }, []);

  const refreshPayload = useCallback(async () => {
    try {
      const data = await fetchJsonWithCache<MePayload>(
        CLIENT_CACHE_KEYS.meCenter,
        "/api/me-center",
        { maxAgeMs: 0, force: true },
      );
      if (data) setPayload(data);
    } catch {
      // 保留目前畫面資料
    }
  }, []);

  const split = useMemo(
    () => splitFavorites(payload && payload.loggedIn ? payload.favorites : []),
    [payload],
  );

  const handleRemoveFavorite = useCallback(
    async (work: WallPortfolio) => {
      if (favoritePending[work.id]) return;
      setFavoritePending((prev) => ({ ...prev, [work.id]: true }));
      try {
        const result = await runFavoriteSync(() =>
          toggleFavoriteAction({
            type: "portfolio",
            id: work.id,
          }),
        );
        if (!result.ok) {
          showToast("取消收藏失敗，請稍後再試。");
          return;
        }
        if (!result.liked) {
          setPayload((prev) => {
            if (!prev || !prev.loggedIn) return prev;
            const nextFavorites = prev.favorites.filter((item) => item.id !== work.id);
            return {
              ...prev,
              favorites: nextFavorites,
              counts: {
                ...prev.counts,
                favorites: nextFavorites.length,
              },
            };
          });
          syncFavoriteToClientCache({
            liked: false,
            type: "portfolio",
            id: work.id,
            portfolio: work,
          });
          showToast("已取消收藏");
          void refreshPayload();
        }
      } catch {
        showToast("取消收藏失敗，請檢查網路後再試。");
      } finally {
        setFavoritePending((prev) => {
          const next = { ...prev };
          delete next[work.id];
          return next;
        });
      }
    },
    [favoritePending, refreshPayload, showToast],
  );

  if (!payload) {
    if (loadError) {
      return (
        <CustomerFrame active="wallet">
          <div className={styles.page}>
            <section className={`${styles.hero} ${styles.heroLoading}`}>
              <div className={styles.heroOverlay} />
              <div className={styles.heroInner}>
                <p className={styles.guestEyebrow}>會員中心</p>
                <h1 className={styles.guestShopName}>無法載入</h1>
                <p className={styles.guestLead}>{loadError}</p>
                <button
                  type="button"
                  className={styles.loginButton}
                  onClick={() => {
                    setLoadError(null);
                    setReloadKey((key) => key + 1);
                  }}
                >
                  重新整理
                </button>
              </div>
            </section>
          </div>
        </CustomerFrame>
      );
    }
    return <LoadingShell />;
  }

  if (!payload.loggedIn) {
    return (
      <GuestView
        payload={payload}
        onRetry={() => {
          setPayload(null);
          setReloadKey((key) => key + 1);
        }}
      />
    );
  }

  const { customer, counts, walletResult, entitlements, ledger, ledgerError } =
    payload;
  const heroImage = payload.shop?.headerBgImageUrl ?? null;
  const balances = walletResult?.ok ? walletResult.balances : null;
  const initial = (customer.name || "會").trim().slice(0, 1);
  const walletSummary = balances
    ? `儲值金 ${formatWalletAmount("stored_value", balances.stored_value ?? 0)}・商品券 ${formatWalletAmount("product_voucher", balances.product_voucher ?? 0)}・課程 ${(balances.course_sessions ?? 0).toLocaleString("zh-TW")} 堂`
    : "錢包資料載入中";

  const renderFavoriteCard = (work: WallPortfolio) => {
    const pending = Boolean(favoritePending[work.id]);
    return (
      <article
        key={work.id}
        className={`${pageStyles.card} ${pageStyles.portfolioCard}`}
      >
        <a href={`/portfolio/${work.id}`} className={pageStyles.cardLink}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={work.imageUrl}
            alt={work.title || "作品照片"}
            width={work.width}
            height={work.height}
            loading="lazy"
            decoding="async"
            className={pageStyles.portfolioImage}
            style={{ aspectRatio: `${work.width} / ${work.height}` }}
          />
        </a>
        <div className={pageStyles.portfolioBody}>
          <div className={pageStyles.portfolioHead}>
            <a
              href={`/portfolio/${work.id}`}
              className={pageStyles.portfolioTitleLink}
            >
              <h2
                className={pageStyles.cardName}
                aria-hidden={!work.title}
              >
                {work.title || ""}
              </h2>
            </a>
            <button
              type="button"
              className={pageStyles.heartButton}
              aria-label={`取消收藏 ${work.title || "作品"}`}
              aria-pressed="true"
              disabled={pending}
              onClick={() => void handleRemoveFavorite(work)}
            >
              <HeartIcon filled />
            </button>
          </div>
          {(work.feature || work.priceLabel) && (
            <a
              href={`/portfolio/${work.id}`}
              className={pageStyles.portfolioMetaLink}
            >
              {work.feature && (
                <p className={pageStyles.portfolioFeature}>{work.feature}</p>
              )}
              {work.priceLabel && (
                <span className={pageStyles.portfolioPrice}>
                  {work.priceLabel}
                </span>
              )}
            </a>
          )}
        </div>
      </article>
    );
  };

  return (
    <CustomerFrame active="wallet">
      <div className={styles.page}>
        <section className={styles.hero}>
          <HeroBackground imageUrl={heroImage} />
          <div className={styles.heroInner}>
            <div className={styles.identity}>
              <span className={styles.avatar}>
                {customer.linePictureUrl &&
                avatarFailedUrl !== customer.linePictureUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={customer.linePictureUrl}
                    alt={`${customer.name} 的頭像`}
                    width={80}
                    height={80}
                    decoding="async"
                    onError={() => setAvatarFailedUrl(customer.linePictureUrl)}
                  />
                ) : (
                  <span className={styles.avatarFallback} aria-hidden="true">
                    {initial}
                  </span>
                )}
              </span>
              <div className={styles.identityText}>
                <h1 className={`${styles.nickname} ${styles.serif}`}>
                  {customer.name}
                </h1>
                <span className={styles.linePill}>
                  {customer.lineBound ? "LINE 已綁定" : "已登入"}
                </span>
              </div>
            </div>

            <div className={styles.stats}>
              <button
                type="button"
                className={styles.stat}
                onClick={() => switchTab("bookings")}
              >
                <span className={styles.statNum}>{counts.bookings}</span>
                <span className={styles.statLabel}>預約次數</span>
              </button>
              <button
                type="button"
                className={styles.stat}
                onClick={() => switchTab("favorites")}
              >
                <span className={styles.statNum}>{counts.favorites}</span>
                <span className={styles.statLabel}>收藏作品</span>
              </button>
              <button
                type="button"
                className={styles.stat}
                onClick={() => switchTab("benefits")}
              >
                <span className={styles.statNum}>{counts.benefits}</span>
                <span className={styles.statLabel}>售後權益</span>
              </button>
            </div>

            <button
              type="button"
              className={styles.walletLine}
              onClick={() => switchTab("wallet")}
            >
              {walletSummary}
            </button>

            <div className={styles.quickGrid}>
              <button
                type="button"
                className={styles.quickCard}
                onClick={() => switchTab("bookings")}
              >
                <span className={styles.quickText}>
                  <span className={styles.quickTitle}>我的預約</span>
                  <span className={styles.quickSub}>查看詳情</span>
                </span>
                <ChevronIcon />
              </button>
              <button
                type="button"
                className={styles.quickCard}
                onClick={() => switchTab("wallet")}
              >
                <span className={styles.quickText}>
                  <span className={styles.quickTitle}>錢包明細</span>
                  <span className={styles.quickSub}>查看詳情</span>
                </span>
                <ChevronIcon />
              </button>
            </div>
          </div>
        </section>

        <div className={styles.tabs} role="tablist" aria-label="會員中心分頁">
          {MAIN_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              id={`me-tab-${tab.key}`}
              aria-selected={activeTab === tab.key}
              aria-controls={`me-panel-${tab.key}`}
              className={`${styles.tab} ${
                activeTab === tab.key ? styles.tabActive : ""
              }`}
              onClick={() => switchTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div id="me-tab-panel" className={styles.tabContent}>
          {activeTab === "favorites" && (
            <section
              id="me-panel-favorites"
              role="tabpanel"
              aria-labelledby="me-tab-favorites"
              className={styles.favoritesPanel}
            >
              {payload.favorites.length === 0 ? (
                <div className={styles.emptyCard}>
                  <span className={styles.emptyIcon} aria-hidden="true">
                    <HeartIcon filled={false} />
                  </span>
                  <p className={styles.emptyTitle}>還沒有收藏作品</p>
                  <p className={styles.emptyText}>
                    到首頁逛逛作品牆，把喜歡的作品收藏起來，之後回來就能快速找到。
                  </p>
                  <Link href="/" className={styles.emptyAction}>
                    去逛逛作品
                  </Link>
                </div>
              ) : (
                <div className={pageStyles.masonry}>
                  {[split.left, split.right].map((column, index) => (
                    <div
                      key={index === 0 ? "left" : "right"}
                      className={pageStyles.masonryColumn}
                    >
                      {column.map(renderFavoriteCard)}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {activeTab === "bookings" && (
            <section
              id="me-panel-bookings"
              role="tabpanel"
              aria-labelledby="me-tab-bookings"
              className={styles.panel}
            >
              <MeBookings
                bookings={payload.bookings}
                phone={customer.phone}
                onChanged={refreshPayload}
                notify={showToast}
              />
            </section>
          )}

          {activeTab === "benefits" && (
            <section
              id="me-panel-benefits"
              role="tabpanel"
              aria-labelledby="me-tab-benefits"
              className={styles.panel}
            >
              {entitlements.length === 0 ? (
                <div className={styles.emptyCard}>
                  <span className={styles.emptyIcon} aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 3l2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 16.5 6.8 19.3l1-5.9L3.5 9.2l5.9-.9L12 3Z" />
                    </svg>
                  </span>
                  <p className={styles.emptyTitle}>目前沒有售後權益</p>
                  <p className={styles.emptyText}>
                    完成服務後，店家提供的免費補色、半價補色或免費修復權益會顯示在這裡。
                  </p>
                </div>
              ) : (
                <div className={styles.benefitList}>
                  <div className={styles.sectionHead}>
                    <h2 className={styles.sectionTitle}>我的售後權益</h2>
                    <span className={styles.sectionCount}>
                      {counts.benefits} 項有效
                    </span>
                  </div>
                  {entitlements.map((item) => (
                    <article key={item.id} className={styles.benefitCard}>
                      <div className={styles.benefitMain}>
                        <span
                          className={`${styles.benefitBadge} ${
                            item.status === "active"
                              ? styles.benefitBadgeActive
                              : styles.benefitBadgeMuted
                          }`}
                        >
                          {ENTITLEMENT_KIND_LABELS[item.kind] ?? item.kind}
                        </span>
                        <h3 className={styles.benefitTitle}>{item.title}</h3>
                        <p className={styles.benefitMeta}>
                          到期日 {item.expires_at}
                        </p>
                      </div>
                      <span
                        className={`${styles.benefitStatus} ${
                          item.status === "active"
                            ? styles.benefitStatusActive
                            : styles.benefitStatusMuted
                        }`}
                      >
                        {ENTITLEMENT_STATUS_LABELS[item.status] ?? item.status}
                      </span>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {activeTab === "settings" && (
            <section
              id="me-panel-settings"
              role="tabpanel"
              aria-labelledby="me-tab-settings"
              className={styles.panel}
            >
              <MeSettings
                phone={customer.phone}
                email={customer.email}
                notifyPrefs={customer.notifyPrefs}
                onSaved={(patch) => {
                  setPayload((prev) => {
                    if (!prev || !prev.loggedIn) return prev;
                    return {
                      ...prev,
                      customer: { ...prev.customer, ...patch },
                    };
                  });
                }}
              />
            </section>
          )}

          {activeTab === "wallet" && (
            <section
              id="me-panel-wallet"
              aria-label="錢包明細"
              className={styles.panel}
            >
              <div className={styles.walletDetailHead}>
                <button
                  type="button"
                  className={styles.backButton}
                  onClick={() => switchTab("favorites")}
                >
                  ‹ 返回會員中心
                </button>
                <h2 className={`${styles.walletDetailTitle} ${styles.serif}`}>
                  錢包明細
                </h2>
              </div>

              {!walletResult ? (
                <p className={styles.inlineError} role="alert">
                  系統尚未完成設定，暫時無法讀取錢包資料。
                </p>
              ) : !walletResult.ok ? (
                <p className={styles.inlineError} role="alert">
                  {walletResult.error}
                </p>
              ) : (
                <div className={styles.balanceGrid}>
                  {(Object.keys(walletResult.balances) as WalletAccount[]).map(
                    (account) => (
                      <article key={account} className={styles.balanceCard}>
                        <p className={styles.balanceLabel}>
                          {WALLET_ACCOUNT_LABELS[account] ?? account}
                        </p>
                        <p className={styles.balanceValue}>
                          {formatWalletAmount(
                            account,
                            walletResult.balances[account] ?? 0,
                          )}
                        </p>
                      </article>
                    ),
                  )}
                </div>
              )}

              <div className={styles.sectionHead}>
                <h2 className={styles.sectionTitle}>錢包紀錄</h2>
              </div>
              {ledgerError ? (
                <p className={styles.inlineError} role="alert">
                  {ledgerError}
                </p>
              ) : ledger.length === 0 ? (
                <div className={styles.emptyCard}>
                  <p className={styles.emptyTitle}>目前沒有錢包異動紀錄</p>
                  <p className={styles.emptyText}>
                    儲值、扣款或退款紀錄會顯示在這裡。
                  </p>
                </div>
              ) : (
                <div className={styles.ledgerCard}>
                  {ledger.map((row) => (
                    <div key={row.id} className={styles.ledgerRow}>
                      <div className={styles.ledgerMain}>
                        <p className={styles.ledgerTitle}>
                          {WALLET_ACCOUNT_LABELS[row.account] ?? row.account}・
                          {WALLET_LEDGER_KIND_LABELS[row.kind] ?? row.kind}
                        </p>
                        <p className={styles.ledgerMeta}>
                          {formatLedgerTime(row.created_at)}
                          {row.note ? `・${row.note}` : ""}
                        </p>
                      </div>
                      <div className={styles.ledgerRight}>
                        <p
                          className={
                            row.change_amount >= 0
                              ? styles.ledgerIncrease
                              : styles.ledgerDecrease
                          }
                        >
                          {formatLedgerChange(row.account, row.change_amount)}
                        </p>
                        <p className={styles.ledgerBalance}>
                          餘額{" "}
                          {formatWalletAmount(row.account, row.balance_after)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {toast && (
          <div className={styles.toast} role="status">
            {toast}
          </div>
        )}
      </div>
    </CustomerFrame>
  );
}
