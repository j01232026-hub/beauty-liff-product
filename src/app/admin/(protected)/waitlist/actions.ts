"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-auth";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  closeOfferedWaitlistEntry,
  manualOfferWaitlistEntry,
  type WaitlistEntryRow,
} from "@/lib/waitlist-server";

export type WaitlistActionResult =
  | { ok: true; message: string }
  | { ok: false; error: string };

const ENTRY_SELECT =
  "id, shop_id, customer_id, service_id, staff_id, date, earliest_start, latest_start, status, offered_start, offered_ends_at, offered_staff_id, claim_deadline, claim_token, created_at";

async function loadContext() {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false as const, error: "尚未設定 Supabase 環境變數。" };
  const shop = await getCurrentShopSettings();
  if (!shop) return { ok: false as const, error: "找不到目前店家資料。" };
  return { ok: true as const, supabase, shop };
}

async function loadEntry(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  shopId: string,
  entryId: string,
): Promise<WaitlistEntryRow | null> {
  const { data, error } = await supabase
    .from("waitlist_entries")
    .select(ENTRY_SELECT)
    .eq("id", entryId)
    .eq("shop_id", shopId)
    .maybeSingle();
  if (error || !data) return null;
  return data as WaitlistEntryRow;
}

export async function manualNotifyWaitlistEntryAction(input: {
  entryId?: unknown;
}): Promise<WaitlistActionResult> {
  const ctx = await loadContext();
  if (!ctx.ok) return ctx;
  const entryId = String(input?.entryId ?? "").trim();
  if (!entryId) return { ok: false, error: "缺少候補資料。" };
  const entry = await loadEntry(ctx.supabase, ctx.shop.id, entryId);
  if (!entry) return { ok: false, error: "找不到這筆候補。" };
  if (entry.status !== "waiting") {
    return { ok: false, error: "這筆候補目前不是候補中狀態。" };
  }
  const result = await manualOfferWaitlistEntry(ctx.supabase, entry, {
    id: ctx.shop.id,
    openTime: ctx.shop.openTime || "10:00",
    closeTime: ctx.shop.closeTime || "19:00",
    closedWeekdays: ctx.shop.closedWeekdays,
  });
  if (!result.ok) return result;
  revalidatePath("/admin/waitlist");
  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  return { ok: true, message: "已找到符合空位，已通知候補客人認領。" };
}

export async function releaseWaitlistOfferAction(input: {
  entryId?: unknown;
}): Promise<WaitlistActionResult> {
  const ctx = await loadContext();
  if (!ctx.ok) return ctx;
  const entryId = String(input?.entryId ?? "").trim();
  if (!entryId) return { ok: false, error: "缺少候補資料。" };
  const entry = await loadEntry(ctx.supabase, ctx.shop.id, entryId);
  if (!entry) return { ok: false, error: "找不到這筆候補。" };
  if (entry.status !== "offered") {
    return { ok: false, error: "這筆候補目前不是認領中狀態。" };
  }
  const result = await closeOfferedWaitlistEntry(
    ctx.supabase,
    entry,
    "declined",
  );
  if (!result.closed) {
    return { ok: false, error: "候補狀態已變更，請重新整理。" };
  }
  revalidatePath("/admin/waitlist");
  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  return {
    ok: true,
    message: result.nextEntryId
      ? "已釋出並通知下一位符合的候補。"
      : "已釋出，目前沒有其他符合的候補。",
  };
}

export async function cancelAdminWaitlistEntryAction(input: {
  entryId?: unknown;
}): Promise<WaitlistActionResult> {
  const ctx = await loadContext();
  if (!ctx.ok) return ctx;
  const entryId = String(input?.entryId ?? "").trim();
  if (!entryId) return { ok: false, error: "缺少候補資料。" };
  const { data: updated, error } = await ctx.supabase
    .from("waitlist_entries")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", entryId)
    .eq("shop_id", ctx.shop.id)
    .eq("status", "waiting")
    .select("id");
  if (error || !updated || updated.length === 0) {
    return { ok: false, error: "取消失敗，候補狀態可能已變更。" };
  }
  revalidatePath("/admin/waitlist");
  revalidatePath("/my-bookings");
  return { ok: true, message: "已取消這筆候補。" };
}
