import { connection } from "next/server";
import {
  LineLoginButton,
  LineLogoutButton,
} from "@/components/line-auth-provider";
import CustomerAvatar from "@/app/customer-avatar";
import { isoToTaipeiParts } from "@/lib/calendar";
import { getCurrentCustomer } from "@/lib/customer-session";
import { getLineLoginConfig, LINE_LOGIN_DISABLED_MESSAGE } from "@/lib/line-config";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  ENTITLEMENT_KIND_LABELS,
  ENTITLEMENT_STATUS_LABELS,
  WALLET_ACCOUNTS,
  WALLET_ACCOUNT_LABELS,
  WALLET_LEDGER_KIND_LABELS,
  formatLedgerChange,
  formatWalletAmount,
  getWalletBalances,
  type EntitlementKind,
  type EntitlementStatus,
  type WalletAccount,
  type WalletLedgerKind,
} from "@/lib/wallet";
import WalletPhoneForm from "./wallet-phone-form";
import styles from "./wallet.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type LedgerRow = {
  id: string;
  account: WalletAccount;
  change_amount: number;
  balance_after: number;
  kind: WalletLedgerKind;
  note: string | null;
  created_at: string;
};

type EntitlementRow = {
  id: string;
  title: string;
  kind: EntitlementKind;
  expires_at: string;
  status: EntitlementStatus;
};

function formatLedgerTime(iso: string): string {
  const parts = isoToTaipeiParts(iso);
  const dateParts = parts.date.split("-");
  return dateParts.length === 3
    ? `${dateParts[1]}/${dateParts[2]} ${parts.time}`
    : `${parts.date} ${parts.time}`;
}

export default async function WalletPage() {
  await connection();
  const [shop, customer] = await Promise.all([
    getCurrentShopSettings(),
    getCurrentCustomer(),
  ]);
  const lineLogin = getLineLoginConfig();

  if (!customer) {
    return (
      <main className={styles.page}>
        <div className={styles.container}>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className={styles.backLink}>
            ‹ 返回首頁
          </a>
          <header className={styles.header}>
            {shop?.name && <p className={styles.eyebrow}>{shop.name}</p>}
            <h1 className={`${styles.title} ${styles.serif}`}>會員錢包</h1>
            <p className={styles.subtitle}>
              使用 LINE 登入後，即可查看儲值金、商品券與課程堂數，免輸入手機。
            </p>
          </header>
          <section className={styles.loginCard}>
            <p className={styles.loginTitle}>LINE 登入</p>
            <p className={styles.loginText}>
              登入後自動顯示本人的會員資料、錢包餘額與售後權益。
              {!lineLogin.enabled ? ` ${LINE_LOGIN_DISABLED_MESSAGE}` : ""}
            </p>
            <LineLoginButton className={styles.loginButton}>
              LINE 登入
            </LineLoginButton>
            {!lineLogin.enabled && (
              <p className={styles.disabledNotice} role="status">
                LINE 登入功能已自動停用；未登入仍可使用手機查詢預約。
              </p>
            )}
            <a href="/my-bookings" className={styles.secondaryLink}>
              改用手機查詢我的預約
            </a>
          </section>
        </div>
      </main>
    );
  }

  const supabase = getSupabaseAdmin();
  const walletResult = supabase
    ? await getWalletBalances(supabase, shop?.id ?? customer.shopId, customer.id)
    : null;

  let ledger: LedgerRow[] = [];
  let ledgerError: string | null = null;
  let entitlements: EntitlementRow[] = [];
  if (supabase) {
    const [ledgerResult, entitlementsResult] = await Promise.all([
      supabase
        .from("wallet_ledger")
        .select("id, account, change_amount, balance_after, kind, note, created_at")
        .eq("shop_id", shop?.id ?? customer.shopId)
        .eq("customer_id", customer.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(30),
      supabase
        .from("entitlements")
        .select("id, title, kind, expires_at, status")
        .eq("shop_id", shop?.id ?? customer.shopId)
        .eq("customer_id", customer.id)
        .order("created_at", { ascending: false })
        .limit(30),
    ]);
    if (ledgerResult.error) {
      ledgerError = "目前無法讀取錢包紀錄。";
    } else {
      ledger = (ledgerResult.data ?? []) as LedgerRow[];
    }
    if (!entitlementsResult.error) {
      entitlements = (entitlementsResult.data ?? []) as EntitlementRow[];
    }
  }

  const displayName = customer.name || customer.lineDisplayName || "會員";

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={styles.backLink}>
          ‹ 返回首頁
        </a>
        <header className={styles.header}>
          {shop?.name && <p className={styles.eyebrow}>{shop.name}</p>}
          <h1 className={`${styles.title} ${styles.serif}`}>會員錢包</h1>
          <p className={styles.subtitle}>已使用 LINE 登入，以下為本人會員資料。</p>
        </header>

        <section className={styles.profileCard}>
          <div className={styles.profileTop}>
            <div className={styles.profileIdentity}>
              <CustomerAvatar
                avatarUrl={customer.linePictureUrl}
                alt={displayName}
              />
              <div className={styles.profileText}>
                <p className={styles.profileName}>{displayName}</p>
                <p className={styles.profileMeta}>
                  {customer.lineDisplayName
                    ? `LINE：${customer.lineDisplayName}`
                    : "LINE 已綁定"}
                </p>
              </div>
            </div>
            <LineLogoutButton className={styles.logoutButton}>
              登出
            </LineLogoutButton>
          </div>
          <WalletPhoneForm initialPhone={customer.phone} />
        </section>

        {!supabase || !walletResult ? (
          <p className={styles.noticeError} role="alert">
            系統尚未完成設定，暫時無法讀取錢包資料。
          </p>
        ) : !walletResult.ok ? (
          <p className={styles.noticeError} role="alert">
            {walletResult.error}
          </p>
        ) : (
          <section className={styles.section}>
            <h2 className={`${styles.sectionTitle} ${styles.serif}`}>錢包餘額</h2>
            <div className={styles.walletGrid}>
              {WALLET_ACCOUNTS.map((account) => (
                <article key={account} className={styles.walletCard}>
                  <p className={styles.walletLabel}>
                    {WALLET_ACCOUNT_LABELS[account]}
                  </p>
                  <p className={styles.walletValue}>
                    {formatWalletAmount(
                      account,
                      walletResult.balances[account] ?? 0,
                    )}
                  </p>
                </article>
              ))}
            </div>
          </section>
        )}

        <section className={styles.section}>
          <h2 className={`${styles.sectionTitle} ${styles.serif}`}>售後權益</h2>
          {entitlements.length === 0 ? (
            <p className={styles.emptyText}>目前沒有售後權益紀錄。</p>
          ) : (
            <div className={styles.listCard}>
              {entitlements.map((item) => (
                <div key={item.id} className={styles.entitlementRow}>
                  <div>
                    <p className={styles.rowTitle}>{item.title}</p>
                    <p className={styles.rowMeta}>
                      {ENTITLEMENT_KIND_LABELS[item.kind] ?? item.kind}・到期日{" "}
                      {item.expires_at}
                    </p>
                  </div>
                  <span
                    className={
                      item.status === "active"
                        ? styles.badgeActive
                        : styles.badgeMuted
                    }
                  >
                    {ENTITLEMENT_STATUS_LABELS[item.status] ?? item.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={styles.section}>
          <h2 className={`${styles.sectionTitle} ${styles.serif}`}>錢包紀錄</h2>
          {ledgerError ? (
            <p className={styles.noticeError} role="alert">
              {ledgerError}
            </p>
          ) : ledger.length === 0 ? (
            <p className={styles.emptyText}>目前沒有錢包異動紀錄。</p>
          ) : (
            <div className={styles.listCard}>
              {ledger.map((row) => (
                <div key={row.id} className={styles.ledgerRow}>
                  <div className={styles.ledgerMain}>
                    <p className={styles.rowTitle}>
                      {WALLET_ACCOUNT_LABELS[row.account] ?? row.account}・
                      {WALLET_LEDGER_KIND_LABELS[row.kind] ?? row.kind}
                    </p>
                    <p className={styles.rowMeta}>
                      {formatLedgerTime(row.created_at)}
                      {row.note ? `・${row.note}` : ""}
                    </p>
                  </div>
                  <div className={styles.ledgerRight}>
                    <p
                      className={
                        row.change_amount >= 0
                          ? styles.ledgerIncrease
                          : styles.ledgerDecrease
                      }
                    >
                      {formatLedgerChange(row.account, row.change_amount)}
                    </p>
                    <p className={styles.ledgerBalance}>
                      餘額{" "}
                      {formatWalletAmount(row.account, row.balance_after)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className={styles.footerLinks}>
          <a href="/my-bookings" className={styles.footerLink}>
            查看我的預約
          </a>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className={styles.footerLink}>
            返回首頁
          </a>
        </div>
      </div>
    </main>
  );
}
