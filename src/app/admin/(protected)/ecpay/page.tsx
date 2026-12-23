import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  ECPAY_MIGRATION_HINT,
  loadEcpayShopRow,
  toEcpaySettingsPublic,
  type EcpaySettingsPublic,
} from "@/lib/ecpay-server";
import EcpaySettingsForm from "./ecpay-settings-form";
import styles from "./ecpay.module.css";

export const instant = false;
export const prefetch = "force-disabled";

export default async function EcpaySettingsPage() {
  await connection();
  await requireAdmin();

  const shop = await getCurrentShopSettings();
  let settings: EcpaySettingsPublic | null = null;
  let loadError: string | null = null;
  if (!shop) {
    loadError = "找不到店家資料，請稍後再試。";
  } else {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      loadError = "尚未設定 Supabase 環境變數。";
    } else {
      const rowResult = await loadEcpayShopRow(supabase, shop.id);
      if (rowResult.ok) settings = toEcpaySettingsPublic(rowResult.row);
      else
        loadError = rowResult.missingTable
          ? ECPAY_MIGRATION_HINT
          : rowResult.error;
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>綠界金流設定</h1>
          <p className={styles.subtitle}>每家店用自己的商家帳號</p>
        </div>
        <a href="/admin/ecpay/transactions" className={styles.headLink}>
          交易紀錄
        </a>
      </header>

      {settings ? (
        <EcpaySettingsForm initial={settings} />
      ) : (
        <section className={styles.card}>
          <p className={styles.errorText}>
            {loadError ?? "讀取綠界設定失敗，請稍後再試。"}
          </p>
        </section>
      )}

      <section className={styles.noteCard} aria-label="安全說明">
        <p className={styles.noteText}>
          每家店用自己的商家帳號收款，平台不經手錢。
        </p>
        <p className={styles.noteText}>
          金鑰只存後端加密，客人端永遠看不到。
        </p>
      </section>
    </div>
  );
}
