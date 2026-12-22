import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin-auth";

export const instant = false;

type LegacyCategoriesPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// 舊「分類」頁已合併進「服務管理」，保留舊網址轉址不 404
export default async function LegacyAdminCategoriesPage({
  searchParams,
}: LegacyCategoriesPageProps) {
  await requireAdmin();
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const key of ["type", "notice", "t"] as const) {
    const value = params[key];
    if (typeof value === "string" && value) {
      query.set(key, value);
    }
  }
  const suffix = query.toString();
  redirect(suffix ? `/admin/services?${suffix}` : "/admin/services");
}
