import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { isoToTaipeiParts, todayInTaipei } from "@/lib/calendar";
import { loadCourseServices } from "@/lib/course";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  ENTITLEMENT_KIND_LABELS,
  ENTITLEMENT_STATUS_LABELS,
  WALLET_ACCOUNTS,
  WALLET_ACCOUNT_LABELS,
  WALLET_LEDGER_KIND_LABELS,
  WALLET_MIGRATION_HINT,
  formatLedgerChange,
  formatWalletAmount,
  isMissingWalletTable,
  sumWalletLedger,
  type EntitlementKind,
  type EntitlementStatus,
  type WalletAccount,
  type WalletLedgerKind,
} from "@/lib/wallet";
import { AdjustWalletForm, CustomerInfoForm } from "./customer-forms";
import WalletSaleLauncher from "./wallet-sale";
import styles from "../customers.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type CustomerDetailPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
};

type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  note: string | null;
  birthday: string | null;
  created_at: string;
};

type LedgerEntry = {
  id: string;
  account: WalletAccount;
  change_amount: number;
  balance_after: number;
  kind: WalletLedgerKind;
  note: string | null;
  checkout_id: string | null;
  created_at: string;
};

type EntitlementRow = {
  id: string;
  title: string;
  kind: EntitlementKind;
  expires_at: string;
  status: EntitlementStatus;
  created_at: string;
};

function formatLedgerTime(iso: string): string {
  const parts = isoToTaipeiParts(iso);
  const dateParts = parts.date.split("-");
  return dateParts.length === 3
    ? `${dateParts[1]}/${dateParts[2]} ${parts.time}`
    : `${parts.date} ${parts.time}`;
}

export default async function CustomerDetailPage({
  params,
  searchParams,
}: CustomerDetailPageProps) {
  await connection();
  await requireAdmin();

  const { id } = await params;
  const query = await searchParams;
  const notice =
    typeof query.notice === "string" && query.notice ? query.notice : null;

  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();

  if (!supabase || !shop) {
    return (
      <div className={styles.content}>
        {/* 原生連結 */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/admin/customers" className={styles.backLink}>
          ‹ 返回客人清單
        </a>
        <p className={styles.errorBox} role="alert">
          目前無法載入客人資料，請確認 Supabase 環境變數與店家資料。
        </p>
      </div>
    );
  }

  const [customerResult, ledgerResult, entitlementsResult, courseServices] =
    await Promise.all([
    supabase
      .from("customers")
      .select("id, name, phone, email, note, birthday, created_at")
      .eq("id", id)
      .eq("shop_id", shop.id)
      .maybeSingle(),
    supabase
      .from("wallet_ledger")
      .select(
        "id, account, change_amount, balance_after, kind, note, checkout_id, created_at",
      )
      .eq("shop_id", shop.id)
      .eq("customer_id", id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }),
    supabase
      .from("entitlements")
      .select("id, title, kind, expires_at, status, created_at")
      .eq("shop_id", shop.id)
      .eq("customer_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
    loadCourseServices(supabase, shop.id),
  ]);

  if (customerResult.error) {
    return (
      <div className={styles.content}>
        {/* 原生連結 */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/admin/customers" className={styles.backLink}>
          ‹ 返回客人清單
        </a>
        <p className={styles.errorBox} role="alert">
          讀取客人資料時發生錯誤，請稍後再試。
        </p>
      </div>
    );
  }

  const customer = customerResult.data as CustomerRow | null;
  if (!customer) {
    return (
      <div className={styles.content}>
        {/* 原生連結 */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/admin/customers" className={styles.backLink}>
          ‹ 返回客人清單
        </a>
        <p className={styles.errorBox} role="alert">
          找不到這筆客人資料。
        </p>
      </div>
    );
  }

  const walletMissing =
    Boolean(ledgerResult.error) && isMissingWalletTable(ledgerResult.error);
  const walletError = ledgerResult.error
    ? walletMissing
      ? WALLET_MIGRATION_HINT
      : "讀取錢包流水失敗，請稍後再試。"
    : null;
  const ledgerEntries = walletMissing
    ? []
    : ((ledgerResult.data ?? []) as LedgerEntry[]);
  const balances = sumWalletLedger(
    ledgerEntries.map((entry) => ({
      account: entry.account,
      change_amount: entry.change_amount,
    })),
  );

  const entitlementsMissing =
    Boolean(entitlementsResult.error) &&
    isMissingWalletTable(entitlementsResult.error);
  const entitlementsError = entitlementsResult.error
    ? entitlementsMissing
      ? WALLET_MIGRATION_HINT
      : "讀取售後權益失敗，請稍後再試。"
    : null;
  const entitlements = entitlementsMissing
    ? []
    : ((entitlementsResult.data ?? []) as EntitlementRow[]);
  const today = todayInTaipei();

  const created = isoToTaipeiParts(customer.created_at);
  const createdLabel = created.date.replaceAll("-", "/");

  return (
    <div className={styles.content}>
      <header className={styles.header}>
        {/* 原生連結 */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/admin/customers" className={styles.backLink}>
          ‹ 返回客人清單
        </a>
        <div className={styles.titleRow}>
          <h1 className={styles.pageTitle}>{customer.name}</h1>
          <WalletSaleLauncher
            customerId={customer.id}
            customerName={customer.name}
            topupPlans={shop.topupPlans}
            courseServices={courseServices}
          />
        </div>
        <p className={styles.pageSub}>
          {customer.phone || "未填手機"}・建立於 {createdLabel}
        </p>
      </header>

      {notice && (
        <p className={styles.noticeBox} role="status">
          {notice}
        </p>
      )}

      <section className={styles.walletGrid} aria-label="三帳戶餘額">
        {WALLET_ACCOUNTS.map((account) => (
          <div key={account} className={styles.walletCard}>
            <p className={styles.walletLabel}>
              {WALLET_ACCOUNT_LABELS[account]}
            </p>
            <p className={styles.walletNumber}>
              {balances[account].toLocaleString("zh-TW")}
            </p>
            <p className={styles.walletUnit}>
              {account === "course_sessions" ? "堂" : "NT$"}
            </p>
          </div>
        ))}
      </section>

      {walletError && (
        <p className={styles.errorBox} role="alert">
          {walletError}
        </p>
      )}

      <CustomerInfoForm
        customer={{
          id: customer.id,
          name: customer.name,
          phone: customer.phone ?? "",
          email: customer.email ?? "",
          note: customer.note ?? "",
          birthday: customer.birthday ?? "",
        }}
      />

      <AdjustWalletForm customerId={customer.id} />

      <section className={styles.card} aria-label="錢包流水">
        <h2 className={styles.sectionTitle}>流水紀錄</h2>
        {ledgerEntries.length === 0 ? (
          <p className={styles.emptyHint}>
            尚無流水紀錄。可從上方「手動調整」新增期初餘額或儲值。
          </p>
        ) : (
          <div className={styles.ledgerList}>
            {ledgerEntries.map((entry) => (
              <div key={entry.id} className={styles.ledgerRow}>
                <div className={styles.ledgerMain}>
                  <p className={styles.ledgerMeta}>
                    {formatLedgerTime(entry.created_at)}・
                    {WALLET_ACCOUNT_LABELS[entry.account] ?? entry.account}
                  </p>
                  <p className={styles.ledgerNote}>
                    {entry.note ||
                      WALLET_LEDGER_KIND_LABELS[entry.kind] ||
                      entry.kind}
                  </p>
                </div>
                <div className={styles.ledgerRight}>
                  <p
                    className={
                      entry.change_amount < 0
                        ? `${styles.ledgerChange} ${styles.ledgerChangeDecrease}`
                        : styles.ledgerChange
                    }
                  >
                    {formatLedgerChange(entry.account, entry.change_amount)}
                  </p>
                  <p className={styles.ledgerBalance}>
                    餘額{" "}
                    {formatWalletAmount(entry.account, entry.balance_after)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={styles.card} aria-label="售後權益">
        <h2 className={styles.sectionTitle}>權益清單</h2>
        {entitlementsError && (
          <p className={styles.errorBox} role="alert">
            {entitlementsError}
          </p>
        )}
        {!entitlementsError && entitlements.length === 0 ? (
          <p className={styles.emptyHint}>目前沒有售後權益。</p>
        ) : entitlements.length > 0 ? (
          <div className={styles.entitlementList}>
            {entitlements.map((entitlement) => {
              const displayStatus: EntitlementStatus =
                entitlement.status === "active" &&
                entitlement.expires_at < today
                  ? "expired"
                  : entitlement.status;
              const expiresLabel = String(entitlement.expires_at).replaceAll(
                "-",
                "/",
              );
              return (
                <div key={entitlement.id} className={styles.entitlementRow}>
                  <div className={styles.entitlementMain}>
                    <p className={styles.entitlementTitle}>
                      {entitlement.title}
                    </p>
                    <p className={styles.entitlementMeta}>
                      {ENTITLEMENT_KIND_LABELS[entitlement.kind] ??
                        entitlement.kind}
                      ・到期日 {expiresLabel}
                    </p>
                  </div>
                  <span
                    className={
                      displayStatus === "active"
                        ? styles.badge
                        : styles.badgeMuted
                    }
                  >
                    {ENTITLEMENT_STATUS_LABELS[displayStatus] ?? displayStatus}
                  </span>
                </div>
              );
            })}
          </div>
        ) : null}
      </section>
    </div>
  );
}
