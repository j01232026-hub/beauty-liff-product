"use client";

import { useMemo, useState, type ReactNode } from "react";
import { getCategoryColorVar } from "@/lib/theme";
import {
  createCategoryAction,
  deleteCategoryAction,
  moveCategoryAction,
  updateCategoryAction,
} from "./actions";
import DeleteCategoryButton from "./delete-button";
import ServiceImageField from "../service-image-field";
import styles from "./categories.module.css";

export type CategoryItem = {
  id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  is_active: boolean;
  image_url: string | null;
  service_total: number;
};

type CategoriesManagerProps = {
  categories: CategoryItem[];
  shopName: string;
  version: string;
};

type SheetMode = { type: "add" } | { type: "edit"; id: string };
type SheetState = { version: string; mode: SheetMode } | null;

type FlatRow = {
  node: CategoryItem;
  depth: number;
  rootIndex: number;
};

export default function CategoriesManager({
  categories,
  shopName,
  version,
}: CategoriesManagerProps) {
  const [query, setQuery] = useState("");
  const [sheet, setSheet] = useState<SheetState>(null);

  // 伺服器 action 重新導向後 version 會改變，舊的彈窗狀態自動視為關閉
  const mode: SheetMode | null =
    sheet && sheet.version === version ? sheet.mode : null;

  const openSheet = (nextMode: SheetMode) => {
    setSheet({ version, mode: nextMode });
  };

  const closeSheet = () => {
    setSheet(null);
  };

  const { byId, childrenMap, roots, rootIndexMap } = useMemo(() => {
    const map = new Map(categories.map((item) => [item.id, item]));
    const childMap = new Map<string | null, CategoryItem[]>();

    for (const item of categories) {
      const parentKey =
        item.parent_id && map.has(item.parent_id) ? item.parent_id : null;
      const siblings = childMap.get(parentKey) ?? [];
      siblings.push(item);
      childMap.set(parentKey, siblings);
    }

    const rootList = childMap.get(null) ?? [];
    const rootIdx = new Map(rootList.map((item, index) => [item.id, index]));

    return {
      byId: map,
      childrenMap: childMap,
      roots: rootList,
      rootIndexMap: rootIdx,
    };
  }, [categories]);

  const visibleIds = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return null;

    const matched = categories.filter((item) =>
      item.name.toLowerCase().includes(keyword),
    );
    const ids = new Set<string>();

    const addAncestors = (id: string) => {
      let current = byId.get(id);
      while (current && current.parent_id && byId.has(current.parent_id)) {
        ids.add(current.parent_id);
        current = byId.get(current.parent_id);
      }
    };

    const addDescendants = (id: string) => {
      for (const child of childrenMap.get(id) ?? []) {
        ids.add(child.id);
        addDescendants(child.id);
      }
    };

    for (const item of matched) {
      ids.add(item.id);
      addAncestors(item.id);
      addDescendants(item.id);
    }

    return ids;
  }, [query, categories, byId, childrenMap]);

  const rows = useMemo(() => {
    const result: FlatRow[] = [];

    const walk = (parentId: string | null, depth: number) => {
      for (const node of childrenMap.get(parentId) ?? []) {
        if (visibleIds && !visibleIds.has(node.id)) continue;

        let rootIndex = 0;
        if (depth === 0) {
          rootIndex = rootIndexMap.get(node.id) ?? 0;
        } else {
          let current: CategoryItem | undefined = node;
          while (
            current &&
            current.parent_id &&
            byId.has(current.parent_id)
          ) {
            current = byId.get(current.parent_id);
          }
          rootIndex = current ? (rootIndexMap.get(current.id) ?? 0) : 0;
        }

        result.push({ node, depth, rootIndex });
        walk(node.id, depth + 1);
      }
    };

    walk(null, 0);
    return result;
  }, [childrenMap, visibleIds, byId, rootIndexMap]);

  const getLevel = (id: string): number => {
    let level = 1;
    let current = byId.get(id);
    const seen = new Set<string>();
    while (
      current &&
      current.parent_id &&
      byId.has(current.parent_id) &&
      !seen.has(current.id)
    ) {
      seen.add(current.id);
      level += 1;
      current = byId.get(current.parent_id);
    }
    return level;
  };

  const isDescendant = (candidateId: string, ancestorId: string): boolean => {
    let current = byId.get(candidateId);
    const seen = new Set<string>();
    while (current && current.parent_id) {
      if (current.parent_id === ancestorId) return true;
      if (seen.has(current.id)) return false;
      seen.add(current.id);
      current = byId.get(current.parent_id);
    }
    return false;
  };

  const getParentKey = (item: CategoryItem): string | null =>
    item.parent_id && byId.has(item.parent_id) ? item.parent_id : null;

  const editing = mode?.type === "edit" ? (byId.get(mode.id) ?? null) : null;

  const addParentOptions = useMemo(() => {
    const options: { id: string; label: string }[] = [];
    for (const root of roots) {
      options.push({ id: root.id, label: root.name });
      for (const child of childrenMap.get(root.id) ?? []) {
        options.push({ id: child.id, label: `└ ${child.name}` });
      }
    }
    return options;
  }, [roots, childrenMap]);

  const editParentOptions: { id: string; label: string }[] = [];
  if (editing) {
    const editingHasChildren = (childrenMap.get(editing.id)?.length ?? 0) > 0;
    const eligible = (candidate: CategoryItem) => {
      if (candidate.id === editing.id) return false;
      if (isDescendant(candidate.id, editing.id)) return false;
      const level = getLevel(candidate.id);
      if (level >= 3) return false;
      if (level === 2 && editingHasChildren) return false;
      return true;
    };

    for (const root of roots) {
      if (eligible(root)) {
        editParentOptions.push({ id: root.id, label: root.name });
      }
      for (const child of childrenMap.get(root.id) ?? []) {
        if (eligible(child)) {
          editParentOptions.push({ id: child.id, label: `└ ${child.name}` });
        }
      }
    }
  }

  const siblingsOf = (item: CategoryItem): CategoryItem[] =>
    childrenMap.get(getParentKey(item)) ?? [];

  let sheetContent: ReactNode = null;
  if (mode?.type === "add") {
    sheetContent = (
      <>
        <div className={styles.sheetHeader}>
          <h2 className={styles.sheetTitle}>新增分類</h2>
          <button
            type="button"
            className={styles.sheetClose}
            onClick={closeSheet}
          >
            關閉
          </button>
        </div>
        <form action={createCategoryAction} className={styles.form}>
          <label className={styles.field}>
            <span>分類名稱</span>
            <input
              name="name"
              className={styles.input}
              required
              maxLength={100}
              placeholder="請輸入分類名稱"
            />
          </label>
          <label className={styles.field}>
            <span>父層分類</span>
            <select name="parentId" className={styles.input} defaultValue="">
              <option value="">無（建立為大分類）</option>
              {addParentOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <ServiceImageField />
          <p className={styles.hint}>
            分類最多三層；新增後會排在該層最後。
          </p>
          <button type="submit" className={styles.primaryButton}>
            新增分類
          </button>
        </form>
      </>
    );
  } else if (editing) {
    const siblings = siblingsOf(editing);
    const index = siblings.findIndex((item) => item.id === editing.id);
    const isFirst = index <= 0;
    const isLast = index === siblings.length - 1;

    sheetContent = (
      <>
        <div className={styles.sheetHeader}>
          <h2 className={styles.sheetTitle}>編輯分類</h2>
          <button
            type="button"
            className={styles.sheetClose}
            onClick={closeSheet}
          >
            關閉
          </button>
        </div>
        <form action={updateCategoryAction} className={styles.form}>
          <input type="hidden" name="categoryId" value={editing.id} />
          <label className={styles.field}>
            <span>分類名稱</span>
            <input
              name="name"
              defaultValue={editing.name}
              className={styles.input}
              required
              maxLength={100}
            />
          </label>
          <label className={styles.field}>
            <span>父層分類</span>
            <select
              name="parentId"
              defaultValue={editing.parent_id ?? ""}
              className={styles.input}
            >
              <option value="">無（大分類）</option>
              {editParentOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <ServiceImageField
            key={editing.id}
            initialUrl={editing.image_url}
          />
          <label className={styles.switchRow}>
            <span>啟用狀態</span>
            <span className={styles.switchControl}>
              <input
                type="checkbox"
                name="isActive"
                value="true"
                defaultChecked={editing.is_active}
                className={styles.switchInput}
              />
              <span className={styles.switchTrack} aria-hidden="true">
                <span className={styles.switchKnob} />
              </span>
            </span>
          </label>
          <div className={styles.moveRow}>
            <button
              type="submit"
              formAction={moveCategoryAction}
              name="direction"
              value="up"
              className={styles.secondaryButton}
              disabled={isFirst}
            >
              ↑ 上移
            </button>
            <button
              type="submit"
              formAction={moveCategoryAction}
              name="direction"
              value="down"
              className={styles.secondaryButton}
              disabled={isLast}
            >
              ↓ 下移
            </button>
          </div>
          <button type="submit" className={styles.primaryButton}>
            儲存變更
          </button>
        </form>
        <form action={deleteCategoryAction} className={styles.deleteForm}>
          <input type="hidden" name="categoryId" value={editing.id} />
          <DeleteCategoryButton
            categoryName={editing.name}
            className={styles.deleteButton}
          />
        </form>
      </>
    );
  }

  return (
    <>
      <div>
        <h1 className={styles.pageTitle}>服務分類</h1>
        <p className={styles.shopName}>{shopName}</p>
      </div>

      <div className={styles.toolbar}>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜尋分類名稱"
          aria-label="搜尋分類名稱"
          className={styles.searchInput}
        />
        <button
          type="button"
          className={styles.addButton}
          onClick={() => openSheet({ type: "add" })}
        >
          ＋ 新增
        </button>
      </div>

      <section className={styles.listCard}>
        {rows.length === 0 ? (
          <p className={styles.empty}>
            {query.trim()
              ? `找不到符合「${query.trim()}」的分類。`
              : "目前尚無分類，請點「＋ 新增」建立。"}
          </p>
        ) : (
          <ul className={styles.list}>
            {rows.map(({ node, depth, rootIndex }) => {
              const color = node.is_active
                ? getCategoryColorVar(rootIndex)
                : "#d8d0c9";
              return (
                <li key={node.id} className={styles.listItem}>
                  <div className={styles.rowContainer}>
                    <a
                      href={`/admin/services?category=${encodeURIComponent(node.id)}`}
                      className={styles.rowLink}
                      style={{ paddingLeft: `${16 + depth * 20}px` }}
                    >
                      {depth > 0 && (
                        <span
                          className={styles.branchLine}
                          style={{ left: `${16 + (depth - 1) * 20 + 5}px` }}
                          aria-hidden="true"
                        />
                      )}
                      {depth === 0 && (
                        <span
                          className={styles.colorBar}
                          style={{ background: color }}
                          aria-hidden="true"
                        />
                      )}
                      <span
                        className={`${styles.rowName} ${
                          depth === 0 ? styles.rowNameRoot : ""
                        } ${node.is_active ? "" : styles.rowDisabledText}`}
                      >
                        {node.name}
                        {node.is_active ? "" : "（已停用）"}
                      </span>
                      <span
                        className={`${styles.rowCount} ${
                          node.is_active ? "" : styles.rowDisabledText
                        }`}
                      >
                        {node.service_total} 項
                      </span>
                      <span
                        className={`${styles.rowChevron} ${
                          node.is_active ? "" : styles.rowDisabledText
                        }`}
                        aria-hidden="true"
                      >
                        ›
                      </span>
                    </a>
                    <button
                      type="button"
                      className={styles.editIconButton}
                      onClick={() => openSheet({ type: "edit", id: node.id })}
                      aria-label={`編輯 ${node.name}`}
                      title="編輯分類"
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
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
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {mode && sheetContent && (
        <div className={styles.overlay} onClick={closeSheet}>
          <div
            className={styles.sheet}
            role="dialog"
            aria-modal="true"
            aria-label={mode.type === "add" ? "新增分類" : "編輯分類"}
            onClick={(event) => event.stopPropagation()}
          >
            {sheetContent}
          </div>
        </div>
      )}
    </>
  );
}
