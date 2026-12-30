"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createBookingAction } from "@/app/book/[serviceId]/actions";
import { isoToTaipeiParts } from "@/lib/calendar";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  WAITLIST_ENTRY_SELECT,
  closeOfferedWaitlistEntry,
  offerNextAfterEntry,
  type WaitlistEntryRow,
} from "@/lib/waitlist-server";

export type ClaimActionResult =
  | { ok: true; appointmentId?: string; nextEntryId?: string | null }
  | {
      ok: false;
      code?: "expired" | "invalid" | "slot_taken" | "system_error";
      error: string;
    };

// 載入候補時一併內嵌客人資料，少一次查詢
const ENTRY_SELECT = `${WAITLIST_ENTRY_SELECT}, customers(name, phone, email)`;
const SLOT_TAKEN_MESSAGE = "這個時段已被預約，候補已結束";

type ClaimEntry = WaitlistEntryRow & {
  customers?:
    | {
        name?: string | null;
        phone?: string | null;
        email?: string | null;
      }
    | {
        name?: string | null;
        phone?: string | null;
        email?: string | null;
      }[]
    | null;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadEntryByToken(token: string): Promise<ClaimEntry | null> {
  const supabase = getSupabaseAdmin();
  if (!supabase || !token) return null;
  const { data } = await supabase
    .from("waitlist_entries")
    .select(ENTRY_SELECT)
    .eq("claim_token", token)
    .maybeSingle();
  return (data as ClaimEntry | null) ?? null;
}

// 已 claimed 的候補：回傳已建立的預約（重複點擊/重複送出只會有一筆預約）
async function resolveClaimedResult(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  entry: WaitlistEntryRow,
): Promise<ClaimActionResult> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const { data } = await supabase
      .from("waitlist_entries")
      .select("status, claimed_appointment_id")
      .eq("id", entry.id)
      .maybeSingle();
    const row = data as {
      status?: string;
      claimed_appointment_id?: string | null;
    } | null;
    if (!row) {
      return { ok: false, code: "invalid", error: "連結無效或已失效。" };
    }
    if (row.claimed_appointment_id) {
      return { ok: true, appointmentId: row.claimed_appointment_id };
    }
    if (row.status !== "claimed") break;
    await sleep(200);
  }

  // 舊資料或更新尚未完成時，以候補時段與客人比對已建立的預約
  if (entry.offered_start && (entry.offered_staff_id ?? entry.staff_id)) {
    const { data: appointment } = await supabase
      .from("appointments")
      .select("id")
      .eq("shop_id", entry.shop_id)
      .eq("customer_id", entry.customer_id)
      .eq("staff_id", entry.offered_staff_id ?? entry.staff_id)
      .eq("starts_at", entry.offered_start)
      .neq("status", "cancelled")
      .limit(1)
      .maybeSingle();
    if (appointment) {
      const appointmentId = (appointment as { id: string }).id;
      await supabase
        .from("waitlist_entries")
        .update({
          status: "claimed",
          claimed_appointment_id: appointmentId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", entry.id);
      return { ok: true, appointmentId };
    }
  }

  // 已 claimed（可能正在建立預約）：視為幂等成功，讓前端重新整理
  return { ok: true };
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
  const shop = await getCurrentShopSettings();
  if (!shop || entry.shop_id !== shop.id) {
    console.warn("[waitlist-claim] shop mismatch", {
      entryId: entry.id,
      entryShopId: entry.shop_id,
      currentShopId: shop?.id ?? null,
    });
    return { ok: false, code: "invalid", error: "連結無效或已失效。" };
  }
  if (entry.status === "claimed") {
    return resolveClaimedResult(supabase, entry);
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

  const parts = isoToTaipeiParts(entry.offered_start);

  const embeddedCustomer = Array.isArray(entry.customers)
    ? entry.customers[0]
    : entry.customers;
  const customerRow = embeddedCustomer ?? null;
  if (!customerRow?.phone) {
    return { ok: false, error: "找不到候補客人的手機資料，請與店家聯繫。" };
  }

  // 原子鎖定 offered -> claimed，避免重複點擊同時建立多筆預約
  const nowIso = new Date().toISOString();
  const { data: claimedRows, error: claimError } = await supabase
    .from("waitlist_entries")
    .update({ status: "claimed", updated_at: nowIso })
    .eq("id", entry.id)
    .eq("shop_id", entry.shop_id)
    .eq("status", "offered")
    .gt("claim_deadline", nowIso)
    .select("id");
  if (claimError || !claimedRows || claimedRows.length === 0) {
    const current = await loadEntryByToken(token);
    if (current?.status === "claimed") {
      return resolveClaimedResult(supabase, current);
    }
    return {
      ok: false,
      code: "expired",
      error: "認領期限已過或已被處理，請重新整理頁面。",
    };
  }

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
      excludeWaitlistEntryId: entry.id,
      knownCustomerId: entry.customer_id,
    });
  } catch (error) {
    console.error("[waitlist-claim] 呼叫建立預約發生未預期例外", {
      entryId: entry.id,
      token,
      error: error instanceof Error ? error.stack ?? error.message : String(error),
    });
    bookingResult = {
      ok: false,
      code: "system_error",
      error: "建立預約時發生錯誤，候補資格已保留，請稍後再試。",
    };
  }

  if (!bookingResult.ok) {
    if (bookingResult.code === "conflict") {
      // 真的被其他人約走：候補 expired 並通知下一位
      console.warn("[waitlist-claim] 建立預約時偵測到占用衝突", {
        entryId: entry.id,
        token,
        message: bookingResult.error,
      });
      const { error: expireError } = await supabase
        .from("waitlist_entries")
        .update({ status: "expired", updated_at: new Date().toISOString() })
        .eq("id", entry.id)
        .eq("shop_id", entry.shop_id)
        .eq("status", "claimed");
      if (expireError) {
        console.error("[waitlist-claim] 衝突後標記 expired 失敗", {
          entryId: entry.id,
          message: expireError.message,
          code: expireError.code,
        });
      }
      await offerNextAfterEntry(supabase, entry);
      revalidatePath("/admin/waitlist");
      revalidatePath("/admin/calendar");
      revalidatePath("/my-bookings");
      return { ok: false, code: "slot_taken", error: SLOT_TAKEN_MESSAGE };
    }
    // 程式／欄位／系統等其他錯誤：還原為 offered 讓客人可重試，並記錄原因
    console.error("[waitlist-claim] 建立預約失敗（非占用衝突），還原候補 offered", {
      entryId: entry.id,
      token,
      code: bookingResult.code ?? null,
      message: bookingResult.error,
    });
    const { error: restoreError } = await supabase
      .from("waitlist_entries")
      .update({ status: "offered", updated_at: new Date().toISOString() })
      .eq("id", entry.id)
      .eq("shop_id", entry.shop_id)
      .eq("status", "claimed");
    if (restoreError) {
      console.error("[waitlist-claim] 還原候補 offered 失敗", {
        entryId: entry.id,
        message: restoreError.message,
        code: restoreError.code,
      });
    }
    return {
      ok: false,
      code: bookingResult.code === "system_error" ? "system_error" : undefined,
      error:
        bookingResult.code === "system_error"
          ? "系統處理預約時發生錯誤，候補資格已保留，請稍後再試。"
          : bookingResult.error,
    };
  }

  const appointmentId = bookingResult.appointmentId;
  // 正式預約已建立、候補也已鎖定 claimed；回寫預約 id 移到背景，不擋回應
  after(async () => {
    try {
      const { error } = await supabase
        .from("waitlist_entries")
        .update({
          status: "claimed",
          claimed_appointment_id: appointmentId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", entry.id)
        .eq("shop_id", entry.shop_id);
      if (error) {
        console.error("[waitlist-claim] 背景回寫 claimed_appointment_id 失敗", {
          entryId: entry.id,
          appointmentId,
          message: error.message,
          code: error.code,
        });
      }
    } catch (error) {
      console.error("[waitlist-claim] 背景回寫 claimed_appointment_id 發生錯誤", {
        entryId: entry.id,
        appointmentId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  revalidatePath("/admin/waitlist");
  revalidatePath("/admin/calendar");
  revalidatePath("/my-bookings");
  return { ok: true, appointmentId };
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
  const shop = await getCurrentShopSettings();
  if (!shop || entry.shop_id !== shop.id) {
    console.warn("[waitlist-claim] decline shop mismatch", {
      entryId: entry.id,
      entryShopId: entry.shop_id,
      currentShopId: shop?.id ?? null,
    });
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
