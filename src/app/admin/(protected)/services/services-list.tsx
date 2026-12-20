"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import styles from "./services.module.css";

export type ServiceListItem = {
  id: string;
  name: string;
  path: string;
  priceLabel: string;
  duration: number;
  is_active: boolean;
  is_displayed: boolean;
  consult_first: boolean;
};

type ServicesListProps = {
  services: ServiceListItem[];
  roots: { id: string; name: string }[];
  filterPath: string;
  activeRootId: string | null;
  categoryParam: string;
};

export default function ServicesList({
  services,
  roots,
  filterPath,
  activeRootId,
  categoryParam,
}: ServicesListProps) {
  const [query, setQuery] = useState("");
  const keyword = query.trim().toLowerCase();

  const visibleServices = useMemo(
    () =>
      keyword
        ? services.filter((service) =>
            service.name.toLowerCase().includes(keyword),
          )
        : services,
    [services, keyword],
  );

  const querySuffix = categoryParam
    ? `?category=${encodeURIComponent(categoryParam)}`
    : "";

  return (
    <>
      <div className={styles.toolbar}>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜尋服務名稱"
          aria-label="搜尋服務名稱"
          className={styles.searchInput}
        />
        <a
          href={`/admin/services/new${querySuffix}`}
          className={styles.addButton}
        >
          ＋ 新增服務
        </a>
      </div>

      <nav className={styles.pills} aria-label="大分類篩選">
        <Link
          href="/admin/services"
          className={activeRootId === null ? styles.pillActive : styles.pill}
        >
          全部
        </Link>
        {roots.map((root) => (
          <Link
            key={root.id}
            href={`/admin/services?category=${encodeURIComponent(root.id)}`}
            className={
              activeRootId === root.id ? styles.pillActive : styles.pill
            }
          >
            {root.name}
          </Link>
        ))}
      </nav>

      {filterPath && (
        <div className={styles.filterBar}>
          <div className={styles.filterInfo}>
            <span className={styles.filterLabel}>目前篩選</span>
            <span className={styles.filterPath}>{filterPath}</span>
          </div>
          <Link href="/admin/services" className={styles.clearLink}>
            清除篩選
          </Link>
        </div>
      )}

      <p className={styles.summary}>共 {visibleServices.length} 項服務</p>

      <section className={styles.listCard}>
        {visibleServices.length === 0 ? (
          <p className={styles.empty}>
            {keyword
              ? `找不到符合「${query.trim()}」的服務。`
              : "此範圍內尚無服務項目。"}
          </p>
        ) : (
          <ul className={styles.list}>
            {visibleServices.map((service) => (
              <li key={service.id} className={styles.listItem}>
                {/* 使用原生連結：確保每次進入編輯頁都向伺服器取最新資料，不套用 Next 的用戶端路由快取 */}
                <a
                  href={`/admin/services/${service.id}${querySuffix}`}
                  className={`${styles.rowLink} ${
                    service.is_active ? "" : styles.rowLinkDisabled
                  }`}
                >
                  <span className={styles.rowMain}>
                    <span className={styles.nameLine}>
                      <span
                        className={`${styles.serviceName} ${
                          service.is_active ? "" : styles.disabledText
                        }`}
                      >
                        {service.name}
                        {service.is_active ? "" : "（已停用）"}
                      </span>
                      {service.consult_first && (
                        <span className={styles.tagConsult}>先諮詢</span>
                      )}
                      {!service.is_displayed && (
                        <span className={styles.tagHidden}>未顯示</span>
                      )}
                    </span>
                    <span
                      className={`${styles.serviceMeta} ${
                        service.is_active ? "" : styles.disabledText
                      }`}
                    >
                      {service.path} · {service.duration} 分鐘
                    </span>
                  </span>
                  <span
                    className={`${styles.servicePrice} ${
                      service.is_active ? "" : styles.disabledText
                    }`}
                  >
                    {service.priceLabel}
                  </span>
                  <span
                    className={`${styles.rowChevron} ${
                      service.is_active ? "" : styles.disabledText
                    }`}
                    aria-hidden="true"
                  >
                    ›
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
