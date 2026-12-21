import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { formatMinutes, timeToMinutes } from "@/lib/calendar";
import {
  WAITLIST_ENTRY_SELECT,
  findFreeSlotForWaitlistEntry,
  type WaitlistEntryRow,
} from "@/lib/waitlist-server";
import WaitlistClient, { type AdminWaitlistItem } from "./waitlist-client";
import styles from "./waitlist.module.css";

export const instant = false;
export const prefetch = "force-disabled";

const ENTRY_SELECT = WAITLIST_ENTRY_SELECT;

export default async function AdminWaitlistPage() {
  await connection();
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();

  if (!supabase || !shop) {
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <h1 className={styles.title}>候補名單</h1>
        </header>
        <div className={styles.emptyCard}>
          <p className={styles.emptyTitle}>目前無法載入候補名單</p>
          <p className={styles.emptyText}>
            請確認 Supabase 環境變數與店家資料是否已設定完成。
          </p>
        </div>
      </div>
    );
  }

  const { data: entryData, error: entryError } = await supabase
    .from("waitlist_entries")
    .select(ENTRY_SELECT)
    .eq("shop_id", shop.id)
    .in("status", ["waiting", "offered"])
    .order("created_at", { ascending: true })
    .limit(100);

  if (entryError) {
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <h1 className={styles.title}>候補名單</h1>
        </header>
        <div className={styles.emptyCard}>
          <p className={styles.emptyTitle}>尚未套用候補 migration</p>
          <p className={styles.emptyText}>
            請先在 Supabase SQL Editor 執行
            supabase/migrations/20261221_0014_waitlist.sql 與
            20261221_0015_waitlist_fixed_slot.sql。
          </p>
        </div>
      </div>
    );
  }

  const entries = (entryData ?? []) as WaitlistEntryRow[];
  const customerIds = Array.from(
    new Set(entries.map((entry) => entry.customer_id)),
  );
  const serviceIds = Array.from(
    new Set(entries.map((entry) => entry.service_id)),
  );
  const staffIds = Array.from(
    new Set(
      entries
        .map((entry) => entry.offered_staff_id ?? entry.staff_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const [customersResult, servicesResult, staffResult] = await Promise.all([
    customerIds.length > 0
      ? supabase
          .from("customers")
          .select("id, name, phone")
          .in("id", customerIds)
      : Promise.resolve({ data: [], error: null }),
    serviceIds.length > 0
      ? supabase
          .from("services")
          .select("id, name, duration_minutes")
          .in("id", serviceIds)
      : Promise.resolve({ data: [], error: null }),
    staffIds.length > 0
      ? supabase
          .from("staff_members")
          .select("id, display_name")
          .in("id", staffIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const customerMap = new Map(
    ((customersResult.data ?? []) as {
      id: string;
      name: string;
      phone: string | null;
    }[]).map((row) => [row.id, row]),
  );
  const serviceMap = new Map(
    ((servicesResult.data ?? []) as {
      id: string;
      name: string;
      duration_minutes: number | null;
    }[]).map((row) => [row.id, row]),
  );
  const staffMap = new Map(
    ((staffResult.data ?? []) as {
      id: string;
      display_name: string;
    }[]).map((row) => [row.id, row.display_name]),
  );

  // 同日期＋同服務的 waiting 依登記順序算順位
  const waitingByKey = new Map<string, WaitlistEntryRow[]>();
  for (const entry of entries) {
    if (entry.status !== "waiting") continue;
    const key = `${entry.date}:${entry.service_id}`;
    const list = waitingByKey.get(key) ?? [];
    list.push(entry);
    waitingByKey.set(key, list);
  }

  const items: AdminWaitlistItem[] = [];
  for (const entry of entries) {
    const customer = customerMap.get(entry.customer_id);
    const name = customer?.name ?? "候補客人";
    const key = `${entry.date}:${entry.service_id}`;
    const rankList = waitingByKey.get(key) ?? [];
    const rankIndex = rankList.findIndex((row) => row.id === entry.id);
    const canManualOffer =
      entry.status === "waiting"
        ? Boolean(
            await findFreeSlotForWaitlistEntry(supabase, entry, {
              id: shop.id,
              openTime: shop.openTime || "10:00",
              closeTime: shop.closeTime || "19:00",
              closedWeekdays: shop.closedWeekdays,
            }),
          )
        : false;

    const serviceRow = serviceMap.get(entry.service_id);
    const desiredStart = String(
      entry.desired_start ?? entry.earliest_start ?? "",
    ).slice(0, 5);
    const startMinutes = timeToMinutes(desiredStart);
    const fallbackDuration = Number(serviceRow?.duration_minutes ?? 60) || 60;
    let durationMinutes = 0;
    if (entry.desired_end) {
      const endMinutes = timeToMinutes(String(entry.desired_end).slice(0, 5));
      if (endMinutes !== null && startMinutes !== null && endMinutes > startMinutes) {
        durationMinutes = endMinutes - startMinutes;
      }
    }
    if (durationMinutes <= 0) durationMinutes = fallbackDuration;
    const desiredEnd = entry.desired_end
      ? String(entry.desired_end).slice(0, 5)
      : startMinutes !== null
        ? formatMinutes(startMinutes + durationMinutes)
        : "";

    items.push({
      id: entry.id,
      customerName: name,
      avatarInitial: Array.from(name.trim())[0] ?? "客",
      phone: customer?.phone ?? "",
      serviceName: serviceRow?.name ?? "服務",
      date: entry.date,
      desiredStart,
      desiredEnd,
      durationMinutes,
      status: entry.status === "offered" ? "offered" : "waiting",
      rank: entry.status === "waiting" ? rankIndex + 1 : null,
      claimDeadline: entry.claim_deadline,
      claimToken: entry.claim_token,
      offeredStart: entry.offered_start,
      staffName: entry.offered_staff_id
        ? staffMap.get(entry.offered_staff_id) ?? null
        : entry.staff_id
          ? staffMap.get(entry.staff_id) ?? null
          : null,
      canManualOffer,
    });
  }

  items.sort((a, b) => {
    if (a.status !== b.status) return a.status === "offered" ? -1 : 1;
    return 0;
  });

  const offeredCount = items.filter((item) => item.status === "offered").length;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>候補名單</h1>
        <p className={styles.subtitle}>
          {items.length} 位候補中・{offeredCount} 位認領中
        </p>
      </header>
      <WaitlistClient initialItems={items} />
    </div>
  );
}
