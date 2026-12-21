import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { loadReturnCards } from "@/lib/return-list";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import ReturnListClient, { type ReturnListCard } from "./return-list-client";
import styles from "./return-list.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function AdminReturnListPage() {
  await connection();
  await requireAdmin();

  const supabase = getSupabaseAdmin();
  let loadError: string | null = null;
  let cards: ReturnListCard[] = [];

  if (!supabase) {
    loadError =
      "尚未設定 Supabase 環境變數（NEXT_PUBLIC_SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY）。";
  } else {
    const shop = await getCurrentShopSettings();
    if (!shop) {
      loadError = "目前無法讀取店家資料，請確認資料庫已建立並執行 migration。";
    } else {
      const loaded = await loadReturnCards(supabase, shop);
      cards = loaded.map((card) => ({
        customerId: card.customerId,
        name: card.name,
        avatarInitial: card.avatarInitial,
        email: card.email,
        hasEmail: card.hasEmail,
        phone: card.phone,
        primaryReason: card.primaryReason,
        reasons: card.reasons,
        tagText: card.tagText,
        tagUrgent: card.tagUrgent,
        summaryText: card.summaryText,
        metaText: card.metaText,
        lineMessage: card.lineMessage,
        emailPreview: card.emailPreview,
      }));
    }
  }

  return (
    <div className={styles.page}>
      {loadError ? (
        <>
          <header className={styles.header}>
            <h1 className={styles.title}>回客清單</h1>
            <p className={styles.subtitle}>今天有 0 位值得聯絡</p>
          </header>
          <div className={styles.emptyCard}>
            <p className={styles.emptyTitle}>目前無法載入回客清單</p>
            <p className={styles.emptyText}>{loadError}</p>
          </div>
        </>
      ) : (
        <ReturnListClient initialCards={cards} />
      )}
    </div>
  );
}
