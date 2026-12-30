import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { LINE_MESSAGING_DISABLED_MESSAGE } from "@/lib/line-config";
import { resolveShopLineMessagingAccess } from "@/lib/line-connection-server";
import {
  NOTIFICATION_QUEUE_KIND_LABELS,
  getMonthlyLineUsage,
  type NotificationQueueKind,
} from "@/lib/line-queue";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import PendingNotificationsClient from "./pending-notifications-client";
import type {
  AdminLineLogItem,
  AdminPendingNotificationItem,
  MonthlyUsageView,
} from "./types";
import styles from "./notifications.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type QueueRow = {
  id: string;
  customer_id: string | null;
  kind: NotificationQueueKind;
  content: string;
  created_at: string;
  error: string | null;
  send_attempts: number;
};

type LogRow = {
  id: string;
  customer_id: string | null;
  kind: string | null;
  content: string;
  status: "sent" | "failed";
  error: string | null;
  operator: string | null;
  created_at: string;
};

function kindLabel(kind: string): string {
  return (
    NOTIFICATION_QUEUE_KIND_LABELS[kind as NotificationQueueKind] ?? kind
  );
}

export default async function AdminNotificationsPage() {
  await connection();
  await requireAdmin();

  const supabase = getSupabaseAdmin();
  const shop = await getAdminShopSettings();

  if (!supabase || !shop) {
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <h1 className={styles.title}>待發送通知</h1>
        </header>
        <section className={styles.emptyCard} role="alert">
          <p className={styles.emptyTitle}>目前無法載入待發送通知</p>
          <p className={styles.emptyText}>
            請確認 Supabase 環境變數與店家資料是否已設定完成。
          </p>
        </section>
      </div>
    );
  }

  const messagingAccess = await resolveShopLineMessagingAccess(supabase, shop.id);
  const [queueResult, logsResult, usageResult] = await Promise.all([
    supabase
      .from("notification_queue")
      .select(
        "id, customer_id, kind, content, created_at, error, send_attempts",
      )
      .eq("shop_id", shop.id)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("line_push_logs")
      .select(
        "id, customer_id, kind, content, status, error, operator, created_at",
      )
      .eq("shop_id", shop.id)
      .order("created_at", { ascending: false })
      .limit(10),
    getMonthlyLineUsage(supabase, shop.id),
  ]);

  if (queueResult.error) {
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <h1 className={styles.title}>待發送通知</h1>
        </header>
        <section className={styles.emptyCard} role="alert">
          <p className={styles.emptyTitle}>尚未套用待發送通知 migration</p>
          <p className={styles.emptyText}>
            請先在 Supabase SQL Editor 執行
            supabase/migrations/20261222_0024_line_login_and_notification_queue.sql。
          </p>
        </section>
      </div>
    );
  }

  const queueRows = (queueResult.data ?? []) as QueueRow[];
  const logRows = logsResult.error ? [] : ((logsResult.data ?? []) as LogRow[]);

  const customerIds = Array.from(
    new Set(
      [
        ...queueRows.map((row) => row.customer_id),
        ...logRows.map((row) => row.customer_id),
      ].filter((id): id is string => Boolean(id)),
    ),
  );

  const customerMap = new Map<
    string,
    { name: string; phone: string | null; lineUserId: string | null }
  >();
  if (customerIds.length > 0) {
    const { data: customerRows } = await supabase
      .from("customers")
      .select("id, name, phone, line_user_id")
      .eq("shop_id", shop.id)
      .in("id", customerIds);
    for (const row of (customerRows ?? []) as {
      id: string;
      name: string | null;
      phone: string | null;
      line_user_id: string | null;
    }[]) {
      customerMap.set(row.id, {
        name: String(row.name ?? ""),
        phone: row.phone,
        lineUserId: row.line_user_id,
      });
    }
  }

  const items: AdminPendingNotificationItem[] = queueRows.map((row) => {
    const customer = row.customer_id
      ? customerMap.get(row.customer_id)
      : undefined;
    return {
      id: row.id,
      customerName: customer?.name || "未命名客人",
      customerPhone: customer?.phone ?? "",
      customerLineBound: Boolean(customer?.lineUserId),
      kind: row.kind,
      kindLabel: kindLabel(row.kind),
      content: row.content,
      createdAt: row.created_at,
      error: row.error,
      sendAttempts: Number(row.send_attempts ?? 0),
    };
  });

  const recentLogs: AdminLineLogItem[] = logRows.map((row) => {
    const customer = row.customer_id
      ? customerMap.get(row.customer_id)
      : undefined;
    return {
      id: row.id,
      customerName: customer?.name || "未命名客人",
      kindLabel: kindLabel(row.kind ?? ""),
      content: row.content,
      status: row.status,
      error: row.error,
      operator: row.operator,
      createdAt: row.created_at,
    };
  });

  const usage: MonthlyUsageView = usageResult.ok
    ? {
        ok: true,
        sent: usageResult.sent,
        limit: usageResult.limit,
        remaining: usageResult.remaining,
      }
    : {
        ok: false,
        sent: usageResult.sent,
        limit: usageResult.limit,
        remaining: usageResult.remaining,
        error: usageResult.error,
      };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>待發送通知</h1>
        <p className={styles.subtitle}>
          事件發生時會自動建立通知，核准後才透過 LINE 發送；成功發送才計入本月額度。
        </p>
      </header>
      <PendingNotificationsClient
        items={items}
        recentLogs={recentLogs}
        usage={usage}
        messagingEnabled={messagingAccess.ok}
        messagingDisabledText={
          messagingAccess.ok
            ? LINE_MESSAGING_DISABLED_MESSAGE
            : messagingAccess.error
        }
      />
    </div>
  );
}
