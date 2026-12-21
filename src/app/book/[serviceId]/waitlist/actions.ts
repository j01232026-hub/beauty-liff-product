"use server";

import { revalidatePath } from "next/cache";
import {
  addDays,
  parseDateString,
  timeToMinutes,
  todayInTaipei,
} from "@/lib/calendar";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

function normalizePhone(value: string): string {
  return value.replace(/\D/g, "");
}

export type RegisterWaitlistResult =
  | { ok: true; entryId: string; alreadyInList?: boolean }
  | { ok: false; error: string };

export async function lookupWaitlistCustomerAction(input: {
  phone?: unknown;
}): Promise<
  | { ok: true; found: boolean; name?: string; email?: string }
  | { ok: false; error: string }
> {
  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();
  if (!supabase || !shop) return { ok: false, error: "系統尚未完成設定。" };
  const phone = normalizePhone(String(input?.phone ?? ""));
  if (!/^09\d{8}$/.test(phone)) return { ok: true, found: false };
  try {
    const { data } = await supabase
      .from("customers")
      .select("name, email")
      .eq("shop_id", shop.id)
      .eq("phone", phone)
      .limit(1)
      .maybeSingle();
    if (!data) return { ok: true, found: false };
    const row = data as { name?: string | null; email?: string | null };
    return {
      ok: true,
      found: true,
      name: String(row.name ?? ""),
      email: String(row.email ?? ""),
    };
  } catch {
    return { ok: true, found: false };
  }
}

export async function registerWaitlistAction(input: {
  serviceId?: unknown;
  staffId?: unknown;
  date?: unknown;
  earliestStart?: unknown;
  latestStart?: unknown;
  customerName?: unknown;
  phone?: unknown;
  email?: unknown;
}): Promise<RegisterWaitlistResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "系統尚未完成設定，請稍後再試。" };

  const shop = await getCurrentShopSettings();
  if (!shop) return { ok: false, error: "找不到店家資料。" };

  const serviceId = String(input?.serviceId ?? "").trim();
  if (!serviceId) return { ok: false, error: "缺少服務資料。" };

  const { data: service, error: serviceError } = await supabase
    .from("services")
    .select("id, name, duration_minutes, price, trial_price")
    .eq("id", serviceId)
    .eq("shop_id", shop.id)
    .eq("is_active", true)
    .maybeSingle();
  if (serviceError || !service) {
    return { ok: false, error: "找不到可候補的服務。" };
  }

  const date = String(input?.date ?? "").trim();
  if (!parseDateString(date)) {
    return { ok: false, error: "日期格式不正確。" };
  }
  const today = todayInTaipei();
  if (date < today || date >= addDays(today, 30)) {
    return { ok: false, error: "僅開放在未來 30 天內登記候補。" };
  }

  const earliestStart = String(input?.earliestStart ?? "").trim().slice(0, 5);
  const latestStart = String(input?.latestStart ?? "").trim().slice(0, 5);
  const earliestMinutes = timeToMinutes(earliestStart);
  const latestMinutes = timeToMinutes(latestStart);
  if (
    earliestMinutes === null ||
    latestMinutes === null ||
    earliestMinutes % 30 !== 0 ||
    latestMinutes % 30 !== 0
  ) {
    return { ok: false, error: "可接受時間格式不正確。" };
  }
  if (earliestMinutes > latestMinutes) {
    return { ok: false, error: "可接受開始時間的最早時間不可晚於最晚時間。" };
  }

  const staffIdRaw = String(input?.staffId ?? "").trim();
  let staffId: string | null = null;
  if (staffIdRaw && staffIdRaw !== "any") {
    const { data: staff } = await supabase
      .from("staff_members")
      .select("id")
      .eq("id", staffIdRaw)
      .eq("shop_id", shop.id)
      .eq("is_active", true)
      .maybeSingle();
    if (!staff) return { ok: false, error: "找不到指定的美容師。" };
    staffId = staffIdRaw;
  }

  const customerName = String(input?.customerName ?? "").trim();
  if (!customerName) return { ok: false, error: "請填寫姓名。" };
  if (customerName.length > 80) return { ok: false, error: "姓名過長。" };

  const phone = normalizePhone(String(input?.phone ?? ""));
  if (!/^09\d{8}$/.test(phone)) {
    return { ok: false, error: "請填寫正確的 10 碼手機號碼。" };
  }
  const email = String(input?.email ?? "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "Email 格式不正確。" };
  }

  // 以同店＋手機比對，更新或建立客人檔案
  const { data: existingCustomer } = await supabase
    .from("customers")
    .select("id")
    .eq("shop_id", shop.id)
    .eq("phone", phone)
    .maybeSingle();

  let customerId = (existingCustomer as { id: string } | null)?.id ?? null;
  const nowIso = new Date().toISOString();
  if (customerId) {
    const { error } = await supabase
      .from("customers")
      .update({
        name: customerName,
        email: email || null,
        updated_at: nowIso,
      })
      .eq("id", customerId)
      .eq("shop_id", shop.id);
    if (error) return { ok: false, error: "更新客人資料失敗，請稍後再試。" };
  } else {
    const { data: insertedCustomer, error } = await supabase
      .from("customers")
      .insert({
        shop_id: shop.id,
        name: customerName,
        phone,
        email: email || null,
      })
      .select("id")
      .maybeSingle();
    if (error || !insertedCustomer) {
      return { ok: false, error: "建立客人資料失敗，請稍後再試。" };
    }
    customerId = (insertedCustomer as { id: string }).id;
  }

  // 同手機 + 同日期 + 同服務已有 waiting/offered 候補時不重複建立
  const { data: duplicate } = await supabase
    .from("waitlist_entries")
    .select("id")
    .eq("shop_id", shop.id)
    .eq("customer_id", customerId)
    .eq("service_id", serviceId)
    .eq("date", date)
    .in("status", ["waiting", "offered"])
    .limit(1)
    .maybeSingle();
  if (duplicate) {
    return {
      ok: true,
      entryId: (duplicate as { id: string }).id,
      alreadyInList: true,
    };
  }

  const { data: inserted, error: insertError } = await supabase
    .from("waitlist_entries")
    .insert({
      shop_id: shop.id,
      customer_id: customerId,
      service_id: serviceId,
      staff_id: staffId,
      date,
      earliest_start: `${earliestStart}:00`,
      latest_start: `${latestStart}:00`,
      status: "waiting",
    })
    .select("id")
    .maybeSingle();
  if (insertError || !inserted) {
    const message = insertError?.message ?? "";
    if (
      insertError?.code === "42P01" ||
      insertError?.code === "PGRST204" ||
      /relation .*waitlist_entries.* does not exist/i.test(message)
    ) {
      return {
        ok: false,
        error: "候補功能尚未完成設定，請先執行 migration 20261221_0014_waitlist.sql。",
      };
    }
    return { ok: false, error: "登記候補失敗，請稍後再試。" };
  }

  revalidatePath("/admin/waitlist");
  revalidatePath("/my-bookings");
  return { ok: true, entryId: (inserted as { id: string }).id };
}
