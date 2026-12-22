import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { loadPortfolioAdminData } from "../data";
import PortfolioEditForm from "../portfolio-edit-form";
import styles from "../portfolio.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function AdminPortfolioEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  await requireAdmin();

  let rawId = "";
  try {
    rawId = (await params)?.id ?? "";
  } catch {
    rawId = "";
  }
  let itemId = rawId;
  try {
    itemId = decodeURIComponent(rawId);
  } catch {
    itemId = rawId;
  }

  const data = await loadPortfolioAdminData();
  const item = data.items.find((entry) => entry.id === itemId) ?? null;

  return (
    <div className={styles.content}>
      {data.loadError ? (
        <section className={styles.errorBox} role="alert">
          {data.loadError}
        </section>
      ) : !item ? (
        <section className={styles.emptyState}>
          <p className={styles.emptyTitle}>找不到這件作品</p>
          <p className={styles.emptyText}>
            作品可能已被刪除，請回到作品牆重新選擇。
          </p>
          <Link
            href="/admin/portfolio"
            prefetch={false}
            className={styles.primaryCapsule}
          >
            返回作品牆
          </Link>
        </section>
      ) : (
        <PortfolioEditForm
          item={item}
          services={data.services}
          staff={data.staff}
          categories={data.categories}
          customTags={data.customTags}
        />
      )}
    </div>
  );
}
