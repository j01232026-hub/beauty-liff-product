"use client";

import { useMemo, useState } from "react";
import {
  buildAdminCategoryTree,
  type AdminCategoryRow,
  type AdminServiceRow,
} from "@/lib/service-admin";
import { getCategoryColorVar } from "@/lib/theme";
import CategoryFormSheet from "./category-form-sheet";
import ServiceRow from "./service-row";
import styles from "./service-manager.module.css";

type ServiceManagerClientProps = {
  categories: AdminCategoryRow[];
  services: AdminServiceRow[];
  initialOpenRootId: string | null;
  notice: string | null;
  noticeType: "success" | "error";
  version: string;
};

type SheetState = {
  version: string;
  mode: { type: "create" } | { type: "edit"; id: string };
} | null;

function MagnifierIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.2 4.2" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export default function ServiceManagerClient({
  categories,
  services,
  initialOpenRootId,
  notice,
  noticeType,
  version,
}: ServiceManagerClientProps) {
  const [query, setQuery] = useState("");
  const [openRootId, setOpenRootId] = useState<string | null>(
    initialOpenRootId &&
      categories.some(
        (category) => category.id === initialOpenRootId && !category.parent_id,
      )
      ? initialOpenRootId
      : null,
  );
  const [sheet, setSheet] = useState<SheetState>(null);

  const tree = useMemo(() => buildAdminCategoryTree(categories), [categories]);

  const directCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const service of services) {
      counts[service.category_id] = (counts[service.category_id] ?? 0) + 1;
    }
    return counts;
  }, [services]);

  const totalCounts = useMemo(() => {
    const totals = new Map<string, number>();
    const compute = (categoryId: string): number => {
      const cached = totals.get(categoryId);
      if (cached !== undefined) return cached;
      let total = directCounts[categoryId] ?? 0;
      for (const child of tree.childrenMap.get(categoryId) ?? []) {
        total += compute(child.id);
      }
      totals.set(categoryId, total);
      return total;
    };
    for (const category of categories) compute(category.id);
    return totals;
  }, [categories, directCounts, tree]);

  const rootIndexMap = useMemo(
    () => new Map(tree.roots.map((root, index) => [root.id, index])),
    [tree.roots],
  );

  const colorById = useMemo(
    () =>
      new Map(
        services.map((service, index) => [
          service.id,
          getCategoryColorVar(index),
        ]),
      ),
    [services],
  );

  const keyword = query.trim().toLowerCase();
  const matchedServices = useMemo(() => {
    if (!keyword) return [];
    return services.filter((service) =>
      service.name.toLowerCase().includes(keyword),
    );
  }, [keyword, services]);

  const mode = sheet && sheet.version === version ? sheet.mode : null;
  const editingCategory =
    mode?.type === "edit"
      ? (tree.byId.get(mode.id) ?? null)
      : null;

  const openCreateSheet = () => {
    setSheet({ version, mode: { type: "create" } });
  };
  const openEditSheet = (id: string) => {
    setSheet({ version, mode: { type: "edit", id } });
  };
  const closeSheet = () => setSheet(null);

  return (
    <div className={styles.page}>
      <header className={styles.pageHeader}>
        <div className={styles.headerText}>
          <h1 className={styles.pageTitle}>服務管理</h1>
        </div>
        <button
          type="button"
          className={styles.primaryCapsule}
          onClick={openCreateSheet}
        >
          ＋ 新增分類
        </button>
      </header>

      {notice && (
        <p
          className={
            noticeType === "success" ? styles.noticeSuccess : styles.noticeError
          }
          role={noticeType === "error" ? "alert" : "status"}
        >
          {notice}
        </p>
      )}

      <div className={styles.searchBox}>
        <span className={styles.searchIcon}>
          <MagnifierIcon />
        </span>
        <input
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜尋服務項目"
          aria-label="搜尋服務項目"
          className={styles.searchInput}
        />
        {query && (
          <button
            type="button"
            className={styles.searchClear}
            onClick={() => setQuery("")}
            aria-label="清除搜尋"
          >
            ✕
          </button>
        )}
      </div>

      {keyword ? (
        <section className={styles.searchResults} aria-label="搜尋結果">
          <div className={styles.searchSummary}>
            <span>
              搜尋結果 {matchedServices.length} 項
              <span className={styles.searchKeyword}>「{query.trim()}」</span>
            </span>
            <button
              type="button"
              className={styles.textButton}
              onClick={() => setQuery("")}
            >
              清除搜尋
            </button>
          </div>

          {matchedServices.length === 0 ? (
            <div className={styles.emptyCard}>
              <p className={styles.emptyTitle}>
                找不到符合「{query.trim()}」的服務項目
              </p>
              <p className={styles.emptyText}>
                試試其他關鍵字，或清除搜尋回到分類樹。
              </p>
              <button
                type="button"
                className={styles.secondaryCapsule}
                onClick={() => setQuery("")}
              >
                清除搜尋
              </button>
            </div>
          ) : (
            <div className={styles.serviceList}>
              {matchedServices.map((service) => (
                <ServiceRow
                  key={service.id}
                  service={service}
                  placeholderColor={
                    colorById.get(service.id) ?? "var(--cat-1)"
                  }
                  href={`/admin/services/${service.id}?category=${encodeURIComponent(service.category_id)}`}
                />
              ))}
            </div>
          )}
        </section>
      ) : tree.roots.length === 0 ? (
        <div className={styles.emptyCard}>
          <p className={styles.emptyTitle}>目前尚無分類</p>
          <p className={styles.emptyText}>
            點右上角「＋ 新增分類」建立第一個大分類，再往下新增次分類與服務項目。
          </p>
        </div>
      ) : (
        <div className={styles.rootList}>
          {tree.roots.map((root, rootIndex) => {
            const children = tree.childrenMap.get(root.id) ?? [];
            const directServices = services.filter(
              (service) => service.category_id === root.id,
            );
            const total = totalCounts.get(root.id) ?? 0;
            const isOpen = openRootId === root.id;
            const initial = root.name.trim().slice(0, 1) || "分";
            const color = getCategoryColorVar(
              rootIndexMap.get(root.id) ?? rootIndex,
            );

            return (
              <article
                key={root.id}
                className={`${styles.rootCard} ${
                  isOpen ? styles.rootCardOpen : ""
                } ${root.is_active ? "" : styles.rootCardInactive}`}
              >
                <div className={styles.rootHead}>
                  <button
                    type="button"
                    className={styles.rootToggle}
                    onClick={() =>
                      setOpenRootId((current) =>
                        current === root.id ? null : root.id,
                      )
                    }
                    aria-expanded={isOpen}
                    aria-controls={`root-panel-${root.id}`}
                  >
                    <span
                      className={styles.categoryThumb}
                      style={root.image_url ? undefined : { background: color }}
                    >
                      {root.image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={root.image_url}
                          alt=""
                          loading="lazy"
                          className={styles.categoryThumbImage}
                        />
                      ) : (
                        <span
                          className={styles.categoryInitial}
                          aria-hidden="true"
                        >
                          {initial}
                        </span>
                      )}
                    </span>

                    <span className={styles.rootInfo}>
                      <span className={styles.rootNameLine}>
                        <span className={styles.rootName}>{root.name}</span>
                        {!root.is_active && (
                          <span className={styles.inactiveTag}>已停用</span>
                        )}
                      </span>
                      <span className={styles.rootMeta}>
                        {children.length} 個次分類・{total} 個項目
                      </span>
                    </span>

                    <span
                      className={`${styles.expandArrow} ${
                        isOpen ? styles.expandArrowOpen : ""
                      }`}
                      aria-hidden="true"
                    >
                      <ChevronIcon />
                    </span>
                  </button>

                  <button
                    type="button"
                    className={styles.editIconButton}
                    onClick={() => openEditSheet(root.id)}
                    aria-label={`編輯分類 ${root.name}`}
                    title="編輯分類"
                  >
                    <PencilIcon />
                  </button>
                </div>

                {isOpen && (
                  <div
                    id={`root-panel-${root.id}`}
                    className={styles.rootPanel}
                  >
                    {children.length > 0 && (
                      <div className={styles.subList}>
                        {children.map((child) => {
                          const count = directCounts[child.id] ?? 0;
                          return (
                            <div
                              key={child.id}
                              className={`${styles.subRow} ${
                                child.is_active ? "" : styles.subRowInactive
                              }`}
                            >
                              <a
                                href={`/admin/services?category=${encodeURIComponent(child.id)}`}
                                className={styles.subLink}
                              >
                                <span className={styles.subName}>
                                  {child.name}
                                  {!child.is_active && (
                                    <span className={styles.inactiveTag}>
                                      已停用
                                    </span>
                                  )}
                                </span>
                                <span className={styles.subMeta}>
                                  {count} 項
                                </span>
                                <span
                                  className={styles.subChevron}
                                  aria-hidden="true"
                                >
                                  ›
                                </span>
                              </a>
                              <button
                                type="button"
                                className={styles.subEditButton}
                                onClick={() => openEditSheet(child.id)}
                                aria-label={`編輯次分類 ${child.name}`}
                                title="編輯次分類"
                              >
                                <PencilIcon />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {(children.length === 0 || directServices.length > 0) && (
                      <div className={styles.directSection}>
                        <div className={styles.directHeader}>
                          <span className={styles.directLabel}>
                            {children.length === 0
                              ? "直接掛在此大分類的服務"
                              : "未歸入次分類的服務"}
                          </span>
                          <a
                            href={`/admin/services/new?category=${encodeURIComponent(root.id)}`}
                            className={styles.smallAddButton}
                          >
                            ＋ 新增服務
                          </a>
                        </div>

                        {directServices.length > 0 ? (
                          <div className={styles.serviceList}>
                            {directServices.map((service) => (
                              <ServiceRow
                                key={service.id}
                                service={service}
                                placeholderColor={
                                  colorById.get(service.id) ?? "var(--cat-1)"
                                }
                                href={`/admin/services/${service.id}?category=${encodeURIComponent(service.category_id)}`}
                              />
                            ))}
                          </div>
                        ) : (
                          <div className={styles.directEmpty}>
                            <p className={styles.directEmptyTitle}>
                              這個大分類還沒有服務項目
                            </p>
                            <p className={styles.emptyText}>
                              可以直接新增服務，或編輯大分類新增次分類。
                            </p>
                            <a
                              href={`/admin/services/new?category=${encodeURIComponent(root.id)}`}
                              className={styles.secondaryCapsule}
                            >
                              新增第一個服務
                            </a>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {mode && (mode.type === "create" || editingCategory) && (
        <CategoryFormSheet
          mode={mode.type === "edit" ? "edit" : "create"}
          category={editingCategory ?? undefined}
          categories={categories}
          directCounts={directCounts}
          onClose={closeSheet}
        />
      )}
    </div>
  );
}
