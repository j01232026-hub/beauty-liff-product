import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { loadPortfolioAdminData } from "./data";
import PortfolioManager from "./portfolio-manager";
import styles from "./portfolio.module.css";

export const instant = false;
export const prefetch = "force-disabled";

function firstParam(value: string | string[] | undefined): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return null;
}

export default async function AdminPortfolioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  await requireAdmin();

  let params: Record<string, string | string[] | undefined> = {};
  try {
    params = (await searchParams) ?? {};
  } catch {
    params = {};
  }
  const noticeParam = firstParam(params.notice);
  const initialNotice = noticeParam ? noticeParam.slice(0, 200) : null;

  const data = await loadPortfolioAdminData();

  return (
    <div className={styles.content}>
      {data.loadError ? (
        <section className={styles.errorBox} role="alert">
          {data.loadError}
        </section>
      ) : (
        <PortfolioManager
          shopName={data.shopName}
          initialItems={data.items}
          services={data.services}
          categories={data.categories}
          initialNotice={initialNotice}
        />
      )}
    </div>
  );
}
