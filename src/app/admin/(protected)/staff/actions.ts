"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAdminAccess, isOwnerAdminAccess } from "@/lib/admin-auth";
import {
  buildNewStaffPermissionsFromCustomer,
  buildStaffPermissions,
  isAdminFeatureKey,
  parseStaffPermissions,
  type AdminFeatureKey,
} from "@/lib/admin-permissions";
import { resolveShopWorkingRange, timeToMinutes } from "@/lib/calendar";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type StaffActionResult = { ok: true } | { ok: false; error: string };

export type BoundCustomerSearchItem = {
  customerId: string;
  name: string;
  phone: string;
  avatarUrl: string;
  alreadyStaff: boolean;
  staffId: string | null;
};

export type StaffSearchResult =
  | { ok: true; results: BoundCustomerSearchItem[] }
  | { ok: false; error: string };

export type AddStaffFromCustomerResult =
  | { ok: true; staffId: string }
  | { ok: false; error: string };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function ensureOwnerAdmin(): Promise<
  | { ok: true; shopId: string; actorRole: string; actorStaffId: string | null }
  | { ok: false; error: string }
> {
  const access = await getAdminAccess();
  if (!access) {
    redirect("/api/admin/session-expired?next=/admin/login");
  }
  if (!isOwnerAdminAccess(access)) {
    console.warn(
      "[admin/staff] rejected",
      JSON.stringify({
        event: "rejected",
        shopId: access.shopId,
        staffId: access.staffId,
        role: access.role,
        reason: "owner_required",
      }),
    );
    return { ok: false, error: "只有店主可以管理人員與後台權限。" };
  }
  const settings = await getAdminShopSettings();
  if (!settings) return { ok: false, error: "找不到目前店家資料。" };
  return {
    ok: true,
    shopId: settings.id,
    actorRole: access.role,
    actorStaffId: access.staffId,
  };
}

function revalidateStaff(staffId: string) {
  revalidatePath("/admin/staff");
  revalidatePath(`/admin/staff/${staffId}`);
  revalidatePath("/admin/calendar");
}

export async function createStaffAction(input: {
  name: string;
  isServiceProvider: boolean;
}): Promise<StaffActionResult> {
  const auth = await ensureOwnerAdmin();
  if (!auth.ok) return auth;

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const settings = await getAdminShopSettings();
  if (!settings) return { ok: false, error: "找不到目前店家資料。" };
  const shopId = settings.id;

  const name = input.name.trim();
  if (!name) return { ok: false, error: "請輸入人員名稱。" };
  if (name.length > 80) return { ok: false, error: "名稱不可超過 80 個字。" };

  const { data: created, error } = await supabase
    .from("staff_members")
    .insert({
      shop_id: shopId,
      display_name: name,
      is_service_provider: Boolean(input.isServiceProvider),
      is_active: true,
      permissions: { admin_access: false, admin_features: [] },
    })
    .select("id")
    .maybeSingle();

  if (error || !created) return { ok: false, error: "新增人員失敗，請稍後再試。" };
  const staffId = String((created as { id: string }).id);

  const { start, end } = resolveShopWorkingRange(
    settings.openTime,
    settings.closeTime,
  );
  const hourRows = Array.from({ length: 7 }, (_, weekday) => ({
    shop_id: shopId,
    staff_id: staffId,
    weekday,
    start_time: start,
    end_time: end,
    is_working: true,
  }));
  const { error: hoursError } = await supabase
    .from("staff_working_hours")
    .insert(hourRows);
  if (hoursError) {
    console.error("[admin/staff] default working hours insert failed", {
      shopId,
      staffId,
      code: hoursError.code,
      message: hoursError.message,
    });
    await supabase
      .from("staff_members")
      .delete()
      .eq("id", staffId)
      .eq("shop_id", shopId);
    return {
      ok: false,
      error: "新增人員時建立預設班表失敗，請稍後再試。",
    };
  }
  console.info(
    "[admin/staff] created with default schedule",
    JSON.stringify({ shopId, staffId, shift: `${start}–${end}`, weekdays: 7 }),
  );

  revalidatePath("/admin/staff");
  revalidatePath("/admin/calendar");
  return { ok: true };
}

export async function searchBoundCustomersAction(input: {
  query: string;
}): Promise<StaffSearchResult> {
  const auth = await ensureOwnerAdmin();
  if (!auth.ok) return auth;

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  const { shopId } = auth;
  const query = cleanText(input.query).toLowerCase();

  const [customersRes, staffRes] = await Promise.all([
    supabase
      .from("customers")
      .select("id, name, phone, line_user_id, line_display_name, line_picture_url")
      .eq("shop_id", shopId)
      .not("line_user_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(300),
    supabase
      .from("staff_members")
      .select("id, line_user_id, permissions")
      .eq("shop_id", shopId),
  ]);
  if (customersRes.error) {
    console.error(
      "[admin/staff-search] failed",
      JSON.stringify({
        shopId,
        actorRole: auth.actorRole,
        actorStaffId: auth.actorStaffId,
        code: customersRes.error.code,
      }),
    );
    return { ok: false, error: "搜尋客人失敗，請稍後再試。" };
  }

  const staffByLine = new Map<string, { id: string }>();
  const staffByCustomer = new Map<string, { id: string }>();
  for (const row of (staffRes.data ?? []) as {
    id: string;
    line_user_id: string | null;
    permissions: unknown;
  }[]) {
    const lineUid = cleanText(row.line_user_id);
    if (lineUid) staffByLine.set(lineUid, { id: row.id });
    const customerId = parseStaffPermissions(row.permissions).customerId;
    if (customerId) staffByCustomer.set(customerId, { id: row.id });
  }

  const customers = (
    (customersRes.data ?? []) as {
      id: string;
      name: string | null;
      phone: string | null;
      line_user_id: string | null;
      line_display_name: string | null;
      line_picture_url: string | null;
    }[]
  )
    .filter((row) => cleanText(row.line_user_id))
    .filter((row) => {
      if (!query) return true;
      return [row.name, row.line_display_name, row.phone].some((value) =>
        cleanText(value).toLowerCase().includes(query),
      );
    })
    .slice(0, 50);

  const results: BoundCustomerSearchItem[] = customers.map((row) => {
    const lineUid = cleanText(row.line_user_id);
    const existing =
      staffByLine.get(lineUid) ?? staffByCustomer.get(row.id) ?? null;
    const displayName =
      cleanText(row.line_display_name) || cleanText(row.name) || "未命名";
    return {
      customerId: row.id,
      name: displayName,
      phone: cleanText(row.phone),
      avatarUrl: cleanText(row.line_picture_url),
      alreadyStaff: Boolean(existing),
      staffId: existing?.id ?? null,
    };
  });

  console.info(
    "[admin/staff-search]",
    JSON.stringify({
      shopId,
      actorRole: auth.actorRole,
      actorStaffId: auth.actorStaffId,
      query,
      boundCustomerCount: customersRes.data?.length ?? 0,
      resultCount: results.length,
      results: results.map((item) => ({
        customerId: item.customerId,
        name: item.name,
        alreadyStaff: item.alreadyStaff,
        staffId: item.staffId,
      })),
    }),
  );
  return { ok: true, results };
}

export async function addStaffFromCustomerAction(input: {
  customerId: string;
}): Promise<AddStaffFromCustomerResult> {
  const auth = await ensureOwnerAdmin();
  if (!auth.ok) return auth;

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  const { shopId } = auth;
  const customerId = cleanText(input.customerId);
  if (!UUID_PATTERN.test(customerId)) {
    console.warn(
      "[admin/staff] add rejected",
      JSON.stringify({
        shopId,
        actorRole: auth.actorRole,
        actorStaffId: auth.actorStaffId,
        customerId,
        reason: "invalid_customer_id",
      }),
    );
    return { ok: false, error: "找不到這位已綁定的客人。" };
  }

  const { data: customerRow, error: customerError } = await supabase
    .from("customers")
    .select("id, shop_id, name, phone, line_user_id, line_display_name, line_picture_url")
    .eq("id", customerId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (customerError || !customerRow) {
    console.warn(
      "[admin/staff] add rejected",
      JSON.stringify({
        shopId,
        actorRole: auth.actorRole,
        actorStaffId: auth.actorStaffId,
        customerId,
        reason: "customer_not_found_or_other_shop",
      }),
    );
    return { ok: false, error: "找不到本店這位已綁定的客人。" };
  }
  const customer = customerRow as {
    id: string;
    name: string | null;
    phone: string | null;
    line_user_id: string | null;
    line_display_name: string | null;
    line_picture_url: string | null;
  };
  const lineUserId = cleanText(customer.line_user_id);
  if (!lineUserId) {
    console.warn(
      "[admin/staff] add rejected",
      JSON.stringify({
        shopId,
        actorRole: auth.actorRole,
        actorStaffId: auth.actorStaffId,
        customerId,
        reason: "customer_not_line_bound",
      }),
    );
    return { ok: false, error: "這位客人尚未綁定 LINE，請先完成 LINE 登入綁定。" };
  }

  const { data: existing, error: existingError } = await supabase
    .from("staff_members")
    .select("id")
    .eq("shop_id", shopId)
    .eq("line_user_id", lineUserId)
    .limit(1)
    .maybeSingle();
  if (existingError) {
    return { ok: false, error: "檢查人員資料失敗，請稍後再試。" };
  }
  if (existing) {
    console.warn(
      "[admin/staff] add rejected",
      JSON.stringify({
        shopId,
        actorRole: auth.actorRole,
        actorStaffId: auth.actorStaffId,
        customerId,
        lineUserId,
        existingStaffId: (existing as { id: string }).id,
        reason: "already_staff",
      }),
    );
    return { ok: false, error: "這位客人已經是美容師，不能重複加入。" };
  }

  const settings = await getAdminShopSettings();
  if (!settings) return { ok: false, error: "找不到目前店家資料。" };
  const displayName = (
    cleanText(customer.line_display_name) ||
    cleanText(customer.name) ||
    "美容師"
  ).slice(0, 80);
  const phone = cleanText(customer.phone) || null;
  const linePictureUrl = cleanText(customer.line_picture_url) || null;

  const { data: created, error: insertError } = await supabase
    .from("staff_members")
    .insert({
      shop_id: shopId,
      display_name: displayName,
      line_user_id: lineUserId,
      is_service_provider: true,
      is_active: true,
      permissions: buildNewStaffPermissionsFromCustomer({
        id: customer.id,
        phone,
        linePictureUrl,
      }),
    })
    .select("id")
    .maybeSingle();
  if (insertError || !created) {
    console.error(
      "[admin/staff] add failed",
      JSON.stringify({
        shopId,
        customerId,
        lineUserId,
        code: insertError?.code ?? null,
        message: insertError?.message ?? null,
      }),
    );
    return { ok: false, error: "加入美容師失敗，請稍後再試。" };
  }
  const staffId = String((created as { id: string }).id);

  const { start, end } = resolveShopWorkingRange(
    settings.openTime,
    settings.closeTime,
  );
  const hourRows = Array.from({ length: 7 }, (_, weekday) => ({
    shop_id: shopId,
    staff_id: staffId,
    weekday,
    start_time: start,
    end_time: end,
    is_working: true,
  }));
  const { error: hoursError } = await supabase
    .from("staff_working_hours")
    .insert(hourRows);
  if (hoursError) {
    console.error(
      "[admin/staff] default working hours insert failed",
      JSON.stringify({
        shopId,
        staffId,
        customerId,
        code: hoursError.code,
        message: hoursError.message,
      }),
    );
    await supabase
      .from("staff_members")
      .delete()
      .eq("id", staffId)
      .eq("shop_id", shopId);
    return { ok: false, error: "加入美容師時建立預設班表失敗，請稍後再試。" };
  }

  console.info(
    "[admin/staff] added from customer",
    JSON.stringify({
      shopId,
      actorRole: auth.actorRole,
      actorStaffId: auth.actorStaffId,
      staffId,
      customerId,
      lineUserId,
      displayName,
      phone,
      hasAvatar: Boolean(linePictureUrl),
      adminAccess: false,
      result: "ok",
    }),
  );
  revalidateStaff(staffId);
  return { ok: true, staffId };
}

export async function saveStaffAction(input: {
  staffId: string;
  name: string;
  isServiceProvider: boolean;
  isActive: boolean;
  canAccessAdmin?: boolean;
  features?: string[];
  hours: {
    weekday: number;
    isWorking: boolean;
    start: string;
    end: string;
  }[];
  services: {
    serviceId: string;
    durationMinutes: number | null;
  }[];
}): Promise<StaffActionResult> {
  const auth = await ensureOwnerAdmin();
  if (!auth.ok) return auth;

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const { shopId } = auth;

  const { data: staff } = await supabase
    .from("staff_members")
    .select("id, permissions")
    .eq("id", input.staffId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (!staff) {
    console.warn(
      "[admin/staff] save rejected",
      JSON.stringify({
        shopId,
        staffId: input.staffId,
        reason: "not_found_or_other_shop",
      }),
    );
    return { ok: false, error: "找不到這位人員。" };
  }
  const existingPermissions = (staff as { permissions?: unknown }).permissions;
  const previous = parseStaffPermissions(existingPermissions);
  const featureInput = Array.isArray(input.features) ? input.features : [];
  if (!featureInput.every(isAdminFeatureKey)) {
    return { ok: false, error: "後台功能權限設定不正確，請重新整理後再試。" };
  }
  const nextAdminAccess = Boolean(input.canAccessAdmin);
  const nextFeatures = nextAdminAccess
    ? (featureInput as AdminFeatureKey[])
    : [];
  const mergedPermissions = buildStaffPermissions(existingPermissions, {
    adminAccess: nextAdminAccess,
    features: nextFeatures,
  });

  const name = input.name.trim();
  if (!name) return { ok: false, error: "請輸入顯示名稱。" };
  if (name.length > 80) return { ok: false, error: "名稱不可超過 80 個字。" };

  if (!Array.isArray(input.hours) || input.hours.length !== 7) {
    return { ok: false, error: "班表資料不完整，請重新整理後再試。" };
  }
  const seenWeekdays = new Set<number>();
  const hourRows: {
    shop_id: string;
    staff_id: string;
    weekday: number;
    start_time: string;
    end_time: string;
    is_working: boolean;
    updated_at: string;
  }[] = [];
  for (const row of input.hours) {
    if (!Number.isInteger(row.weekday) || row.weekday < 0 || row.weekday > 6) {
      return { ok: false, error: "班表星期設定不正確。" };
    }
    if (seenWeekdays.has(row.weekday)) {
      return { ok: false, error: "班表星期重複。" };
    }
    seenWeekdays.add(row.weekday);

    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(row.start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.end)) {
      return { ok: false, error: "班表時間格式不正確。" };
    }
    const startMinutes = timeToMinutes(row.start);
    const endMinutes = timeToMinutes(row.end);
    if (startMinutes === null || endMinutes === null) {
      return { ok: false, error: "班表時間格式不正確。" };
    }
    if (startMinutes % 30 !== 0 || endMinutes % 30 !== 0) {
      return { ok: false, error: "班表時間需為 30 分鐘刻度。" };
    }
    if (endMinutes <= startMinutes) {
      return { ok: false, error: "班表結束時間需晚於開始時間。" };
    }
    hourRows.push({
      shop_id: shopId,
      staff_id: input.staffId,
      weekday: row.weekday,
      start_time: row.start,
      end_time: row.end,
      is_working: Boolean(row.isWorking),
      updated_at: new Date().toISOString(),
    });
  }
  if (seenWeekdays.size !== 7) {
    return { ok: false, error: "班表需包含週一到週日七天。" };
  }

  const selectedMap = new Map<string, number | null>();
  for (const row of input.services) {
    if (!row.serviceId) continue;
    let duration: number | null = null;
    if (row.durationMinutes !== null && row.durationMinutes !== undefined) {
      if (
        !Number.isInteger(row.durationMinutes) ||
        row.durationMinutes <= 0 ||
        row.durationMinutes % 30 !== 0
      ) {
        return { ok: false, error: "個人時長需為大於 0 的 30 分鐘倍數。" };
      }
      duration = row.durationMinutes;
    }
    selectedMap.set(row.serviceId, duration);
  }

  if (selectedMap.size > 0) {
    const { data: activeServices } = await supabase
      .from("services")
      .select("id")
      .eq("shop_id", shopId)
      .eq("is_active", true)
      .in("id", Array.from(selectedMap.keys()));
    const validIds = new Set(
      (activeServices ?? []).map((row) => row.id as string),
    );
    for (const serviceId of selectedMap.keys()) {
      if (!validIds.has(serviceId)) {
        return { ok: false, error: "包含不存在或已停用的服務項目。" };
      }
    }
  }

  const now = new Date().toISOString();
  const { error: staffError } = await supabase
    .from("staff_members")
    .update({
      display_name: name,
      is_service_provider: Boolean(input.isServiceProvider),
      is_active: Boolean(input.isActive),
      permissions: mergedPermissions,
      updated_at: now,
    })
    .eq("id", input.staffId)
    .eq("shop_id", shopId);
  if (staffError) return { ok: false, error: "儲存人員資料失敗，請稍後再試。" };

  const permissionLog = {
    shopId,
    actorRole: auth.actorRole,
    actorStaffId: auth.actorStaffId,
    staffId: input.staffId,
    canAccessAdmin: nextAdminAccess,
    features: nextFeatures,
    previousAdminAccess: previous.adminAccess,
  };
  if (previous.adminAccess && !nextAdminAccess) {
    console.info(
      "[admin/staff] admin access revoked",
      JSON.stringify({ ...permissionLog, result: "revoked" }),
    );
  } else {
    console.info(
      "[admin/staff] permissions updated",
      JSON.stringify({ ...permissionLog, result: "ok" }),
    );
  }

  const { error: hoursError } = await supabase
    .from("staff_working_hours")
    .upsert(hourRows, { onConflict: "shop_id,staff_id,weekday" });
  if (hoursError) return { ok: false, error: "儲存班表失敗，請稍後再試。" };

  const serviceRows = Array.from(selectedMap.entries()).map(
    ([serviceId, durationMinutes]) => ({
      shop_id: shopId,
      staff_id: input.staffId,
      service_id: serviceId,
      duration_minutes: durationMinutes,
      updated_at: now,
    }),
  );

  if (serviceRows.length > 0) {
    const { error: upsertError } = await supabase
      .from("staff_services")
      .upsert(serviceRows, { onConflict: "shop_id,staff_id,service_id" });
    if (upsertError) {
      return { ok: false, error: "儲存可做服務失敗，請稍後再試。" };
    }
    const keepIds = Array.from(selectedMap.keys());
    const { error: deleteError } = await supabase
      .from("staff_services")
      .delete()
      .eq("shop_id", shopId)
      .eq("staff_id", input.staffId)
      .not("service_id", "in", `(${keepIds.join(",")})`);
    if (deleteError) {
      return { ok: false, error: "更新可做服務失敗，請稍後再試。" };
    }
  } else {
    const { error: deleteError } = await supabase
      .from("staff_services")
      .delete()
      .eq("shop_id", shopId)
      .eq("staff_id", input.staffId);
    if (deleteError) {
      return { ok: false, error: "更新可做服務失敗，請稍後再試。" };
    }
  }

  revalidateStaff(input.staffId);
  return { ok: true };
}

export async function deactivateStaffAction(input: {
  staffId: string;
}): Promise<StaffActionResult> {
  const auth = await ensureOwnerAdmin();
  if (!auth.ok) return auth;

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const { shopId } = auth;

  const { data: staff } = await supabase
    .from("staff_members")
    .select("id, permissions")
    .eq("id", input.staffId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (!staff) {
    console.warn(
      "[admin/staff] deactivate rejected",
      JSON.stringify({
        shopId,
        staffId: input.staffId,
        reason: "not_found_or_other_shop",
      }),
    );
    return { ok: false, error: "找不到這位人員。" };
  }

  const merged = buildStaffPermissions(
    (staff as { permissions?: unknown }).permissions,
    { adminAccess: false, features: [] },
  );
  const { error } = await supabase
    .from("staff_members")
    .update({
      is_active: false,
      permissions: merged,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.staffId)
    .eq("shop_id", shopId);
  if (error) return { ok: false, error: "停用人員失敗，請稍後再試。" };

  console.info(
    "[admin/staff] admin access revoked",
    JSON.stringify({
      shopId,
      actorRole: auth.actorRole,
      actorStaffId: auth.actorStaffId,
      staffId: input.staffId,
      canAccessAdmin: false,
      reason: "staff_deactivated",
      result: "revoked",
    }),
  );
  revalidateStaff(input.staffId);
  return { ok: true };
}
