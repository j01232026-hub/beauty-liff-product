"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  approveNotificationQueueItem,
  enqueueLineNotification,
  skipNotificationQueueItem,
} from "@/lib/line-queue";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type NotificationActionResult =
  | { ok: true; message: string }
  | { ok: false; error: string };

async function loadAdminContext() {
  if (!(await isAdminAuthenticated())) {
    return { ok: false as const, error: "請先登入後台。" };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false as const, error: "尚未設定 Supabase 環境變數。" };
  }
  const shop = await getCurrentShopSettings();
  if (!shop) {
    return { ok: false as const, error: "找不到目前店家資料。" };
  }
  return { ok: true as const, supabase, shop };
}

export async function approvePendingNotificationAction(input: {
  queueId?: unknown;
}): Promise<NotificationActionResult> {
  const ctx = await loadAdminContext();
  if (!ctx.ok) return ctx;
  const queueId = String(input?.queueId ?? "").trim();
  if (!queueId) return { ok: false, error: "缺少通知編號。" };

  const result = await approveNotificationQueueItem(ctx.supabase, {
    shopId: ctx.shop.id,
    queueId,
    operator: "admin",
  });
  revalidatePath("/admin/notifications");
  revalidatePath("/admin");
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, message: "已核准發送，LINE 通知已送出。" };
}

export async function skipPendingNotificationAction(input: {
  queueId?: unknown;
}): Promise<NotificationActionResult> {
  const ctx = await loadAdminContext();
  if (!ctx.ok) return ctx;
  const queueId = String(input?.queueId ?? "").trim();
  if (!queueId) return { ok: false, error: "缺少通知編號。" };

  const result = await skipNotificationQueueItem(ctx.supabase, {
    shopId: ctx.shop.id,
    queueId,
    operator: "admin",
  });
  revalidatePath("/admin/notifications");
  revalidatePath("/admin");
  if (!result.ok) return result;
  return { ok: true, message: "已略過這筆通知。" };
}

// 手動建立測試佇列：優先選已綁 LINE 的客人，方便驗證核准發送與額度扣減
export async function createTestQueueNotificationAction(): Promise<NotificationActionResult> {
  const ctx = await loadAdminContext();
  if (!ctx.ok) return ctx;
  const { supabase, shop } = ctx;

  let customer: { id: string; name: string } | null = null;
  const bound = await supabase
    .from("customers")
    .select("id, name")
    .eq("shop_id", shop.id)
    .not("line_user_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!bound.error && bound.data) {
    customer = {
      id: String((bound.data as { id: string }).id),
      name: String((bound.data as { name?: string | null }).name ?? ""),
    };
  } else {
    const anyCustomer = await supabase
      .from("customers")
      .select("id, name")
      .eq("shop_id", shop.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!anyCustomer.error && anyCustomer.data) {
      customer = {
        id: String((anyCustomer.data as { id: string }).id),
        name: String((anyCustomer.data as { name?: string | null }).name ?? ""),
      };
    }
  }
  if (!customer) {
    return { ok: false, error: "目前沒有客人資料，請先建立客人或完成 LINE 登入綁定。" };
  }

  const content = `【測試通知】${customer.name || "您好"}，這是一筆手動建立的測試通知，用來確認 LINE 推播、待發送通知佇列與本月額度紀錄正常。`;
  const result = await enqueueLineNotification(supabase, {
    shopId: shop.id,
    customerId: customer.id,
    kind: "manual",
    content,
    dedupeKey: `manual_test:${randomUUID()}`,
  });
  if (!result.ok) return result;

  revalidatePath("/admin/notifications");
  revalidatePath("/admin");
  return { ok: true, message: "已建立一筆測試待發送通知。" };
}
