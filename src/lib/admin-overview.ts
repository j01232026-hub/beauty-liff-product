import { cache } from "react";
import { loadReturnCards } from "./return-list";
import { getCurrentShopSettings } from "./shop-settings-server";
import { getSupabaseAdmin } from "./supabase-admin";

export type AdminNavBadgeCounts = {
  depositPending: number;
  waitlistWaiting: number;
  returnReminder: number;
  pendingNotifications: number;
};

export const EMPTY_ADMIN_NAV_BADGE_COUNTS: AdminNavBadgeCounts = {
  depositPending: 0,
  waitlistWaiting: 0,
  returnReminder: 0,
  pendingNotifications: 0,
};

// 後台導覽徽章與總覽共用：訂金待核對（submitted）、候補等待人數（waiting）、今日回客提醒人數
export const loadAdminNavBadgeCounts = cache(
  async (shopId: string): Promise<AdminNavBadgeCounts> => {
    if (!shopId) return EMPTY_ADMIN_NAV_BADGE_COUNTS;
    const supabase = getSupabaseAdmin();
    if (!supabase) return EMPTY_ADMIN_NAV_BADGE_COUNTS;
    const shop = await getCurrentShopSettings();
    if (!shop || shop.id !== shopId) return EMPTY_ADMIN_NAV_BADGE_COUNTS;

    const [depositResult, waitlistResult, returnCards, notificationResult] =
      await Promise.all([
        supabase
          .from("appointments")
          .select("id", { count: "exact", head: true })
          .eq("shop_id", shopId)
          .eq("deposit_status", "submitted"),
        supabase
          .from("waitlist_entries")
          .select("id", { count: "exact", head: true })
          .eq("shop_id", shopId)
          .eq("status", "waiting"),
        loadReturnCards(supabase, shop).catch(() => []),
        supabase
          .from("notification_queue")
          .select("id", { count: "exact", head: true })
          .eq("shop_id", shopId)
          .eq("status", "pending"),
      ]);

    return {
      depositPending: depositResult.error ? 0 : (depositResult.count ?? 0),
      waitlistWaiting: waitlistResult.error ? 0 : (waitlistResult.count ?? 0),
      returnReminder: returnCards.length,
      pendingNotifications: notificationResult.error
        ? 0
        : (notificationResult.count ?? 0),
    };
  },
);
