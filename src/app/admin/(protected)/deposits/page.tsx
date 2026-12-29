import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { normalizeDepositStatus } from "@/lib/deposit";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import DepositsClient, { type DepositCardItem } from "./deposits-client";
import styles from "./deposits.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type AppointmentRow = {
  id: string;
  customer_id: string | null;
  customer_name: string;
  service_name: string;
  starts_at: string;
  status: string;
  source: string;
  deposit_amount: number | null;
  deposit_status: string | null;
  deposit_due_at: string | null;
  transfer_last5: string | null;
  deposit_refunded_at: string | null;
};

const STATUS_ORDER: Record<string, number> = {
  submitted: 0,
  pending: 1,
  confirmed: 2,
  refunded: 3,
  forfeited: 4,
  expired: 5,
};

export default async function AdminDepositsPage() {
  await connection();
  await requireAdmin();

  const supabase = getSupabaseAdmin();
  const shop = await getAdminShopSettings();

  if (!supabase || !shop) {
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <h1 className={styles.title}>訂金核對</h1>
        </header>
        <div className={styles.emptyCard}>
          <p className={styles.emptyTitle}>目前無法載入訂金資料</p>
          <p className={styles.emptyText}>
            請確認 Supabase 環境變數與店家資料是否已設定完成。
          </p>
        </div>
      </div>
    );
  }

  const nowIso = new Date().toISOString();
  const [depositResult, manualResult] = await Promise.all([
    supabase
      .from("appointments")
      .select(
        "id, customer_id, customer_name, service_name, starts_at, status, source, deposit_amount, deposit_status, deposit_due_at, transfer_last5, deposit_refunded_at",
      )
      .eq("shop_id", shop.id)
      .in("deposit_status", [
        "pending",
        "submitted",
        "confirmed",
        "refunded",
        "forfeited",
        "expired",
      ])
      .order("starts_at", { ascending: false })
      .limit(100),
    supabase
      .from("appointments")
      .select(
        "id, customer_id, customer_name, service_name, starts_at, status, source, deposit_amount, deposit_status, deposit_due_at, transfer_last5, deposit_refunded_at",
      )
      .eq("shop_id", shop.id)
      .eq("status", "confirmed")
      .eq("source", "manual")
      .gte("starts_at", nowIso)
      .order("starts_at", { ascending: true })
      .limit(30),
  ]);

  if (depositResult.error) {
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <h1 className={styles.title}>訂金核對</h1>
          <p className={styles.subtitle}>核對客人匯款末五碼與旺季訂金</p>
        </header>
        <div className={styles.emptyCard}>
          <p className={styles.emptyTitle}>尚未套用旺季訂金 migration</p>
          <p className={styles.emptyText}>
            請先在 Supabase SQL Editor 執行
            supabase/migrations/20261221_0013_peak_deposit.sql。
          </p>
        </div>
      </div>
    );
  }

  const rows = (depositResult.data ?? []) as AppointmentRow[];
  const customerIds = Array.from(
    new Set(
      rows
        .map((row) => row.customer_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const emails = new Set<string>();
  if (customerIds.length > 0) {
    const { data: customers } = await supabase
      .from("customers")
      .select("id, email")
      .eq("shop_id", shop.id)
      .in("id", customerIds);
    for (const customer of customers ?? []) {
      const email = String((customer as { email?: string | null }).email ?? "").trim();
      if (email) emails.add((customer as { id: string }).id);
    }
  }

  const mapRow = (row: AppointmentRow): DepositCardItem => ({
    id: row.id,
    customerName: row.customer_name,
    serviceName: row.service_name,
    startsAt: row.starts_at,
    depositAmount: Number(row.deposit_amount ?? 0),
    depositStatus: normalizeDepositStatus(row.deposit_status),
    transferLast5: row.transfer_last5,
    depositDueAt: row.deposit_due_at,
    depositRefundedAt: row.deposit_refunded_at,
    source: row.source,
    hasEmail: Boolean(row.customer_id && emails.has(row.customer_id)),
  });

  const items = rows.map(mapRow).sort((a, b) => {
    const orderDiff =
      (STATUS_ORDER[a.depositStatus] ?? 9) -
      (STATUS_ORDER[b.depositStatus] ?? 9);
    if (orderDiff !== 0) return orderDiff;
    return new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime();
  });

  const manualItems = ((manualResult.data ?? []) as AppointmentRow[])
    .filter((row) => {
      const status = normalizeDepositStatus(row.deposit_status);
      return status === "none" || status === "waived";
    })
    .map(mapRow);

  const pendingCount = items.filter(
    (item) =>
      item.depositStatus === "submitted" || item.depositStatus === "pending",
  ).length;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>訂金核對</h1>
        <p className={styles.subtitle}>待處理 {pendingCount} 筆</p>
      </header>
      <DepositsClient initialItems={items} manualItems={manualItems} />
    </div>
  );
}
