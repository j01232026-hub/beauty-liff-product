"use client";

import { usePathname } from "next/navigation";
import styles from "./admin.module.css";

const links = [
  { href: "/admin", label: "首頁" },
  { href: "/admin/calendar", label: "行事曆" },
  { href: "/admin/categories", label: "服務分類" },
  { href: "/admin/services", label: "服務項目" },
  { href: "/admin/staff", label: "人員與班表" },
  { href: "/admin/settings", label: "店家設定" },
];

export default function AdminNav() {
  const pathname = usePathname();

  return (
    <nav className={styles.nav} aria-label="後台導覽">
      {links.map((link) => {
        const active =
          link.href === "/admin"
            ? pathname === "/admin"
            : pathname.startsWith(link.href);
        // 原生連結：確保切換頁面時重新向伺服器取得最新設定與資料
        return (
          <a
            key={link.href}
            href={link.href}
            className={active ? styles.navLinkActive : styles.navLink}
          >
            {link.label}
          </a>
        );
      })}
    </nav>
  );
}
