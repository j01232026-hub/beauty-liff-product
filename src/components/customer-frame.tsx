"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import CustomerAvatar from "@/app/customer-avatar";
import pageStyles from "@/app/page.module.css";
import { LineLoginButton } from "@/components/line-auth-provider";
import {
  CLIENT_CACHE_KEYS,
  fetchJsonWithCache,
  peekCachedData,
} from "@/lib/client-data-cache";
import {
  prefetchAdjacentPages,
  prefetchPageData,
} from "@/lib/client-page-data";
import type { CustomerHeaderShop } from "@/lib/customer-header";
import type { ProductMode } from "@/lib/products";
import styles from "./customer-frame.module.css";

export type CustomerHeaderCustomer = {
  name: string;
  avatarUrl: string | null;
};

export type CustomerNavKey =
  | "home"
  | "products"
  | "services"
  | "bookings"
  | "wallet";

type CustomerFramePayload = {
  shop: CustomerHeaderShop;
  productMode: ProductMode;
  customer: CustomerHeaderCustomer | null;
  adminEntry?: boolean;
};

// 智慧收放：往下滑超過門檻收起表頭，往上滑超過門檻立刻彈回；頂部永遠顯示
export function useSmartHeader(): boolean {
  const [headerHidden, setHeaderHidden] = useState(false);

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

  return headerHidden;
}

export function CustomerHeader({
  shop,
  customer,
  adminEntry = false,
  hidden,
  children,
}: {
  shop: CustomerHeaderShop | null;
  customer: CustomerHeaderCustomer | null;
  adminEntry?: boolean;
  hidden: boolean;
  children?: ReactNode;
}) {
  const [failedHeaderBgUrl, setFailedHeaderBgUrl] = useState<string | null>(
    null,
  );
  const headerBgImageUrl = shop?.headerBgImageUrl ?? "";
  const showHeaderBg =
    Boolean(headerBgImageUrl) && failedHeaderBgUrl !== headerBgImageUrl;
  const firstChar = shop ? (Array.from(shop.name.trim())[0] ?? "店") : "";

  return (
    <div
      className={`${pageStyles.topBar} ${
        hidden ? pageStyles.topBarHidden : ""
      }`}
    >
      <header
        className={`${pageStyles.header} ${
          showHeaderBg ? pageStyles.headerWithBg : ""
        }`}
      >
        {showHeaderBg && (
          <div className={pageStyles.headerBgLayer} aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={headerBgImageUrl}
              alt=""
              decoding="async"
              fetchPriority="high"
              className={pageStyles.headerBgImage}
              onError={() => setFailedHeaderBgUrl(headerBgImageUrl)}
            />
            <span className={pageStyles.headerBgOverlay} />
          </div>
        )}
        {shop ? (
          <div className={pageStyles.headerInner}>
            <div className={pageStyles.brand}>
              {shop.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={shop.logoUrl}
                  alt={shop.name}
                  width={44}
                  height={44}
                  decoding="async"
                  className={pageStyles.logoImage}
                />
              ) : (
                <span className={pageStyles.logoBadge} aria-hidden="true">
                  {firstChar}
                </span>
              )}
              <div className={pageStyles.brandText}>
                <p className={`${pageStyles.brandName} ${pageStyles.serif}`}>
                  {shop.name}
                </p>
                {shop.nameEn && (
                  <p className={pageStyles.brandEn}>{shop.nameEn}</p>
                )}
              </div>
            </div>

            {customer ? (
              <div className={pageStyles.headerActions}>
                {adminEntry && (
                  <a
                    href="/api/customer/admin-entry"
                    className={pageStyles.adminEntryLink}
                    aria-label="進入店家後台"
                    title="店家後台"
                  >
                    <svg
                      className={pageStyles.adminEntryIcon}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  </a>
                )}
                <Link
                  href="/me"
                  prefetch
                  onPointerEnter={() => prefetchPageData("/me")}
                  className={pageStyles.accountLink}
                  aria-label={`會員中心，${customer.name || "會員"}`}
                >
                  <CustomerAvatar
                    avatarUrl={customer.avatarUrl}
                    alt={customer.name || "會員頭像"}
                  />
                </Link>
              </div>
            ) : (
              <LineLoginButton className={pageStyles.headerLoginButton}>
                LINE 登入
              </LineLoginButton>
            )}
          </div>
        ) : (
          <div className={pageStyles.headerInner} aria-hidden="true">
            <div className={pageStyles.brand}>
              <span
                className={`${pageStyles.skeletonBlock} ${pageStyles.skeletonLogo}`}
              />
              <div className={pageStyles.brandText}>
                <span
                  className={`${pageStyles.skeletonBlock} ${pageStyles.skeletonTitle}`}
                />
                <span
                  className={`${pageStyles.skeletonBlock} ${pageStyles.skeletonSubtitle}`}
                />
              </div>
            </div>
            <span
              className={`${pageStyles.skeletonBlock} ${pageStyles.skeletonPill}`}
            />
          </div>
        )}
      </header>
      {children}
    </div>
  );
}

export function CustomerPageHeader({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <header className={styles.pageHeader}>
      <h1 className={styles.pageTitle}>{title}</h1>
      <p className={styles.pageDescription}>{description}</p>
    </header>
  );
}

export function CustomerBottomNav({
  active,
  productMode = "inventory",
  toast = null,
}: {
  active: CustomerNavKey;
  productMode?: ProductMode;
  toast?: string | null;
}) {
  const productsOff = productMode === "off";
  const homeActive = active === "home";
  const secondActive = productsOff
    ? active === "services"
    : active === "products";
  const centerActive = active === "services" && !productsOff;
  const bookingsActive = active === "bookings";
  const walletActive = active === "wallet";

  useEffect(() => {
    const timer = window.setTimeout(() => {
      prefetchAdjacentPages(active, productMode);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [active, productMode]);

  return (
    <nav className={pageStyles.bottomNav} aria-label="主要導覽">
      {toast && (
        <p className={pageStyles.toast} role="status">
          {toast}
        </p>
      )}
      <div className={pageStyles.bottomNavInner}>
        <Link
          href="/"
          prefetch
          onPointerEnter={() => prefetchPageData("/")}
          className={homeActive ? pageStyles.navItemActive : pageStyles.navItem}
          aria-current={homeActive ? "page" : undefined}
        >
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
        </Link>

        {productsOff ? (
          <Link
            href="/services"
            prefetch
            onPointerEnter={() => prefetchPageData("/services")}
            className={
              secondActive ? pageStyles.navItemActive : pageStyles.navItem
            }
            aria-current={secondActive ? "page" : undefined}
          >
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
          </Link>
        ) : (
          <Link
            href="/products"
            prefetch
            onPointerEnter={() => prefetchPageData("/products")}
            className={
              secondActive ? pageStyles.navItemActive : pageStyles.navItem
            }
            aria-current={secondActive ? "page" : undefined}
          >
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
          </Link>
        )}

        <Link
          href="/services"
          prefetch
          onPointerEnter={() => prefetchPageData("/services")}
          className={`${pageStyles.navCenter} ${
            centerActive ? pageStyles.navCenterActive : ""
          }`}
          aria-label="預約"
          aria-current={centerActive ? "page" : undefined}
        >
          <span className={pageStyles.centerCircle}>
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
        </Link>

        <Link
          href="/my-bookings"
          prefetch
          onPointerEnter={() => prefetchPageData("/my-bookings")}
          className={
            bookingsActive ? pageStyles.navItemActive : pageStyles.navItem
          }
          aria-current={bookingsActive ? "page" : undefined}
        >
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
        </Link>

        <Link
          href="/me"
          prefetch
          onPointerEnter={() => prefetchPageData("/me")}
          className={
            walletActive ? pageStyles.navItemActive : pageStyles.navItem
          }
          aria-current={walletActive ? "page" : undefined}
        >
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
            <circle cx="12" cy="8" r="3.5" />
            <path d="M5 20a7 7 0 0 1 14 0" />
          </svg>
          <span>我</span>
        </Link>
      </div>
    </nav>
  );
}

export default function CustomerFrame({
  active,
  children,
}: {
  active: CustomerNavKey;
  children: ReactNode;
}) {
  const [payload, setPayload] = useState<CustomerFramePayload | null>(() =>
    peekCachedData<CustomerFramePayload>(CLIENT_CACHE_KEYS.customerFrame),
  );
  const headerHidden = useSmartHeader();

  useEffect(() => {
    let cancelled = false;
    void fetchJsonWithCache<CustomerFramePayload>(
      CLIENT_CACHE_KEYS.customerFrame,
      "/api/customer-frame",
      { maxAgeMs: 0 },
    )
      .then((data) => {
        if (!cancelled && data?.shop) {
          setPayload(data);
        }
      })
      .catch(() => {
        // 表頭資料失敗時仍保留頁面內容與底部導覽
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className={styles.frame}>
      <CustomerHeader
        shop={payload?.shop ?? null}
        customer={payload?.customer ?? null}
        adminEntry={Boolean(payload?.adminEntry)}
        hidden={headerHidden}
      />
      <main className={styles.main}>{children}</main>
      <CustomerBottomNav
        active={active}
        productMode={payload?.productMode}
      />
    </div>
  );
}
