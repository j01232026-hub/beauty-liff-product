"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-auth";
import { scheduleReturnReminderNotification } from "@/lib/notifications";
import { loadReturnCards, type ReturnReason } from "@/lib/return-list";
import type { ShopSettings } from "@/lib/shop-settings";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

type ReturnContext =
  | { ok: false; error: string }
  | { ok: true; supabase: SupabaseClient; shop: ShopSettings };

async function getReturnContext(): Promise<ReturnContext> {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  }
  const shop = await getCurrentShopSettings();
  if (!shop) {
    return { ok: false, error: "目前無法讀取店家設定。" };
  }
  return { ok: true, supabase, shop };
}

export async function recordReturnContactAction(input: {
  customerId: string;
  reason: ReturnReason;
  action: "copy_line" | "skip";
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const ctx = await getReturnContext();
  if (!ctx.ok) return ctx;
  if (!input.customerId) return { ok: false, error: "缺少客人資料。" };
  if (input.action !== "copy_line" && input.action !== "skip") {
    return { ok: false, error: "不支援的動作。" };
  }

  const { error } = await ctx.supabase.from("return_contacts").insert({
    shop_id: ctx.shop.id,
    customer_id: input.customerId,
    reason: input.reason,
    action: input.action,
  });
  if (error) {
    return { ok: false, error: "無法記錄聯絡狀態，請稍後再試。" };
  }
  revalidatePath("/admin/return-list");
  return { ok: true };
}

export type SendReturnReminderResult =
  | { ok: true; status: "sent" | "pending"; message: string }
  | {
      ok: false;
      code?: "no_email" | "recent_email";
      error: string;
    };

export async function sendReturnReminderAction(input: {
  customerId: string;
  reason: ReturnReason;
}): Promise<SendReturnReminderResult> {
  const ctx = await getReturnContext();
  if (!ctx.ok) return ctx;

  const { supabase, shop } = ctx;
  const cards = await loadReturnCards(supabase, shop);
  const card = cards.find((item) => item.customerId === input.customerId);
  if (!card) {
    const thirtyDaysAgoIso = new Date(
      Date.now() - THIRTY_DAYS_MS,
    ).toISOString();
    const { data: recentContact } = await supabase
      .from("return_contacts")
      .select("action")
      .eq("shop_id", shop.id)
      .eq("customer_id", input.customerId)
      .gte("created_at", thirtyDaysAgoIso)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (recentContact?.action === "email") {
      return {
        ok: false,
        code: "recent_email",
        error:
          "這位客人 30 天內已寄過回客提醒信，同一客人 30 天內最多一封，已阻止重複寄送。",
      };
    }
    if (recentContact) {
      return {
        ok: false,
        error: "這位客人 30 天內已聯絡或已略過，暫時不再列入回客清單。",
      };
    }
    return {
      ok: false,
      error: "這位客人目前不在回客清單中（可能已有未來預約）。",
    };
  }
  if (!card.hasEmail) {
    return { ok: false, code: "no_email", error: "這位客人沒有填寫 Email。" };
  }

  const thirtyDaysAgo = new Date(Date.now() - THIRTY_DAYS_MS).toISOString();
  const { data: recentEmail, error: recentError } = await supabase
    .from("return_contacts")
    .select("id, created_at")
    .eq("shop_id", shop.id)
    .eq("customer_id", card.customerId)
    .eq("action", "email")
    .gte("created_at", thirtyDaysAgo)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (recentError) {
    return { ok: false, error: "無法確認寄信紀錄，請稍後再試。" };
  }
  if (recentEmail) {
    return {
      ok: false,
      code: "recent_email",
      error:
        "這位客人 30 天內已寄過回客提醒信，同一客人 30 天內最多一封，已阻止重複寄送。",
    };
  }

  const outcome = await scheduleReturnReminderNotification(supabase, {
    shopId: shop.id,
    customerId: card.customerId,
    summaryLines: card.summaryText ? [card.summaryText] : [],
    entitlement: card.entitlement
      ? {
          title: card.entitlement.title,
          expiresAt: card.entitlement.expiresAt,
        }
      : null,
  });

  if (outcome === "failed") {
    return { ok: false, error: "寄信失敗，請稍後再試或改用複製 LINE 訊息。" };
  }

  const { error: recordError } = await supabase
    .from("return_contacts")
    .insert({
      shop_id: shop.id,
      customer_id: card.customerId,
      reason: card.primaryReason,
      action: "email",
    });
  if (recordError) {
    return {
      ok: false,
      error: "信件已處理，但無法寫入聯絡紀錄，請重新整理頁面確認。",
    };
  }

  revalidatePath("/admin/return-list");
  if (outcome === "pending") {
    return {
      ok: true,
      status: "pending",
      message: "已建立提醒信，待寄信服務設定後由系統自動寄出。",
    };
  }
  return { ok: true, status: "sent", message: "提醒信已寄出。" };
}
