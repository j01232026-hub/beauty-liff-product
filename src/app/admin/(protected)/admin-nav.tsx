"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./admin.module.css";

const links = [
  { href: "/admin", label: "首頁" },
  { href: "/admin/categories", label: "服務分類" },
  { href: "/admin/services", label: "服務項目" },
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
        return (
          <Link
            key={link.href}
            href={link.href}
            className={active ? styles.navLinkActive : styles.navLink}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
