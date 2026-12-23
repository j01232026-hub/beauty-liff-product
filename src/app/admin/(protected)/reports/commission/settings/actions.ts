"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  COMMISSION_CATEGORY_KEYS,
  COMMISSION_MIGRATION_HINT,
  isValidCommissionRate,
  type CommissionCategoryKey,
} from "@/lib/commission";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

function isMissingCommissionError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "42P05" || error.code === "PGRST205") {
    return true;
  }
  if (error.code === "42703" || error.code === "PGRST204") return true;
  return /commission_|staff_commission_rates|relation .* does not exist|could not find the (table|column)|column .* does not exist/i.test(
    error.message ?? "",
  );
}

function redirectNotice(
  staffId: string,
  type: "success" | "error",
  notice: string,
): never {
  const params = new URLSearchParams({ type, notice, t: String(Date.now()) });
  if (staffId) params.set("staff", staffId);
  redirect(`/admin/reports/commission/settings?${params.toString()}`);
}

export async function updateCommissionShopAction(formData: FormData) {
  if (!(await isAdminAuthenticated())) redirect("/admin/login");
  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();
  if (!supabase || !shop) {
    redirectNotice("", "error", "找不到目前店家資料，請稍後再試。");
  }
  const staffId = String(formData.get("staff") ?? "").trim();

  const rawRate = String(formData.get("commission_default_rate") ?? "").trim();
  const rate = Number(rawRate);
  if (!rawRate || !isValidCommissionRate(rate)) {
    redirectNotice(staffId, "error", "店家預設抽成比例需為 0–100 的整數。");
  }
  const enabledValues = formData
    .getAll("commission_enabled")
    .map((value) => String(value));
  const enabled = enabledValues.includes("on");

  const { error } = await supabase
    .from("shops")
    .update({
      commission_default_rate: rate,
      commission_enabled: enabled,
      updated_at: new Date().toISOString(),
    })
    .eq("id", shop.id);
  if (error) {
    redirectNotice(
      staffId,
      "error",
      isMissingCommissionError(error)
        ? COMMISSION_MIGRATION_HINT
        : "儲存店家抽成設定失敗，請稍後再試。",
    );
  }

  updateTag("shop-settings");
  revalidatePath("/admin/reports/commission");
  revalidatePath("/admin/reports/commission/settings");
  redirectNotice(staffId, "success", "已儲存店家抽成設定。");
}

export async function updateStaffCommissionRatesAction(formData: FormData) {
  if (!(await isAdminAuthenticated())) redirect("/admin/login");
  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();
  if (!supabase || !shop) {
    redirectNotice("", "error", "找不到目前店家資料，請稍後再試。");
  }
  const staffId = String(formData.get("staff_id") ?? "").trim();
  if (!staffId) {
    redirectNotice("", "error", "請選擇美容師。");
  }

  const { data: staff, error: staffError } = await supabase
    .from("staff_members")
    .select("id")
    .eq("id", staffId)
    .eq("shop_id", shop.id)
    .maybeSingle();
  if (staffError || !staff) {
    redirectNotice(staffId, "error", "找不到指定的美容師。");
  }

  const rows: {
    shop_id: string;
    staff_id: string;
    category_key: CommissionCategoryKey;
    rate: number;
    updated_at: string;
  }[] = [];
  const nowIso = new Date().toISOString();
  for (const key of COMMISSION_CATEGORY_KEYS) {
    const raw = String(formData.get(`rate_${key}`) ?? "").trim();
    if (!raw) continue;
    const rate = Number(raw);
    if (!/^\d+$/.test(raw) || !isValidCommissionRate(rate)) {
      redirectNotice(staffId, "error", "抽成比例需為 0–100 的整數，未設定可留空。");
    }
    rows.push({
      shop_id: shop.id,
      staff_id: staffId,
      category_key: key,
      rate,
      updated_at: nowIso,
    });
  }

  const { error: deleteError } = await supabase
    .from("staff_commission_rates")
    .delete()
    .eq("shop_id", shop.id)
    .eq("staff_id", staffId);
  if (deleteError) {
    redirectNotice(
      staffId,
      "error",
      isMissingCommissionError(deleteError)
        ? COMMISSION_MIGRATION_HINT
        : "儲存抽成比例失敗，請稍後再試。",
    );
  }
  if (rows.length > 0) {
    const { error: insertError } = await supabase
      .from("staff_commission_rates")
      .insert(rows);
    if (insertError) {
      redirectNotice(
        staffId,
        "error",
        isMissingCommissionError(insertError)
          ? COMMISSION_MIGRATION_HINT
          : "儲存抽成比例失敗，請稍後再試。",
      );
    }
  }

  revalidatePath("/admin/reports/commission");
  revalidatePath("/admin/reports/commission/settings");
  redirectNotice(staffId, "success", "已儲存美容師抽成比例。");
}
