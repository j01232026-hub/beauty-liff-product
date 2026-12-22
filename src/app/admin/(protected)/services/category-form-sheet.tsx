"use client";

import {
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";
import type { AdminCategoryRow } from "@/lib/service-admin";
import {
  createCategoryAction,
  deleteCategoryAction,
  moveCategoryAction,
  updateCategoryAction,
} from "../categories/actions";
import DeleteCategoryButton from "../categories/delete-button";
import ServiceImageField from "../service-image-field";
import styles from "./service-manager.module.css";

type CategoryFormSheetProps = {
  mode: "create" | "edit";
  category?: AdminCategoryRow;
  categories: AdminCategoryRow[];
  directCounts: Record<string, number>;
  onClose: () => void;
};

function SubmitButton({
  children,
  className,
  disabled,
}: {
  children: ReactNode;
  className: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending || disabled}>
      {pending ? "儲存中…" : children}
    </button>
  );
}

export default function CategoryFormSheet({
  mode,
  category,
  categories,
  directCounts,
  onClose,
}: CategoryFormSheetProps) {
  const [parentId, setParentId] = useState(category?.parent_id ?? "");
  const [clientError, setClientError] = useState<string | null>(null);

  const roots = useMemo(
    () => categories.filter((item) => !item.parent_id),
    [categories],
  );
  const editingId = mode === "edit" ? category?.id : undefined;
  const editingHasChildren = editingId
    ? categories.some((item) => item.parent_id === editingId)
    : false;
  const parentOptions = roots.filter((root) => {
    if (root.id === editingId) return false;
    return true;
  });
  const parentLocked = mode === "edit" && editingHasChildren;

  const siblings = useMemo(() => {
    if (!category) return [];
    const key = category.parent_id ?? null;
    return categories.filter((item) => (item.parent_id ?? null) === key);
  }, [categories, category]);

  const index = category
    ? siblings.findIndex((item) => item.id === category.id)
    : -1;
  const isFirst = index <= 0;
  const isLast = index === siblings.length - 1;

  const selectedParent = parentId
    ? categories.find((item) => item.id === parentId) ?? null
    : null;
  const parentDirectCount = parentId ? (directCounts[parentId] ?? 0) : 0;
  const parentWarning =
    parentDirectCount > 0 && selectedParent
      ? `「${selectedParent.name}」目前有直接掛載的 ${parentDirectCount} 個服務項目，請先將項目歸入次分類或搬移後，再新增次分類。`
      : null;

  const handleCreateOrUpdateSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (parentWarning) {
      event.preventDefault();
      setClientError(parentWarning);
      return;
    }
    setClientError(null);
  };

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-label={mode === "create" ? "新增分類" : "編輯分類"}
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.sheetHeader}>
          <h2 className={styles.sheetTitle}>
            {mode === "create" ? "新增分類" : "編輯分類"}
          </h2>
          <button
            type="button"
            className={styles.sheetClose}
            onClick={onClose}
          >
            關閉
          </button>
        </div>

        {mode === "create" ? (
          <form
            action={createCategoryAction}
            className={styles.sheetForm}
            onSubmit={handleCreateOrUpdateSubmit}
          >
            <label className={styles.field}>
              <span>分類名稱</span>
              <input
                name="name"
                className={styles.input}
                required
                maxLength={100}
                placeholder="例如：眉毛、基礎保養"
              />
            </label>

            <label className={styles.field}>
              <span>父層分類</span>
              <select
                name="parentId"
                className={styles.input}
                value={parentId}
                onChange={(event) => {
                  setParentId(event.target.value);
                  setClientError(null);
                }}
              >
                <option value="">無（建立為大分類）</option>
                {parentOptions.map((root) => (
                  <option key={root.id} value={root.id}>
                    {root.name}
                  </option>
                ))}
              </select>
            </label>

            {parentWarning && (
              <p className={styles.inlineWarning} role="alert">
                {parentWarning}
              </p>
            )}

            <div className={styles.imageFieldWrap}>
              <ServiceImageField />
            </div>

            <label className={styles.switchRow}>
              <span>啟用狀態</span>
              <span className={styles.switchControl}>
                <input
                  type="hidden"
                  name="activeFieldPresent"
                  value="1"
                />
                <input
                  type="checkbox"
                  name="isActive"
                  value="true"
                  defaultChecked
                  className={styles.switchInput}
                />
                <span className={styles.switchTrack} aria-hidden="true">
                  <span className={styles.switchKnob} />
                </span>
              </span>
            </label>

            <p className={styles.sheetHint}>
              分類只支援大分類與次分類兩層；新增後會排在該層最後，可用編輯調整排序。
            </p>

            {clientError && (
              <p className={styles.inlineWarning} role="alert">
                {clientError}
              </p>
            )}

            <SubmitButton className={styles.sheetPrimaryButton}>
              {mode === "create" ? "新增分類" : "儲存變更"}
            </SubmitButton>
          </form>
        ) : (
          <>
            <form
              action={updateCategoryAction}
              className={styles.sheetForm}
              onSubmit={handleCreateOrUpdateSubmit}
            >
              <input type="hidden" name="categoryId" value={category?.id} />
              <label className={styles.field}>
                <span>分類名稱</span>
                <input
                  name="name"
                  defaultValue={category?.name ?? ""}
                  className={styles.input}
                  required
                  maxLength={100}
                />
              </label>

              <label className={styles.field}>
                <span>父層分類</span>
                <select
                  name="parentId"
                  className={styles.input}
                  value={parentId}
                  disabled={parentLocked}
                  onChange={(event) => {
                    setParentId(event.target.value);
                    setClientError(null);
                  }}
                >
                  <option value="">無（大分類）</option>
                  {parentOptions.map((root) => (
                    <option key={root.id} value={root.id}>
                      {root.name}
                    </option>
                  ))}
                </select>
              </label>
              {parentLocked && (
                <p className={styles.sheetHint}>
                  此大分類底下已有次分類，不可再移到其他大分類下。
                </p>
              )}

              {parentWarning && (
                <p className={styles.inlineWarning} role="alert">
                  {parentWarning}
                </p>
              )}

              <div className={styles.imageFieldWrap}>
                <ServiceImageField
                  key={category?.id}
                  initialUrl={category?.image_url ?? null}
                />
              </div>

              <label className={styles.switchRow}>
                <span>啟用狀態</span>
                <span className={styles.switchControl}>
                  <input
                    type="checkbox"
                    name="isActive"
                    value="true"
                    defaultChecked={category?.is_active ?? true}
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
                  className={styles.sheetSecondaryButton}
                  disabled={isFirst}
                >
                  ↑ 上移
                </button>
                <button
                  type="submit"
                  formAction={moveCategoryAction}
                  name="direction"
                  value="down"
                  className={styles.sheetSecondaryButton}
                  disabled={isLast}
                >
                  ↓ 下移
                </button>
              </div>
              <p className={styles.sheetHint}>
                調整排序可用上移／下移；停用後客人端不顯示，項目仍會保留。
              </p>

              {clientError && (
                <p className={styles.inlineWarning} role="alert">
                  {clientError}
                </p>
              )}

              <SubmitButton className={styles.sheetPrimaryButton}>
                儲存變更
              </SubmitButton>
            </form>

            <form action={deleteCategoryAction} className={styles.deleteForm}>
              <input type="hidden" name="categoryId" value={category?.id} />
              <DeleteCategoryButton
                categoryName={category?.name ?? "分類"}
                className={styles.dangerButton}
              />
              <p className={styles.sheetHint}>
                底下還有次分類或服務項目時會被擋下，不會連帶刪除服務。
              </p>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
