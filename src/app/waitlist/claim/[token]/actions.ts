"use server";

import { revalidatePath } from "next/cache";
import { createBookingAction } from "@/app/book/[serviceId]/actions";
import { isoToTaipeiParts } from "@/lib/calendar";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  closeOfferedWaitlistEntry,
  type WaitlistEntryRow,
} from "@/lib/waitlist-server";

export type ClaimActionResult =
  | { ok: true; appointmentId?: string; nextEntryId?: string | null }
  | { ok: false; code?: "expired" | "invalid"; error: string };

const ENTRY_SELECT =
  "id, shop_id, customer_id, service_id, staff_id, date, earliest_start, latest_start, status, offered_start, offered_ends_at, offered_staff_id, claim_deadline, claim_token, created_at";

async function loadEntryByToken(token: string): Promise<WaitlistEntryRow | null> {
  const supabase = getSupabaseAdmin();
  if (!supabase || !token) return null;
  const { data } = await supabase
    .from("waitlist_entries")
    .select(ENTRY_SELECT)
    .eq("claim_token", token)
    .maybeSingle();
  return (data as WaitlistEntryRow | null) ?? null;
}

export async function claimWaitlistEntryAction(input: {
  token?: unknown;
}): Promise<ClaimActionResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "系統尚未完成設定，請稍後再試。" };
  const token = String(input?.token ?? "").trim();
  const entry = await loadEntryByToken(token);
  if (!entry) {
    return { ok: false, code: "invalid", error: "連結無效或已失效。" };
  }
  if (entry.status !== "offered") {
    return {
      ok: false,
      code: "expired",
      error: "這個候補機會已失效，名額已釋出或已認領。",
    };
  }
  if (!entry.claim_deadline || new Date(entry.claim_deadline).getTime() <= Date.now()) {
    await closeOfferedWaitlistEntry(supabase, entry, "expired");
    revalidatePath("/admin/waitlist");
    return {
      ok: false,
      code: "expired",
      error: "認領期限已過，名額已釋出給下一位候補。",
    };
  }
  if (!entry.offered_start || !entry.offered_staff_id) {
    return { ok: false, error: "候補時段資料不完整，請與店家聯繫。" };
  }

  const { data: customer } = await supabase
    .from("customers")
    .select("name, phone, email")
    .eq("id", entry.customer_id)
    .eq("shop_id", entry.shop_id)
    .maybeSingle();
  const customerRow = customer as {
    name?: string | null;
    phone?: string | null;
    email?: string | null;
  } | null;
  if (!customerRow?.phone) {
    return { ok: false, error: "找不到候補客人的手機資料，請與店家聯繫。" };
  }

  // 先原子鎖定 offered -> claimed，避免重複認領
  const { data: claimedRows, error: claimError } = await supabase
    .from("waitlist_entries")
    .update({ status: "claimed", updated_at: new Date().toISOString() })
    .eq("id", entry.id)
    .eq("status", "offered")
    .gt("claim_deadline", new Date().toISOString())
    .select("id");
  if (claimError || !claimedRows || claimedRows.length === 0) {
    return {
      ok: false,
      code: "expired",
      error: "認領期限已過或已被處理，請重新整理頁面。",
    };
  }

  const parts = isoToTaipeiParts(entry.offered_start);
  let bookingResult: Awaited<ReturnType<typeof createBookingAction>> | null =
    null;
  try {
    bookingResult = await createBookingAction({
      serviceId: entry.service_id,
      staffId: entry.offered_staff_id,
      date: parts.date,
      startTime: parts.time,
      customerName: String(customerRow.name ?? "客人"),
      phone: String(customerRow.phone),
      email: String(customerRow.email ?? ""),
      note: "候補認領",
    });
  } catch {
    bookingResult = { ok: false, error: "建立預約失敗，請稍後再試。" };
  }

  if (!bookingResult.ok) {
    // 建立正式預約失敗，還原為 offered 讓客人可重試
    await supabase
      .from("waitlist_entries")
      .update({ status: "offered", updated_at: new Date().toISOString() })
      .eq("id", entry.id)
      .eq("status", "claimed");
    return { ok: false, error: bookingResult.error };
  }

  revalidatePath("/admin/waitlist");
  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  return { ok: true, appointmentId: bookingResult.appointmentId };
}

export async function declineWaitlistEntryAction(input: {
  token?: unknown;
}): Promise<ClaimActionResult> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: "系統尚未完成設定，請稍後再試。" };
  const token = String(input?.token ?? "").trim();
  const entry = await loadEntryByToken(token);
  if (!entry) {
    return { ok: false, code: "invalid", error: "連結無效或已失效。" };
  }
  if (entry.status !== "offered") {
    return { ok: true, nextEntryId: null };
  }
  const result = await closeOfferedWaitlistEntry(supabase, entry, "declined");
  if (!result.closed) {
    return { ok: true, nextEntryId: null };
  }
  revalidatePath("/admin/waitlist");
  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  return { ok: true, nextEntryId: result.nextEntryId };
}
