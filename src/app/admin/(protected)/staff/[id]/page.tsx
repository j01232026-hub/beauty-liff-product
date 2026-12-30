import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { parseStaffPermissions } from "@/lib/admin-permissions";
import { resolveShopWorkingRange } from "@/lib/calendar";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import StaffEditForm, {
  type ServiceGroupOption,
  type StaffEditInitial,
} from "./staff-edit-form";
import styles from "./../staff.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type StaffEditPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; type?: string }>;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AdminStaffEditPage({
  params,
  searchParams,
}: StaffEditPageProps) {
  await connection();
  await requireAdmin();

  const { id } = await params;
  const query = await searchParams;
  const notice =
    typeof query.notice === "string" && query.notice ? query.notice : null;
  const noticeType = query.type === "success" ? "success" : "error";

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return (
      <div className={styles.content}>
        <p className={styles.errorBox} role="alert">
          尚未設定 Supabase 環境變數（NEXT_PUBLIC_SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY）。
        </p>
      </div>
    );
  }

  const settings = await getAdminShopSettings();
  const shop = settings ? { id: settings.id, name: settings.name } : null;

  if (!shop) {
    return (
      <div className={styles.content}>
        <p className={styles.errorBox} role="alert">
          目前無法讀取店家資料，請確認資料庫已建立並執行種子資料。
        </p>
      </div>
    );
  }

  const { data: staff } = UUID_PATTERN.test(id)
    ? await supabase
        .from("staff_members")
        .select(
          "id, display_name, is_service_provider, is_active, line_user_id, permissions",
        )
        .eq("id", id)
        .eq("shop_id", shop.id)
        .maybeSingle()
    : { data: null };

  if (!staff) {
    return (
      <div className={styles.content}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/admin/staff" className={styles.backLink}>
          ‹ 返回人員清單
        </a>
        <p className={styles.errorBox} role="alert">
          找不到這位人員，可能已被移除。
        </p>
      </div>
    );
  }

  const [hoursResult, servicesResult, categoriesResult, linksResult] =
    await Promise.all([
      supabase
        .from("staff_working_hours")
        .select("weekday, start_time, end_time, is_working")
        .eq("shop_id", shop.id)
        .eq("staff_id", id),
      supabase
        .from("services")
        .select("id, category_id, name, duration_minutes, sort_order, created_at")
        .eq("shop_id", shop.id)
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("service_categories")
        .select("id, parent_id, name, sort_order, created_at")
        .eq("shop_id", shop.id)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("staff_services")
        .select("service_id, duration_minutes")
        .eq("shop_id", shop.id)
        .eq("staff_id", id),
    ]);

  if (
    hoursResult.error ||
    servicesResult.error ||
    categoriesResult.error ||
    linksResult.error
  ) {
    return (
      <div className={styles.content}>
        <p className={styles.errorBox} role="alert">
          讀取人員資料時發生錯誤，請確認已執行人員班表相關 migration。
        </p>
      </div>
    );
  }

  const categories = (categoriesResult.data ?? []) as {
    id: string;
    parent_id: string | null;
    name: string;
    sort_order: number;
  }[];
  const categoryById = new Map(categories.map((row) => [row.id, row]));
  const rootCategories = categories
    .filter((row) => !row.parent_id || !categoryById.has(row.parent_id))
    .sort(
      (a, b) =>
        (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0),
    );
  const rootIndexById = new Map(
    rootCategories.map((row, index) => [row.id, index]),
  );

  const findRootId = (categoryId: string | null): string | null => {
    let current = categoryId ? categoryById.get(categoryId) : undefined;
    let guard = 0;
    while (current?.parent_id && guard < 10) {
      const parent = categoryById.get(current.parent_id);
      if (!parent) break;
      current = parent;
      guard += 1;
    }
    return current?.id ?? null;
  };

  const groupMap = new Map<
    string,
    {
      id: string;
      name: string;
      colorIndex: number;
      services: ServiceGroupOption["services"];
    }
  >();
  for (const root of rootCategories) {
    groupMap.set(root.id, {
      id: root.id,
      name: root.name,
      colorIndex: rootIndexById.get(root.id) ?? 0,
      services: [],
    });
  }
  const uncategorizedKey = "__uncategorized__";
  for (const service of (servicesResult.data ?? []) as {
    id: string;
    category_id: string | null;
    name: string;
    duration_minutes: number;
  }[]) {
    const rootId = findRootId(service.category_id);
    const key = rootId && groupMap.has(rootId) ? rootId : uncategorizedKey;
    let group = groupMap.get(key);
    if (!group) {
      group = {
        id: uncategorizedKey,
        name: "未分類",
        colorIndex: groupMap.size,
        services: [],
      };
      groupMap.set(key, group);
    }
    group.services.push({
      id: service.id,
      name: service.name,
      defaultDuration: service.duration_minutes,
    });
  }
  const serviceGroups = Array.from(groupMap.values()).filter(
    (group) => group.services.length > 0,
  );

  const hoursByWeekday = new Map<
    number,
    { isWorking: boolean; start: string; end: string }
  >();
  for (const row of (hoursResult.data ?? []) as {
    weekday: number;
    start_time: string;
    end_time: string;
    is_working: boolean;
  }[]) {
    hoursByWeekday.set(row.weekday, {
      isWorking: row.is_working,
      start: String(row.start_time).slice(0, 5),
      end: String(row.end_time).slice(0, 5),
    });
  }
  const defaultShift = resolveShopWorkingRange(
    settings?.openTime,
    settings?.closeTime,
  );
  const hours = Array.from({ length: 7 }, (_, weekday) => {
    const row = hoursByWeekday.get(weekday);
    return {
      weekday,
      isWorking: row?.isWorking ?? true,
      start: row?.start ?? defaultShift.start,
      end: row?.end ?? defaultShift.end,
    };
  });

  const serviceDurations: Record<string, number | null> = {};
  for (const row of (linksResult.data ?? []) as {
    service_id: string;
    duration_minutes: number | null;
  }[]) {
    serviceDurations[row.service_id] = row.duration_minutes;
  }

  const parsedPermissions = parseStaffPermissions(
    (staff as { permissions?: unknown }).permissions,
  );
  const initial: StaffEditInitial = {
    id: staff.id,
    name: staff.display_name,
    isServiceProvider: staff.is_service_provider,
    isActive: staff.is_active,
    hours,
    serviceDurations,
    lineBound: Boolean(
      (staff as { line_user_id?: string | null }).line_user_id?.trim(),
    ),
    lineBoundName: (staff as { display_name?: string }).display_name ?? "",
    phone: parsedPermissions.phone,
    avatarUrl: parsedPermissions.linePictureUrl,
    canAccessAdmin: parsedPermissions.adminAccess,
    features: parsedPermissions.features,
  };

  return (
    <div className={`${styles.content} ${styles.editPage}`}>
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

      <header className={styles.editHeader}>
        <div className={styles.headerText}>
          <h1 className={styles.pageTitle}>{staff.display_name}</h1>
          <p className={styles.pageSub}>{shop.name}</p>
        </div>
      </header>

      <StaffEditForm initial={initial} serviceGroups={serviceGroups} />
    </div>
  );
}
