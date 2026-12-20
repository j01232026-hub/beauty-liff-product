import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import DeleteCategoryButton from "./delete-button";
import {
  createCategoryAction,
  deleteCategoryAction,
  toggleCategoryAction,
  updateCategoryAction,
} from "./actions";
import styles from "./categories.module.css";

export const instant = false;

type Category = {
  id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  is_active: boolean;
};

type CategoriesPageProps = {
  searchParams: Promise<{ type?: string; notice?: string }>;
};

export default async function AdminCategoriesPage({
  searchParams,
}: CategoriesPageProps) {
  await connection();
  await requireAdmin();

  const params = await searchParams;
  const notice =
    typeof params.notice === "string" && params.notice ? params.notice : null;
  const noticeType = params.type === "success" ? "success" : "error";

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let shopName = "";
  let categories: Category[] = [];

  if (!supabase) {
    loadError =
      "尚未設定 Supabase 環境變數（NEXT_PUBLIC_SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY）。";
  } else {
    const { data: shop, error: shopError } = await supabase
      .from("shops")
      .select("id, name")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (shopError || !shop) {
      loadError = "目前無法讀取店家資料，請確認資料庫已建立並執行種子資料。";
    } else {
      shopName = String(shop.name);
      const { data, error } = await supabase
        .from("service_categories")
        .select("id, parent_id, name, sort_order, is_active")
        .eq("shop_id", shop.id)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });

      if (error) {
        loadError = "讀取分類資料時發生錯誤，請稍後再試。";
      } else {
        categories = (data ?? []) as Category[];
      }
    }
  }

  const byId = new Map(categories.map((category) => [category.id, category]));
  const childrenMap = new Map<string | null, Category[]>();
  for (const category of categories) {
    const parentKey =
      category.parent_id && byId.has(category.parent_id)
        ? category.parent_id
        : null;
    const siblings = childrenMap.get(parentKey) ?? [];
    siblings.push(category);
    childrenMap.set(parentKey, siblings);
  }

  const roots = childrenMap.get(null) ?? [];
  const selectableParents: { id: string; label: string }[] = [];
  for (const root of roots) {
    selectableParents.push({ id: root.id, label: root.name });
    for (const child of childrenMap.get(root.id) ?? []) {
      selectableParents.push({ id: child.id, label: `└ ${child.name}` });
    }
  }

  function renderBranch(parentId: string | null, depth: number) {
    const nodes = childrenMap.get(parentId) ?? [];
    if (nodes.length === 0) return null;

    return (
      <ul className={styles.treeList}>
        {nodes.map((node) => (
          <li key={node.id} className={styles.treeItem}>
            <div
              className={styles.row}
              style={{ marginLeft: `${depth * 16}px` }}
            >
              <div className={styles.rowTitleLine}>
                <span className={styles.categoryName}>{node.name}</span>
                <span
                  className={
                    node.is_active ? styles.badgeActive : styles.badgeInactive
                  }
                >
                  {node.is_active ? "啟用" : "停用"}
                </span>
              </div>
              <p className={styles.rowMeta}>排序值：{node.sort_order}</p>
              <div className={styles.rowActions}>
                <details className={styles.editDetails}>
                  <summary className={styles.actionButton}>編輯</summary>
                  <form action={updateCategoryAction} className={styles.editForm}>
                    <input type="hidden" name="categoryId" value={node.id} />
                    <label className={styles.field}>
                      <span>名稱</span>
                      <input
                        name="name"
                        defaultValue={node.name}
                        className={styles.input}
                        required
                        maxLength={100}
                      />
                    </label>
                    <label className={styles.field}>
                      <span>排序值</span>
                      <input
                        name="sortOrder"
                        type="number"
                        step={1}
                        defaultValue={node.sort_order}
                        className={styles.input}
                      />
                    </label>
                    <button type="submit" className={styles.primaryButton}>
                      儲存變更
                    </button>
                  </form>
                </details>
                <form action={toggleCategoryAction}>
                  <input type="hidden" name="categoryId" value={node.id} />
                  <input
                    type="hidden"
                    name="nextActive"
                    value={node.is_active ? "false" : "true"}
                  />
                  <button type="submit" className={styles.actionButton}>
                    {node.is_active ? "停用" : "啟用"}
                  </button>
                </form>
                <form action={deleteCategoryAction}>
                  <input type="hidden" name="categoryId" value={node.id} />
                  <DeleteCategoryButton
                    categoryName={node.name}
                    className={styles.dangerButton}
                  />
                </form>
              </div>
            </div>
            {renderBranch(node.id, depth + 1)}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className={styles.content}>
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

      {loadError ? (
        <section className={styles.loadError} role="alert">
          {loadError}
        </section>
      ) : (
        <>
          <section className={styles.card}>
            <h2 className={styles.sectionTitle}>分類維護｜{shopName}</h2>
            <h3 className={styles.subTitle}>新增分類</h3>
            <form action={createCategoryAction} className={styles.createForm}>
              <label className={styles.field}>
                <span>分類名稱</span>
                <input
                  name="name"
                  className={styles.input}
                  required
                  maxLength={100}
                  placeholder="例如：熱蠟美肌"
                />
              </label>
              <label className={styles.field}>
                <span>父層分類</span>
                <select
                  name="parentId"
                  className={styles.input}
                  defaultValue=""
                >
                  <option value="">無（建立為大分類）</option>
                  {selectableParents.map((parent) => (
                    <option key={parent.id} value={parent.id}>
                      {parent.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.field}>
                <span>排序值</span>
                <input
                  name="sortOrder"
                  type="number"
                  step={1}
                  defaultValue={0}
                  className={styles.input}
                />
              </label>
              <button type="submit" className={styles.primaryButton}>
                新增分類
              </button>
            </form>
            <p className={styles.hint}>
              分類最多三層（大分類 › 子分類 › 第三層）；第三層分類不會出現在父層選單中。
            </p>
          </section>

          <section className={styles.card}>
            <h2 className={styles.sectionTitle}>分類樹</h2>
            {categories.length === 0 ? (
              <p className={styles.empty}>目前尚無分類，請先新增。</p>
            ) : (
              renderBranch(null, 0)
            )}
          </section>
        </>
      )}
    </div>
  );
}
