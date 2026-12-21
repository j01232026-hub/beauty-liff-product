"use client";

import { usePathname } from "next/navigation";
import styles from "./admin.module.css";

const links: { href: string; label: string; match?: string[] }[] = [
  { href: "/admin", label: "首頁" },
  { href: "/admin/calendar", label: "行事曆" },
  { href: "/admin/customers", label: "客人" },
  { href: "/admin/return-list", label: "回客清單" },
  { href: "/admin/deposits", label: "訂金核對" },
  { href: "/admin/waitlist", label: "候補名單" },
  { href: "/admin/categories", label: "服務分類" },
  { href: "/admin/services", label: "服務項目" },
  { href: "/admin/portfolio", label: "作品牆" },
  { href: "/admin/staff", label: "人員與班表" },
  {
    href: "/admin/reports/daily",
    label: "結帳/對帳",
    match: ["/admin/reports", "/admin/checkout"],
  },
  { href: "/admin/settings", label: "店家設定" },
];

export default function AdminNav({
  waitlistOfferedCount = 0,
}: {
  waitlistOfferedCount?: number;
}) {
  const pathname = usePathname();

  return (
    <nav className={styles.nav} aria-label="後台導覽">
      {links.map((link) => {
        const active =
          link.href === "/admin"
            ? pathname === "/admin"
            : link.match
              ? link.match.some((prefix) => pathname.startsWith(prefix))
              : pathname.startsWith(link.href);
        // 原生連結：確保切換頁面時重新向伺服器取得最新設定與資料
        return (
          <a
            key={link.href}
            href={link.href}
            className={active ? styles.navLinkActive : styles.navLink}
          >
            {link.label}
            {link.href === "/admin/waitlist" && waitlistOfferedCount > 0 && (
              <span className={styles.navBadge}>{waitlistOfferedCount}</span>
            )}
          </a>
        );
      })}
    </nav>
  );
}
