"use client";

import { usePathname, useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  adminNavFeatureForHref,
  type AdminFeatureKey,
} from "@/lib/admin-permissions";
import styles from "./admin.module.css";

type NavIconName =
  | "overview"
  | "calendar"
  | "customers"
  | "return"
  | "deposits"
  | "waitlist"
  | "notifications"
  | "checkout"
  | "revenue"
  | "commission"
  | "ecpay"
  | "portfolio"
  | "products"
  | "services"
  | "categories"
  | "staff"
  | "settings";

type NavLink = {
  href: string;
  label: string;
  icon: NavIconName;
  match?: string[];
  badge?:
    | "depositPending"
    | "waitlistWaiting"
    | "returnReminder"
    | "pendingNotifications";
};

const LINKS: NavLink[] = [
  { href: "/admin", label: "總覽", icon: "overview" },
  { href: "/admin/calendar", label: "行事曆", icon: "calendar" },
  { href: "/admin/customers", label: "客人", icon: "customers" },
  {
    href: "/admin/return-list",
    label: "回客清單",
    icon: "return",
    badge: "returnReminder",
  },
  {
    href: "/admin/deposits",
    label: "訂金核對",
    icon: "deposits",
    badge: "depositPending",
  },
  {
    href: "/admin/waitlist",
    label: "候補",
    icon: "waitlist",
    badge: "waitlistWaiting",
  },
  {
    href: "/admin/notifications",
    label: "待發送通知",
    icon: "notifications",
    badge: "pendingNotifications",
  },
  {
    href: "/admin/reports/daily",
    label: "結帳對帳",
    icon: "checkout",
    match: ["/admin/reports/daily", "/admin/checkout"],
  },
  { href: "/admin/reports/revenue", label: "營收報表", icon: "revenue" },
  { href: "/admin/reports/commission", label: "抽成報表", icon: "commission" },
  {
    href: "/admin/ecpay",
    label: "綠界金流",
    icon: "ecpay",
    match: ["/admin/ecpay", "/admin/ecpay/transactions"],
  },
  { href: "/admin/portfolio", label: "作品牆", icon: "portfolio" },
  { href: "/admin/products", label: "商品管理", icon: "products" },
  { href: "/admin/services", label: "服務管理", icon: "services" },
  { href: "/admin/staff", label: "人員與班表", icon: "staff" },
  { href: "/admin/settings", label: "店家設定", icon: "settings" },
];

const PAGE_TITLES: { prefix: string; title: string }[] = [
  { prefix: "/admin/calendar", title: "行事曆" },
  { prefix: "/admin/customers", title: "客人" },
  { prefix: "/admin/return-list", title: "回客清單" },
  { prefix: "/admin/deposits", title: "訂金核對" },
  { prefix: "/admin/waitlist", title: "候補" },
  { prefix: "/admin/notifications", title: "待發送通知" },
  { prefix: "/admin/reports/revenue", title: "營收報表" },
  { prefix: "/admin/reports/commission/settings", title: "抽成設定" },
  { prefix: "/admin/reports/commission", title: "抽成報表" },
  { prefix: "/admin/ecpay/transactions", title: "綠界交易紀錄" },
  { prefix: "/admin/ecpay", title: "綠界金流設定" },
  { prefix: "/admin/reports", title: "結帳對帳" },
  { prefix: "/admin/checkout", title: "結帳對帳" },
  { prefix: "/admin/portfolio", title: "作品牆" },
  { prefix: "/admin/products", title: "商品管理" },
  { prefix: "/admin/services", title: "服務管理" },
  { prefix: "/admin/staff", title: "人員與班表" },
  { prefix: "/admin/setup", title: "店鋪開通" },
  { prefix: "/admin/settings", title: "店鋪設定" },
];

function getPageTitle(pathname: string): string {
  if (/^\/admin\/portfolio\/[^/]+$/.test(pathname)) {
    return "編輯作品";
  }
  if (pathname === "/admin/products/new") {
    return "新增商品";
  }
  if (/^\/admin\/products\/[^/]+$/.test(pathname)) {
    return "編輯商品";
  }
  if (/^\/admin\/customers\/[^/]+$/.test(pathname)) {
    return "客人詳情";
  }
  if (
    /^\/admin\/reports\/commission\/[^/]+$/.test(pathname) &&
    !pathname.endsWith("/settings")
  ) {
    return "結帳單";
  }
  const matched = PAGE_TITLES.find(
    (item) => pathname === item.prefix || pathname.startsWith(`${item.prefix}/`),
  );
  return matched?.title ?? "管理後台";
}

function NavIcon({ name }: { name: NavIconName }) {
  const shared = {
    width: 26,
    height: 26,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (name) {
    case "overview":
      return (
        <svg {...shared}>
          <rect x="4" y="4" width="6.5" height="6.5" rx="1.6" />
          <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" />
          <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" />
          <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" />
        </svg>
      );
    case "calendar":
      return (
        <svg {...shared}>
          <rect x="4" y="5.5" width="16" height="14.5" rx="2.5" />
          <path d="M8 3.5v4M16 3.5v4M4 10h16" />
          <circle cx="8.5" cy="14" r="0.9" fill="currentColor" stroke="none" />
          <circle cx="12" cy="14" r="0.9" fill="currentColor" stroke="none" />
          <circle cx="15.5" cy="14" r="0.9" fill="currentColor" stroke="none" />
        </svg>
      );
    case "customers":
      return (
        <svg {...shared}>
          <circle cx="12" cy="8" r="3.2" />
          <path d="M5.5 19.5c.8-3.3 3.3-5.2 6.5-5.2s5.7 1.9 6.5 5.2" />
        </svg>
      );
    case "return":
      return (
        <svg {...shared}>
          <path d="M20 12a8 8 0 1 1-2.34-5.66" />
          <path d="M20 4.5v4h-4" />
        </svg>
      );
    case "deposits":
      return (
        <svg {...shared}>
          <path d="M12 3.5 19 6v5.2c0 4.1-2.7 7.6-7 9.3-4.3-1.7-7-5.2-7-9.3V6l7-2.5Z" />
          <path d="m8.8 12.1 2.2 2.2 4.4-4.6" />
        </svg>
      );
    case "waitlist":
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 7.5V12l3 2" />
        </svg>
      );
    case "notifications":
      return (
        <svg {...shared}>
          <path d="M6 10.5a6 6 0 0 1 12 0c0 4 1.5 5.2 2 5.7H4c.5-.5 2-1.7 2-5.7Z" />
          <path d="M10 19a2.2 2.2 0 0 0 4 0" />
        </svg>
      );
    case "checkout":
      return (
        <svg {...shared}>
          <rect x="3.5" y="6" width="17" height="12.5" rx="2.5" />
          <path d="M3.5 10h17" />
          <circle cx="16.5" cy="14.2" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case "revenue":
      return (
        <svg {...shared}>
          <path d="M4 20h16" />
          <path d="M7 20v-6" />
          <path d="M12 20V5" />
          <path d="M17 20V10" />
        </svg>
      );
    case "commission":
      return (
        <svg {...shared}>
          <circle cx="8" cy="8" r="2.6" />
          <circle cx="16" cy="16" r="2.6" />
          <path d="M18.5 5.5 5.5 18.5" />
        </svg>
      );
    case "ecpay":
      return (
        <svg {...shared}>
          <rect x="3.5" y="5.5" width="17" height="13" rx="2.6" />
          <path d="M3.5 9.8h17" />
          <path d="M7 14.8h4.5" />
        </svg>
      );
    case "portfolio":
      return (
        <svg {...shared}>
          <rect x="4" y="5" width="16" height="14" rx="2.5" />
          <circle cx="9" cy="10" r="1.2" />
          <path d="m5.5 17 4.2-4.2 3 3 2-2 3.8 3.2" />
        </svg>
      );
    case "products":
      return (
        <svg {...shared}>
          <path d="M5.5 8.5h13l-.8 10.2a1.5 1.5 0 0 1-1.5 1.3H7.8a1.5 1.5 0 0 1-1.5-1.3L5.5 8.5Z" />
          <path d="M9 8.5V7a3 3 0 0 1 6 0v1.5" />
          <path d="M9.5 12.5h5" />
        </svg>
      );
    case "services":
      return (
        <svg {...shared}>
          <circle cx="7" cy="6.5" r="2.2" />
          <circle cx="7" cy="17.5" r="2.2" />
          <path d="M8.8 8 19 17M8.8 16 19 7" />
        </svg>
      );
    case "categories":
      return (
        <svg {...shared}>
          <path d="m12 4 8 4-8 4-8-4 8-4Z" />
          <path d="m4 12 8 4 8-4" />
          <path d="m4 16 8 4 8-4" />
        </svg>
      );
    case "staff":
      return (
        <svg {...shared}>
          <circle cx="9" cy="8.5" r="2.6" />
          <path d="M3.8 18.5c.6-2.8 2.5-4.4 5.2-4.4s4.6 1.6 5.2 4.4" />
          <circle cx="16.5" cy="9.5" r="2.1" />
          <path d="M15 14.5c2.4-.2 4.2 1 4.9 3.3" />
        </svg>
      );
    case "settings":
      return (
        <svg {...shared}>
          <path d="M4 7h3M11 7h9" />
          <circle cx="9" cy="7" r="2" />
          <path d="M4 12h9M17 12h3" />
          <circle cx="15" cy="12" r="2" />
          <path d="M4 17h2M10 17h10" />
          <circle cx="8" cy="17" r="2" />
        </svg>
      );
  }
}

function isActivePath(pathname: string, link: NavLink): boolean {
  if (link.href === "/admin") return pathname === "/admin";
  if (link.match) return link.match.some((prefix) => pathname.startsWith(prefix));
  return pathname.startsWith(link.href);
}

function formatBadgeCount(count: number): string {
  return count > 99 ? "99+" : String(count);
}

export default function AdminNav({
  depositPendingCount = 0,
  waitlistWaitingCount = 0,
  returnReminderCount = 0,
  pendingNotificationCount = 0,
  mobileOnly = false,
  allowedFeatures = null,
}: {
  depositPendingCount?: number;
  waitlistWaitingCount?: number;
  returnReminderCount?: number;
  pendingNotificationCount?: number;
  mobileOnly?: boolean;
  allowedFeatures?: AdminFeatureKey[] | null;
}) {
  const pathname = usePathname();
  const visibleLinks =
    allowedFeatures === null
      ? LINKS
      : LINKS.filter((link) => {
          const feature = adminNavFeatureForHref(link.href);
          if (feature === null) return true;
          return feature !== "restricted" && allowedFeatures.includes(feature);
        });
  const pages = [visibleLinks.slice(0, 10), visibleLinks.slice(10)].filter(
    (pageLinks) => pageLinks.length > 0,
  );
  const router = useRouter();
  const pagerRef = useRef<HTMLDivElement | null>(null);
  const [page, setPage] = useState(0);
  // 總覽頁的行動版圖示格放在今日卡下方，由總覽頁自己渲染；
  // 其他後台頁面在行動版改顯示緊湊頂欄，電腦版固定顯示左側直欄選單。
  const showMobileNav = mobileOnly;
  const showCompactBar = !mobileOnly && pathname !== "/admin";
  const showDesktopNav = !mobileOnly;
  const pageTitle = getPageTitle(pathname);
  const handleBack = () => {
    if (window.history.length > 1) {
      router.back();
    } else {
      router.push("/admin");
    }
  };
  const toneClasses = [
    styles.tonePeach,
    styles.toneSage,
    styles.toneRose,
    styles.toneSky,
    styles.toneCream,
  ];

  const badgeFor = (link: NavLink): number => {
    if (link.badge === "depositPending") return depositPendingCount;
    if (link.badge === "waitlistWaiting") return waitlistWaitingCount;
    if (link.badge === "returnReminder") return returnReminderCount;
    if (link.badge === "pendingNotifications") return pendingNotificationCount;
    return 0;
  };

  const handleScroll = () => {
    const el = pagerRef.current;
    if (!el || !el.clientWidth) return;
    const next = Math.max(
      0,
      Math.min(pages.length - 1, Math.round(el.scrollLeft / el.clientWidth)),
    );
    setPage((prev) => (prev === next ? prev : next));
  };

  const goToPage = (index: number) => {
    const el = pagerRef.current;
    setPage(index);
    if (!el) return;
    el.scrollTo({ left: el.clientWidth * index, behavior: "smooth" });
  };

  return (
    <>
      {showMobileNav && (
        <div
          className={
            mobileOnly
              ? `${styles.mobileNavCard} ${styles.mobileNavCardInOverview}`
              : styles.mobileNavCard
          }
        >
          <div
            ref={pagerRef}
            className={styles.mobilePager}
            onScroll={handleScroll}
            aria-label="後台功能選單"
          >
          {pages.map((links, pageIndex) => (
            <div
              key={pageIndex}
              className={styles.pagerPage}
              aria-label={`功能第 ${pageIndex + 1} 頁`}
            >
              {links.map((link) => {
                const active = isActivePath(pathname, link);
                const badgeCount = badgeFor(link);
                const linkIndex = visibleLinks.findIndex(
                  (item) => item.href === link.href,
                );
                return (
                  // 原生連結：確保切換頁面時重新向伺服器取得最新設定與資料
                  <a
                    key={link.href}
                    href={link.href}
                    aria-current={active ? "page" : undefined}
                    className={
                      active ? styles.mobileItemActive : styles.mobileItem
                    }
                  >
                    <span className={styles.mobileIconWrap}>
                      <span
                        className={`${styles.mobileIconCircle} ${toneClasses[linkIndex % toneClasses.length]}`}
                      >
                        <NavIcon name={link.icon} />
                      </span>
                      {badgeCount > 0 && (
                        <span
                          className={styles.mobileBadge}
                          aria-label={`${badgeCount} 筆待處理`}
                        >
                          {formatBadgeCount(badgeCount)}
                        </span>
                      )}
                    </span>
                    <span className={styles.mobileItemLabel}>{link.label}</span>
                  </a>
                );
              })}
            </div>
          ))}
        </div>
          <div className={styles.pagerIndicators}>
            {pages.map((_, index) => (
              <button
                key={index}
                type="button"
                className={styles.pagerIndicatorButton}
                aria-label={`切換到第 ${index + 1} 頁`}
                aria-pressed={page === index}
                onClick={() => goToPage(index)}
              >
                <span
                  className={
                    page === index ? styles.pagerLineActive : styles.pagerLine
                  }
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {showCompactBar && (
        <div className={styles.compactBar}>
          <button
            type="button"
            className={styles.compactBackButton}
            onClick={handleBack}
          >
            <span aria-hidden="true">←</span> 返回
          </button>
          <p className={styles.compactBarTitle}>{pageTitle}</p>
          <a
            href="/admin"
            className={styles.compactHomeButton}
            aria-label="回到後台總覽"
          >
            <span className={styles.compactHomeIcon} aria-hidden="true">
              <NavIcon name="overview" />
            </span>
            <span className={styles.compactHomeText}>總覽</span>
          </a>
        </div>
      )}

      {showDesktopNav && (
        <aside className={styles.desktopNav} aria-label="後台導覽">
          <nav className={styles.desktopNavList}>
            {visibleLinks.map((link, index) => {
              const active = isActivePath(pathname, link);
              const badgeCount = badgeFor(link);
              return (
                // 原生連結：確保切換頁面時重新向伺服器取得最新設定與資料
                <a
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={
                    active ? styles.desktopLinkActive : styles.desktopLink
                  }
                >
                  <span
                    className={`${styles.desktopIconCircle} ${toneClasses[index % toneClasses.length]}`}
                  >
                    <NavIcon name={link.icon} />
                  </span>
                  <span className={styles.desktopLabel}>{link.label}</span>
                  {badgeCount > 0 && (
                    <span className={styles.desktopBadge}>
                      {formatBadgeCount(badgeCount)}
                    </span>
                  )}
                </a>
              );
            })}
          </nav>
        </aside>
      )}
    </>
  );
}
