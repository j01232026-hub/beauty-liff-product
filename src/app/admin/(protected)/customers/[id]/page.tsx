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
  tags: string[] | null;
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

type AppointmentRow = {
  id: string;
  service_name: string;
  starts_at: string;
  status: string;
  price_snapshot: number | null;
  staff_id: string | null;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const APPOINTMENT_STATUS_LABELS: Record<string, string> = {
  confirmed: "已確認",
  completed: "已完成",
  cancelled: "已取消",
  no_show: "未到",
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
    typeof query.notice === "string" && query.notice
      ? query.notice.slice(0, 200)
      : null;

  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();

  if (!supabase || !shop) {
    return (
      <div className={`${styles.content} ${styles.detailPage}`}>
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

  if (!UUID_PATTERN.test(id)) {
    return (
      <div className={`${styles.content} ${styles.detailPage}`}>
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

  const [
    customerResult,
    ledgerResult,
    entitlementsResult,
    courseServices,
    appointmentsResult,
    staffResult,
  ] = await Promise.all([
    supabase
      .from("customers")
      .select("id, name, phone, email, note, birthday, tags, created_at")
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
    supabase
      .from("appointments")
      .select("id, service_name, starts_at, status, price_snapshot, staff_id")
      .eq("shop_id", shop.id)
      .eq("customer_id", id)
      .order("starts_at", { ascending: false })
      .limit(100),
    supabase
      .from("staff_members")
      .select("id, display_name")
      .eq("shop_id", shop.id),
  ]);

  if (customerResult.error) {
    return (
      <div className={`${styles.content} ${styles.detailPage}`}>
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
      <div className={`${styles.content} ${styles.detailPage}`}>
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

  const appointments = appointmentsResult.error
    ? []
    : ((appointmentsResult.data ?? []) as AppointmentRow[]);
  const appointmentsError = appointmentsResult.error
    ? "讀取預約紀錄失敗，請稍後再試。"
    : null;
  const staffNameById = new Map(
    ((staffResult.data ?? []) as { id: string; display_name: string }[]).map(
      (member) => [member.id, member.display_name],
    ),
  );

  const created = isoToTaipeiParts(customer.created_at);
  const createdLabel = created.date.replaceAll("-", "/");
  const customerTags = Array.isArray(customer.tags)
    ? customer.tags.filter(
        (tag): tag is string => typeof tag === "string" && tag.trim().length > 0,
      )
    : [];
  const avatarInitial = Array.from(customer.name.trim())[0] ?? "客";

  return (
    <div className={`${styles.content} ${styles.detailPage}`}>
      <section className={styles.customerHero} aria-label="客人資料">
        <span
          className={`${styles.customerAvatar} ${styles.toneRose}`}
          aria-hidden="true"
        >
          {avatarInitial}
        </span>
        <div className={styles.customerHeroMain}>
          <h1 className={styles.customerTitle}>{customer.name}</h1>
          <p className={styles.customerPhone}>{customer.phone || "未填手機"}</p>
          <div className={styles.customerTags}>
            {customerTags.length > 0 ? (
              customerTags.map((tag) => (
                <span key={tag} className={styles.tagPill}>
                  {tag}
                </span>
              ))
            ) : (
              <span className={styles.tagEmpty}>尚未標記標籤</span>
            )}
          </div>
          <p className={styles.customerCreated}>建立於 {createdLabel}</p>
        </div>
        <div className={styles.heroAction}>
          <WalletSaleLauncher
            customerId={customer.id}
            customerName={customer.name}
            topupPlans={shop.topupPlans}
            courseServices={courseServices}
          />
        </div>
      </section>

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
                    <div className={styles.entitlementTop}>
                      <span className={styles.kindPill}>
                        {ENTITLEMENT_KIND_LABELS[entitlement.kind] ??
                          entitlement.kind}
                      </span>
                      <p className={styles.entitlementTitle}>
                        {entitlement.title}
                      </p>
                    </div>
                    <p className={styles.entitlementMeta}>
                      <span className={styles.expiryPill}>
                        到期日 {expiresLabel}
                      </span>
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

      <section className={styles.card} aria-label="消費與預約紀錄">
        <h2 className={styles.sectionTitle}>消費與預約紀錄</h2>

        <div>
          <h3 className={styles.subSectionTitle}>預約紀錄</h3>
          {appointmentsError && (
            <p className={styles.errorBox} role="alert">
              {appointmentsError}
            </p>
          )}
          {!appointmentsError && appointments.length === 0 ? (
            <p className={styles.emptyHint}>目前沒有預約紀錄。</p>
          ) : appointments.length > 0 ? (
            <div className={styles.appointmentList}>
              {appointments.map((appointment) => {
                const statusLabel =
                  APPOINTMENT_STATUS_LABELS[appointment.status] ??
                  appointment.status;
                const statusClass =
                  appointment.status === "completed"
                    ? styles.statusCompleted
                    : appointment.status === "confirmed"
                      ? styles.statusConfirmed
                      : appointment.status === "no_show"
                        ? styles.statusNoShow
                        : styles.statusCancelled;
                const staffName = appointment.staff_id
                  ? staffNameById.get(appointment.staff_id)
                  : null;
                const priceLabel =
                  appointment.price_snapshot !== null &&
                  appointment.price_snapshot !== undefined
                    ? `NT$ ${Number(appointment.price_snapshot).toLocaleString("zh-TW")}`
                    : "—";
                return (
                  <div
                    key={appointment.id}
                    className={styles.appointmentRow}
                  >
                    <div className={styles.appointmentMain}>
                      <p className={styles.appointmentTitle}>
                        {appointment.service_name}
                      </p>
                      <p className={styles.appointmentMeta}>
                        {formatLedgerTime(appointment.starts_at)}
                        {staffName ? `・${staffName}` : ""}
                      </p>
                    </div>
                    <div className={styles.appointmentRight}>
                      <span className={`${styles.statusPill} ${statusClass}`}>
                        {statusLabel}
                      </span>
                      <p className={styles.appointmentPrice}>{priceLabel}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className={styles.recordDivider} aria-hidden="true" />

        <div>
          <h3 className={styles.subSectionTitle}>流水紀錄</h3>
          {ledgerEntries.length === 0 ? (
            <p className={styles.emptyHint}>
              尚無流水紀錄。可使用下方「手動調整」新增期初餘額或調整。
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
        </div>
      </section>

      <AdjustWalletForm customerId={customer.id} />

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
    </div>
  );
}
