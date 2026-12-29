"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { resolveShopWorkingRange, timeToMinutes } from "@/lib/calendar";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type StaffActionResult = { ok: true } | { ok: false; error: string };

async function ensureAdmin(): Promise<void> {
  if (!(await isAdminAuthenticated())) {
    redirect("/admin/login");
  }
}

async function getShopId(): Promise<string | null> {
  const settings = await getAdminShopSettings();
  return settings?.id ?? null;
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
  await ensureAdmin();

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
      permissions: {},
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

export async function saveStaffAction(input: {
  staffId: string;
  name: string;
  isServiceProvider: boolean;
  isActive: boolean;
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
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const { data: staff } = await supabase
    .from("staff_members")
    .select("id")
    .eq("id", input.staffId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (!staff) return { ok: false, error: "找不到這位人員。" };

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
      updated_at: now,
    })
    .eq("id", input.staffId)
    .eq("shop_id", shopId);
  if (staffError) return { ok: false, error: "儲存人員資料失敗，請稍後再試。" };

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
  await ensureAdmin();

  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "尚未設定 Supabase 環境變數。" };

  const shopId = await getShopId();
  if (!shopId) return { ok: false, error: "找不到目前店家資料。" };

  const { data: staff } = await supabase
    .from("staff_members")
    .select("id")
    .eq("id", input.staffId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (!staff) return { ok: false, error: "找不到這位人員。" };

  const { error } = await supabase
    .from("staff_members")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq("id", input.staffId)
    .eq("shop_id", shopId);
  if (error) return { ok: false, error: "停用人員失敗，請稍後再試。" };

  revalidateStaff(input.staffId);
  return { ok: true };
}
