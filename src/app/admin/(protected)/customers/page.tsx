import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  WALLET_ACCOUNT_LABELS,
  WALLET_MIGRATION_HINT,
  emptyWalletBalances,
  formatTwd,
  formatWalletAmount,
  isMissingWalletTable,
  sumWalletLedger,
  type WalletBalances,
} from "@/lib/wallet";
import styles from "./customers.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type CustomersPageProps = {
  searchParams: Promise<{ q?: string; notice?: string }>;
};

type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  note: string | null;
  created_at: string;
};

export default async function CustomersPage({
  searchParams,
}: CustomersPageProps) {
  await connection();
  await requireAdmin();

  const params = await searchParams;
  const query =
    typeof params.q === "string" ? params.q.trim().slice(0, 60) : "";
  const notice =
    typeof params.notice === "string" && params.notice ? params.notice : null;

  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();

  if (!supabase || !shop) {
    return (
      <div className={styles.content}>
        <header className={styles.header}>
          <h1 className={styles.pageTitle}>客人</h1>
        </header>
        <p className={styles.errorBox} role="alert">
          目前無法載入客人資料，請確認 Supabase 環境變數與店家資料。
        </p>
      </div>
    );
  }

  const { data: customerData, error: customerError } = await supabase
    .from("customers")
    .select("id, name, phone, email, note, created_at")
    .eq("shop_id", shop.id)
    .order("created_at", { ascending: false })
    .limit(500);

  if (customerError) {
    return (
      <div className={styles.content}>
        <header className={styles.header}>
          <h1 className={styles.pageTitle}>客人</h1>
        </header>
        <p className={styles.errorBox} role="alert">
          讀取客人資料時發生錯誤，請稍後再試。
        </p>
      </div>
    );
  }

  const allCustomers = (customerData ?? []) as CustomerRow[];
  const queryLower = query.toLowerCase();
  const queryDigits = query.replace(/\D/g, "");
  const matched = query
    ? allCustomers.filter((customer) => {
        const nameMatch = customer.name.toLowerCase().includes(queryLower);
        const phoneMatch = (customer.phone ?? "")
          .toLowerCase()
          .includes(queryLower);
        const digitsMatch =
          queryDigits.length > 0 &&
          (customer.phone ?? "").replace(/\D/g, "").includes(queryDigits);
        return nameMatch || phoneMatch || digitsMatch;
      })
    : allCustomers;
  const customers = matched.slice(0, 200);

  const balancesByCustomer = new Map<string, WalletBalances>();
  let walletError: string | null = null;

  if (customers.length > 0) {
    const ids = customers.map((customer) => customer.id);
    const { data: ledgerData, error: ledgerError } = await supabase
      .from("wallet_ledger")
      .select("customer_id, account, change_amount")
      .eq("shop_id", shop.id)
      .in("customer_id", ids);

    if (ledgerError) {
      walletError = isMissingWalletTable(ledgerError)
        ? WALLET_MIGRATION_HINT
        : "讀取錢包餘額失敗，請稍後再試。";
    } else {
      const rowsByCustomer = new Map<
        string,
        { account: string; change_amount: number | string }[]
      >();
      for (const row of (ledgerData ?? []) as {
        customer_id: string;
        account: string;
        change_amount: number | string;
      }[]) {
        const list = rowsByCustomer.get(row.customer_id) ?? [];
        list.push({ account: row.account, change_amount: row.change_amount });
        rowsByCustomer.set(row.customer_id, list);
      }
      for (const customer of customers) {
        balancesByCustomer.set(
          customer.id,
          sumWalletLedger(rowsByCustomer.get(customer.id) ?? []),
        );
      }
    }
  }

  return (
    <div className={styles.content}>
      <header className={styles.header}>
        <h1 className={styles.pageTitle}>客人</h1>
        <p className={styles.pageSub}>
          {query
            ? `搜尋「${query}」共 ${matched.length} 位`
            : `共 ${allCustomers.length} 位客人`}
        </p>
      </header>

      {notice && (
        <p className={styles.noticeBox} role="status">
          {notice}
        </p>
      )}

      <form
        className={styles.searchForm}
        method="get"
        action="/admin/customers"
        role="search"
      >
        <input
          className={styles.searchInput}
          type="search"
          name="q"
          defaultValue={query}
          placeholder="搜尋姓名或手機"
          aria-label="搜尋姓名或手機"
          maxLength={60}
        />
        <button type="submit" className={styles.searchButton}>
          搜尋
        </button>
        {query && (
          // 原生連結
          // eslint-disable-next-line @next/next/no-html-link-for-pages
          <a href="/admin/customers" className={styles.clearLink}>
            清除
          </a>
        )}
      </form>

      {walletError && (
        <p className={styles.errorBox} role="alert">
          {walletError}
        </p>
      )}

      {customers.length === 0 ? (
        <p className={styles.emptyState}>
          {query
            ? "找不到符合的客人，請換個關鍵字試試。"
            : "目前還沒有客人資料，客人完成線上預約後會自動建立。"}
        </p>
      ) : (
        <div className={styles.customerList}>
          {customers.map((customer) => {
            const balances =
              balancesByCustomer.get(customer.id) ?? emptyWalletBalances();
            return (
              // 原生連結：確保進入詳情頁時取得最新資料
              <a
                key={customer.id}
                href={`/admin/customers/${customer.id}`}
                className={styles.customerRow}
              >
                <span className={styles.customerTop}>
                  <span className={styles.customerName}>{customer.name}</span>
                  <span className={styles.chevron} aria-hidden="true">
                    ›
                  </span>
                </span>
                <span className={styles.customerPhone}>
                  {customer.phone || "未填手機"}
                </span>
                <span className={styles.accountTags}>
                  <span className={styles.accountTag}>
                    {WALLET_ACCOUNT_LABELS.stored_value}
                    <span className={styles.accountTagValue}>
                      {formatTwd(balances.stored_value)}
                    </span>
                  </span>
                  <span className={styles.accountTag}>
                    {WALLET_ACCOUNT_LABELS.product_voucher}
                    <span className={styles.accountTagValue}>
                      {formatTwd(balances.product_voucher)}
                    </span>
                  </span>
                  <span className={styles.accountTag}>
                    課程
                    <span className={styles.accountTagValue}>
                      {formatWalletAmount(
                        "course_sessions",
                        balances.course_sessions,
                      )}
                    </span>
                  </span>
                </span>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}
