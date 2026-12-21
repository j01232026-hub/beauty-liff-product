import type { SupabaseClient } from "@supabase/supabase-js";
import { isoToTaipeiParts, todayInTaipei } from "./calendar";
import { isEmailLinkConfigError } from "./email-links";
import { renderReturnReminderEmail } from "./email-templates";
import type { ShopSettings } from "./shop-settings";
import {
  ENTITLEMENT_KIND_LABELS,
  WALLET_ACCOUNTS,
  formatWalletAmount,
  emptyWalletBalances,
  type EntitlementKind,
  type WalletAccount,
  type WalletBalances,
} from "./wallet";

export const RETURN_REASONS = [
  "entitlement",
  "birthday",
  "lapsed",
  "wallet",
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

export const RETURN_REASON_LABELS: Record<ReturnReason, string> = {
  entitlement: "權益到期",
  lapsed: "久未回店",
  wallet: "錢包餘額",
  birthday: "生日",
};

// 回客清單與信件標籤使用的短名稱（免費補／補睫半價／免費修補）
export const ENTITLEMENT_SHORT_LABELS: Record<EntitlementKind, string> = {
  free_touchup: "免費補",
  half_refill: "補睫半價",
  free_repair: "免費修補",
};

// 權益到期自動提醒信：各類型提前天數
export const ENTITLEMENT_REMINDER_DAYS: Record<EntitlementKind, number> = {
  free_touchup: 14,
  half_refill: 7,
  free_repair: 2,
};

export type ReturnEntitlementSummary = {
  id: string;
  title: string;
  kind: EntitlementKind;
  kindLabel: string;
  expiresAt: string;
  daysLeft: number;
};

export type ReturnCard = {
  customerId: string;
  name: string;
  avatarInitial: string;
  email: string;
  hasEmail: boolean;
  phone: string;
  primaryReason: ReturnReason;
  reasons: ReturnReason[];
  tagText: string;
  tagUrgent: boolean;
  summaryText: string;
  metaText: string;
  summaryLines: string[];
  entitlement: ReturnEntitlementSummary | null;
  lastVisitDate: string | null;
  daysSinceLastVisit: number | null;
  balances: WalletBalances;
  birthdayLabel: string | null;
  lineMessage: string;
  emailPreview: { subject: string; text: string } | null;
};

type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  birthday: string | null;
};

type EntitlementRow = {
  id: string;
  customer_id: string;
  title: string;
  kind: EntitlementKind;
  expires_at: string;
};

type LedgerRow = {
  customer_id: string;
  account: string;
  change_amount: number | string;
};

function formatMMDD(dateString: string): string {
  const parts = String(dateString).slice(0, 10).split("-");
  return parts.length === 3 ? `${parts[1]}/${parts[2]}` : dateString;
}

function dateStringToUtcMs(dateString: string): number {
  const [year, month, day] = dateString.slice(0, 10).split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

export function daysBetween(startDate: string, endDate: string): number {
  return Math.round(
    (dateStringToUtcMs(endDate) - dateStringToUtcMs(startDate)) / 86_400_000,
  );
}

function addDaysToDateString(dateString: string, days: number): string {
  const ms = dateStringToUtcMs(dateString) + days * 86_400_000;
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// 計算下一次生日距離今天幾天（0 表示今天），與生日月份/日期
function getNextBirthday(
  birthday: string,
  today: string,
): { daysUntil: number; label: string } | null {
  const parts = birthday.slice(0, 10).split("-");
  if (parts.length !== 3) return null;
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!month || !day) return null;
  const [todayYear] = today.split("-").map(Number);
  for (const year of [todayYear, todayYear + 1]) {
    const candidate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const normalized =
      month === 2 && day === 29
        ? `${year}-02-28`
        : candidate;
    const diff = daysBetween(today, normalized);
    if (diff >= 0) {
      return { daysUntil: diff, label: `${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")}` };
    }
  }
  return null;
}

function walletSummaryText(balances: WalletBalances): string {
  const parts: string[] = [];
  for (const account of WALLET_ACCOUNTS) {
    const value = balances[account];
    if (value <= 0) continue;
    if (account === "course_sessions") {
      parts.push(`課程還剩 ${value.toLocaleString("zh-TW")} 堂`);
    } else if (account === "stored_value") {
      parts.push(`儲值金還剩 ${formatWalletAmount(account, value)}`);
    } else {
      parts.push(`商品券還剩 ${formatWalletAmount(account, value)}`);
    }
  }
  return parts.join("・");
}

type LoadedData = {
  customers: CustomerRow[];
  entitlements: EntitlementRow[];
  lastVisits: Map<string, string>;
  futureCustomers: Set<string>;
  recentContacts: Set<string>;
  balancesByCustomer: Map<string, WalletBalances>;
};

async function loadReturnData(
  supabase: SupabaseClient,
  shopId: string,
): Promise<LoadedData> {
  const nowIso = new Date().toISOString();
  const thirtyDaysAgoIso = new Date(
    Date.now() - 30 * 24 * 60 * 60 * 1000,
  ).toISOString();
  const today = todayInTaipei();
  const maxExpiry = addDaysToDateString(today, 14);

  const [
    customersResult,
    entitlementsResult,
    completedResult,
    futureResult,
    contactsResult,
    ledgerResult,
  ] = await Promise.all([
    supabase
      .from("customers")
      .select("id, name, phone, email, birthday")
      .eq("shop_id", shopId),
    supabase
      .from("entitlements")
      .select("id, customer_id, title, kind, expires_at")
      .eq("shop_id", shopId)
      .eq("status", "active")
      .gte("expires_at", today)
      .lte("expires_at", maxExpiry)
      .order("expires_at", { ascending: true }),
    supabase
      .from("appointments")
      .select("customer_id, starts_at")
      .eq("shop_id", shopId)
      .eq("status", "completed")
      .not("customer_id", "is", null)
      .order("starts_at", { ascending: false }),
    supabase
      .from("appointments")
      .select("customer_id")
      .eq("shop_id", shopId)
      .eq("status", "confirmed")
      .gt("starts_at", nowIso)
      .not("customer_id", "is", null),
    supabase
      .from("return_contacts")
      .select("customer_id")
      .eq("shop_id", shopId)
      .gte("created_at", thirtyDaysAgoIso)
      // 只有寄提醒信與略過會讓客人 30 天內不再出現；舊的複製紀錄忽略不計
      .in("action", ["email", "skip"]),
    supabase
      .from("wallet_ledger")
      .select("customer_id, account, change_amount")
      .eq("shop_id", shopId),
  ]);

  const customers = customersResult.error
    ? []
    : ((customersResult.data ?? []) as CustomerRow[]);
  const entitlements = entitlementsResult.error
    ? []
    : ((entitlementsResult.data ?? []) as EntitlementRow[]);

  const lastVisits = new Map<string, string>();
  if (!completedResult.error) {
    for (const row of (completedResult.data ?? []) as {
      customer_id: string | null;
      starts_at: string;
    }[]) {
      if (!row.customer_id || lastVisits.has(row.customer_id)) continue;
      lastVisits.set(row.customer_id, isoToTaipeiParts(row.starts_at).date);
    }
  }

  const futureCustomers = new Set<string>();
  if (!futureResult.error) {
    for (const row of (futureResult.data ?? []) as {
      customer_id: string | null;
    }[]) {
      if (row.customer_id) futureCustomers.add(row.customer_id);
    }
  }

  const recentContacts = new Set<string>();
  if (!contactsResult.error) {
    for (const row of (contactsResult.data ?? []) as {
      customer_id: string;
    }[]) {
      recentContacts.add(row.customer_id);
    }
  }

  const balancesByCustomer = new Map<string, WalletBalances>();
  if (!ledgerResult.error) {
    for (const row of (ledgerResult.data ?? []) as LedgerRow[]) {
      const account = row.account as WalletAccount;
      if (!WALLET_ACCOUNTS.includes(account)) continue;
      const balances =
        balancesByCustomer.get(row.customer_id) ?? emptyWalletBalances();
      balances[account] += Number(row.change_amount) || 0;
      balancesByCustomer.set(row.customer_id, balances);
    }
  }

  return {
    customers,
    entitlements,
    lastVisits,
    futureCustomers,
    recentContacts,
    balancesByCustomer,
  };
}

const REASON_PRIORITY: Record<ReturnReason, number> = {
  entitlement: 0,
  birthday: 1,
  lapsed: 2,
  wallet: 3,
};

function buildCard(input: {
  customer: CustomerRow;
  today: string;
  returnVisitDays: number;
  entitlements: EntitlementRow[];
  lastVisitDate: string | null;
  balances: WalletBalances;
}): ReturnCard | null {
  const { customer, today, returnVisitDays, balances } = input;
  const reasons: ReturnReason[] = [];
  const summaryParts: string[] = [];

  let primaryEntitlement: ReturnEntitlementSummary | null = null;
  if (input.entitlements.length > 0) {
    reasons.push("entitlement");
    const summaries = input.entitlements
      .map((entitlement) => {
        const daysLeft = daysBetween(today, entitlement.expires_at);
        return {
          id: entitlement.id,
          title: entitlement.title,
          kind: entitlement.kind,
          kindLabel:
            ENTITLEMENT_SHORT_LABELS[entitlement.kind] ??
            ENTITLEMENT_KIND_LABELS[entitlement.kind] ??
            entitlement.kind,
          expiresAt: entitlement.expires_at,
          daysLeft,
        };
      })
      .filter((item) => item.daysLeft >= 0)
      .sort((a, b) => a.daysLeft - b.daysLeft);
    if (summaries.length > 0) {
      primaryEntitlement = summaries[0];
      for (const item of summaries) {
        summaryParts.push(`${item.title}剩 ${item.daysLeft} 天`);
      }
    } else {
      reasons.pop();
    }
  }

  const birthdayInfo = customer.birthday
    ? getNextBirthday(customer.birthday, today)
    : null;
  const birthdayInWindow =
    birthdayInfo && birthdayInfo.daysUntil <= 7 ? birthdayInfo : null;
  if (birthdayInWindow) reasons.push("birthday");

  const daysSinceLastVisit = input.lastVisitDate
    ? daysBetween(input.lastVisitDate, today)
    : null;
  if (
    daysSinceLastVisit !== null &&
    daysSinceLastVisit >= returnVisitDays
  ) {
    reasons.push("lapsed");
  }

  const hasWalletBalance = WALLET_ACCOUNTS.some(
    (account) => balances[account] > 0,
  );
  if (
    hasWalletBalance &&
    daysSinceLastVisit !== null &&
    daysSinceLastVisit >= 60
  ) {
    reasons.push("wallet");
  }

  if (reasons.length === 0) return null;

  const walletSummary = walletSummaryText(balances);
  if (walletSummary) summaryParts.push(walletSummary);

  if (summaryParts.length === 0 && birthdayInWindow) {
    summaryParts.push(
      birthdayInWindow.daysUntil === 0
        ? "今天是您的生日"
        : `生日剩 ${birthdayInWindow.daysUntil} 天`,
    );
  }
  if (summaryParts.length === 0 && daysSinceLastVisit !== null) {
    summaryParts.push(`${daysSinceLastVisit} 天未回店`);
  }

  const primaryReason = [...reasons].sort(
    (a, b) => REASON_PRIORITY[a] - REASON_PRIORITY[b],
  )[0];

  let tagText = "";
  let tagUrgent = false;
  if (primaryReason === "entitlement" && primaryEntitlement) {
    tagUrgent = true;
    tagText = `${primaryEntitlement.kindLabel} ${formatMMDD(primaryEntitlement.expiresAt)} 到期`;
  } else if (primaryReason === "birthday" && birthdayInWindow) {
    tagText = `生日 ${birthdayInWindow.label}`;
  } else if (primaryReason === "lapsed" && daysSinceLastVisit !== null) {
    tagText = `${daysSinceLastVisit} 天未回店`;
  } else {
    tagText = "錢包有餘額";
  }

  const hasEmail = Boolean((customer.email ?? "").trim());
  const lastVisitLabel = input.lastVisitDate
    ? formatMMDD(input.lastVisitDate)
    : null;
  const metaText = `${lastVisitLabel ? `上次到店 ${lastVisitLabel}` : "尚無到店紀錄"}・${hasEmail ? "有 Email" : "無 Email"}`;

  const summaryText = summaryParts.join("・");
  const summaryLines = [
    ...(summaryParts.length > 0 ? [summaryText] : []),
    metaText,
  ];

  return {
    customerId: customer.id,
    name: customer.name,
    avatarInitial: Array.from(customer.name.trim())[0] ?? "客",
    email: (customer.email ?? "").trim(),
    hasEmail,
    phone: customer.phone ?? "",
    primaryReason,
    reasons,
    tagText,
    tagUrgent,
    summaryText,
    metaText,
    summaryLines,
    entitlement: primaryEntitlement,
    lastVisitDate: input.lastVisitDate,
    daysSinceLastVisit,
    balances,
    birthdayLabel: birthdayInWindow?.label ?? null,
    lineMessage: "",
    emailPreview: null,
  };
}

export async function loadReturnCards(
  supabase: SupabaseClient,
  shop: ShopSettings,
): Promise<ReturnCard[]> {
  const data = await loadReturnData(supabase, shop.id);
  const today = todayInTaipei();
  const entitlementsByCustomer = new Map<string, EntitlementRow[]>();
  for (const entitlement of data.entitlements) {
    const list = entitlementsByCustomer.get(entitlement.customer_id) ?? [];
    list.push(entitlement);
    entitlementsByCustomer.set(entitlement.customer_id, list);
  }

  const cards: ReturnCard[] = [];
  for (const customer of data.customers) {
    if (data.futureCustomers.has(customer.id)) continue;
    if (data.recentContacts.has(customer.id)) continue;
    const card = buildCard({
      customer,
      today,
      returnVisitDays: shop.returnVisitDays,
      entitlements: entitlementsByCustomer.get(customer.id) ?? [],
      lastVisitDate: data.lastVisits.get(customer.id) ?? null,
      balances: data.balancesByCustomer.get(customer.id) ?? emptyWalletBalances(),
    });
    if (card) {
      card.lineMessage = buildReturnLineMessage(shop.name, card);
      if (card.hasEmail) {
        try {
          const content = renderReturnReminderEmail(shop, {
            customerName: card.name,
            summaryLines: card.summaryText ? [card.summaryText] : [],
            entitlement: card.entitlement
              ? {
                  title: card.entitlement.title,
                  expiresAt: card.entitlement.expiresAt,
                }
              : null,
          });
          card.emailPreview = { subject: content.subject, text: content.text };
        } catch (error) {
          // 正式環境缺 NEXT_PUBLIC_APP_URL 時不產生含壞連結的信件預覽
          if (!isEmailLinkConfigError(error)) throw error;
          card.emailPreview = null;
        }
      }
      cards.push(card);
    }
  }

  cards.sort((a, b) => {
    const priorityDiff =
      REASON_PRIORITY[a.primaryReason] - REASON_PRIORITY[b.primaryReason];
    if (priorityDiff !== 0) return priorityDiff;
    if (a.primaryReason === "entitlement") {
      const aDays = a.entitlement?.daysLeft ?? 999;
      const bDays = b.entitlement?.daysLeft ?? 999;
      if (aDays !== bDays) return aDays - bDays;
    }
    if (a.primaryReason === "lapsed") {
      const diff =
        (b.daysSinceLastVisit ?? 0) - (a.daysSinceLastVisit ?? 0);
      if (diff !== 0) return diff;
    }
    return a.name.localeCompare(b.name, "zh-Hant");
  });

  return cards;
}

// 回客清單的 LINE 訊息文案：只有有權益時才提到免費與到期日
export function buildReturnLineMessage(
  shopName: string,
  card: ReturnCard,
): string {
  const greeting = `${card.name} 您好，我們是${shopName}。`;
  if (card.entitlement && card.primaryReason === "entitlement") {
    const daysLeft = card.entitlement.daysLeft;
    const expiry = formatMMDD(card.entitlement.expiresAt);
    return `${greeting}\n您的「${card.entitlement.title}」將於 ${expiry} 到期（剩 ${daysLeft} 天），想邀請您提前預約回來使用。\n歡迎直接回覆這則訊息，我們幫您安排時段。`;
  }
  // 沒有權益時只寫一般回客邀請，絕不出現「免費」字樣
  return `${greeting}\n好久不見，想邀請您回來預約下一次服務，期待再次為您服務。\n歡迎直接回覆這則訊息，我們幫您安排時段。`;
}
