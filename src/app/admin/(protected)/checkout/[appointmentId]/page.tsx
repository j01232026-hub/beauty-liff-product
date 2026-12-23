import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { isoToTaipeiParts } from "@/lib/calendar";
import { isPeakDate } from "@/lib/deposit";
import { getDepositCreditBalance } from "@/lib/deposit-overpayment";
import { isTestOnlyEcpayDeposit } from "@/lib/ecpay-server";
import { loadCheckoutProducts } from "@/lib/products";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { pickOwnerStaffId } from "@/lib/commission";
import {
  emptyWalletBalances,
  getWalletBalances,
  type WalletBalances,
} from "@/lib/wallet";
import CheckoutForm, { type CheckoutInitialItem } from "../checkout-form";
import styles from "../checkout.module.css";

export const instant = false;
export const prefetch = "force-disabled";

type AppointmentCheckoutPageProps = {
  params: Promise<{ appointmentId: string }>;
};

function NoticePage({
  message,
  primaryHref,
  primaryLabel,
  secondaryHref,
  secondaryLabel,
}: {
  message: string;
  primaryHref: string;
  primaryLabel: string;
  secondaryHref?: string;
  secondaryLabel?: string;
}) {
  return (
    <div className={styles.noticePage}>
      <section className={styles.noticeCard} role="alert">
        {message}
      </section>
      <div className={styles.noticeActions}>
        {/* 原生連結 */}
        <a href={primaryHref} className={styles.noticeLinkPrimary}>
          {primaryLabel}
        </a>
        {secondaryHref && secondaryLabel && (
          // 原生連結
          <a href={secondaryHref} className={styles.noticeLink}>
            {secondaryLabel}
          </a>
        )}
      </div>
    </div>
  );
}

export default async function AppointmentCheckoutPage({
  params,
}: AppointmentCheckoutPageProps) {
  await connection();
  await requireAdmin();

  const { appointmentId } = await params;
  const supabase = getSupabaseAdmin();
  const shop = await getCurrentShopSettings();

  if (!supabase || !shop) {
    return (
      <NoticePage
        message="目前無法載入結帳資料，請確認 Supabase 環境變數與店家資料。"
        primaryHref="/admin/calendar"
        primaryLabel="返回行事曆"
      />
    );
  }

  const [appointmentResult, staffResult] = await Promise.all([
    supabase
      .from("appointments")
      .select(
        "id, staff_id, customer_id, customer_name, service_id, service_name, price_snapshot, starts_at, ends_at, status, deposit_amount, deposit_status",
      )
      .eq("id", appointmentId)
      .eq("shop_id", shop.id)
      .maybeSingle(),
    supabase
      .from("staff_members")
      .select("id, display_name, permissions, is_active")
      .eq("shop_id", shop.id)
      .eq("is_active", true)
      .order("created_at", { ascending: true }),
  ]);

  if (appointmentResult.error || staffResult.error) {
    return (
      <NoticePage
        message="讀取預約資料時發生錯誤，請稍後再試。"
        primaryHref="/admin/calendar"
        primaryLabel="返回行事曆"
      />
    );
  }

  const appointment = appointmentResult.data as {
    id: string;
    staff_id: string;
    customer_id: string | null;
    customer_name: string;
    service_id: string | null;
    service_name: string;
    price_snapshot: number | null;
    starts_at: string;
    ends_at: string;
    status: string;
    deposit_amount?: number | null;
    deposit_status?: string | null;
  } | null;

  if (!appointment) {
    return (
      <NoticePage
        message="找不到這筆預約資料。"
        primaryHref="/admin/calendar"
        primaryLabel="返回行事曆"
      />
    );
  }

  if (appointment.status === "completed") {
    return (
      <NoticePage
        message="這筆預約已完成結帳，如需修改請至每日對帳查看。"
        primaryHref="/admin/reports/daily"
        primaryLabel="前往每日對帳"
        secondaryHref="/admin/calendar"
        secondaryLabel="返回行事曆"
      />
    );
  }

  if (appointment.status !== "confirmed") {
    return (
      <NoticePage
        message="只有已確認的預約可以結帳。"
        primaryHref="/admin/calendar"
        primaryLabel="返回行事曆"
      />
    );
  }

  const staffRows = (staffResult.data ?? []) as {
    id: string;
    display_name: string | null;
    permissions: unknown;
    is_active: boolean | null;
  }[];
  const staffOptions = staffRows.map((row) => ({
    id: row.id,
    name: row.display_name || "未命名人員",
  }));
  const ownerStaffId = pickOwnerStaffId(
    staffRows.map((row) => ({
      id: row.id,
      is_active: row.is_active,
      permissions: row.permissions,
    })),
  );
  const initialStaffId =
    (appointment.staff_id &&
    staffOptions.some((member) => member.id === appointment.staff_id)
      ? appointment.staff_id
      : null) ??
    ownerStaffId ??
    staffOptions[0]?.id ??
    "";
  const staffName =
    staffOptions.find((member) => member.id === initialStaffId)?.name ??
    "未知人員";

  const start = isoToTaipeiParts(appointment.starts_at);
  const end = isoToTaipeiParts(appointment.ends_at);
  const peakApplies = isPeakDate(shop, start.date);

  const initialItems: CheckoutInitialItem[] = [
    {
      kind: "service",
      name: appointment.service_name,
      unitPrice:
        appointment.price_snapshot !== null
          ? String(appointment.price_snapshot)
          : "",
      quantity: 1,
      serviceId: appointment.service_id,
      productId: null,
    },
  ];

  const customerId = appointment.customer_id;
  let wallet: { balances: WalletBalances; error: string | null } | null = null;
  let aftercareDays: number | null = null;

  if (customerId || appointment.service_id) {
    const [balancesResult, serviceResult] = await Promise.all([
      customerId
        ? getWalletBalances(supabase, shop.id, customerId)
        : Promise.resolve(null),
      appointment.service_id
        ? supabase
            .from("services")
            .select("aftercare_days")
            .eq("id", appointment.service_id)
            .eq("shop_id", shop.id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (customerId) {
      if (balancesResult && balancesResult.ok) {
        wallet = { balances: balancesResult.balances, error: null };
      } else {
        wallet = {
          balances: emptyWalletBalances(),
          error:
            balancesResult?.error ?? "讀取錢包餘額失敗，請稍後再試。",
        };
      }
    }

    const serviceRow = serviceResult.data as {
      aftercare_days: number | null;
    } | null;
    aftercareDays = serviceRow?.aftercare_days ?? null;
  }

  let creditBalance = 0;
  if (customerId) {
    const creditResult = await getDepositCreditBalance(
      supabase,
      shop.id,
      customerId,
    );
    if (creditResult.ok) creditBalance = creditResult.balance;
  }

  const products = await loadCheckoutProducts(
    supabase,
    shop.id,
    shop.productMode,
  );

  const testOnlyDeposit =
    appointment.deposit_status === "confirmed" &&
    (await isTestOnlyEcpayDeposit(supabase, shop.id, appointment.id));

  return (
    <CheckoutForm
      mode="appointment"
      appointment={{
        id: appointment.id,
        customerName: appointment.customer_name,
        serviceName: appointment.service_name,
        staffName,
        timeLabel: `${start.date} ${start.time}–${end.time}`,
      }}
      staffOptions={staffOptions}
      initialStaffId={initialStaffId}
      initialItems={initialItems}
      products={products}
      productMode={shop.productMode}
      wallet={wallet}
      aftercareDays={aftercareDays}
      peakRules={{
        isPeak: peakApplies,
        allowStoredValue: shop.peakAllowStoredValue,
        allowCourseVoucher: shop.peakAllowCourseVoucher,
      }}
      depositDeduction={
        appointment.deposit_status === "confirmed" && !testOnlyDeposit
          ? Math.max(0, Number(appointment.deposit_amount ?? 0))
          : 0
      }
      testOnlyDeposit={testOnlyDeposit}
      creditBalance={creditBalance}
      hasCustomer={Boolean(customerId)}
    />
  );
}
