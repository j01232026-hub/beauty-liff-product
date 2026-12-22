import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { isoToTaipeiParts } from "@/lib/calendar";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  WALLET_MIGRATION_HINT,
  emptyWalletBalances,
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
      <div className={`${styles.content} ${styles.listPage}`}>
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
      <div className={`${styles.content} ${styles.listPage}`}>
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
  const lastVisits = new Map<string, string>();
  let walletError: string | null = null;

  if (customers.length > 0) {
    const ids = customers.map((customer) => customer.id);
    const [ledgerResult, visitsResult] = await Promise.all([
      supabase
        .from("wallet_ledger")
        .select("customer_id, account, change_amount")
        .eq("shop_id", shop.id)
        .in("customer_id", ids),
      supabase
        .from("appointments")
        .select("customer_id, starts_at")
        .eq("shop_id", shop.id)
        .eq("status", "completed")
        .not("customer_id", "is", null)
        .in("customer_id", ids)
        .order("starts_at", { ascending: false }),
    ]);
    const ledgerData = ledgerResult.data;
    const ledgerError = ledgerResult.error;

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

    if (!visitsResult.error) {
      for (const row of (visitsResult.data ?? []) as {
        customer_id: string | null;
        starts_at: string;
      }[]) {
        if (!row.customer_id || lastVisits.has(row.customer_id)) continue;
        lastVisits.set(row.customer_id, isoToTaipeiParts(row.starts_at).date);
      }
    }
  }

  return (
    <div className={`${styles.content} ${styles.listPage}`}>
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
        <button type="submit" className={styles.searchIconButton} aria-label="搜尋">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
        </button>
        <input
          className={styles.searchInput}
          type="search"
          name="q"
          defaultValue={query}
          placeholder="搜尋姓名或手機"
          aria-label="搜尋姓名或手機"
          maxLength={60}
        />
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

      <p className={styles.countRow}>
        {query
          ? `搜尋「${query}」共 ${matched.length} 位`
          : `共 ${allCustomers.length} 位客人`}
      </p>

      {customers.length === 0 ? (
        <div className={styles.listEmpty}>
          <p className={styles.listEmptyTitle}>找不到這位客人</p>
          <p className={styles.listEmptyText}>換個姓名或手機再找找</p>
          <p className={styles.listEmptyText}>新客人預約後會自動建立檔案</p>
        </div>
      ) : (
        <div className={styles.customerList}>
          {customers.map((customer, index) => {
            const balances =
              balancesByCustomer.get(customer.id) ?? emptyWalletBalances();
            const lastVisit = lastVisits.get(customer.id);
            const lastVisitLabel = lastVisit
              ? `上次來店 ${lastVisit.slice(5, 7)}/${lastVisit.slice(8, 10)}`
              : "尚未消費";
            const toneClass = [
              styles.tonePeach,
              styles.toneSage,
              styles.toneRose,
              styles.toneSky,
              styles.toneCream,
            ][index % 5];
            const initial = Array.from(customer.name.trim())[0] ?? "客";
            return (
              // 原生連結：確保進入詳情頁時取得最新資料
              <a
                key={customer.id}
                href={`/admin/customers/${customer.id}`}
                className={styles.customerRow}
              >
                <span
                  className={`${styles.avatar} ${toneClass}`}
                  aria-hidden="true"
                >
                  {initial}
                </span>
                <span className={styles.customerMain}>
                  <span className={styles.customerName}>{customer.name}</span>
                  <span className={styles.customerMeta}>
                    {customer.phone || "未填手機"} · {lastVisitLabel}
                  </span>
                  <span className={styles.customerWallet}>
                    券 {balances.product_voucher.toLocaleString("zh-TW")} · 課程{" "}
                    {balances.course_sessions.toLocaleString("zh-TW")} 堂
                  </span>
                </span>
                <span className={styles.customerRight}>
                  <span className={styles.storedBlock}>
                    <span className={styles.storedLabel}>儲值</span>
                    <span className={styles.storedValue}>
                      {balances.stored_value.toLocaleString("zh-TW")}
                    </span>
                  </span>
                  <span className={styles.chevron} aria-hidden="true">
                    ›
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
