import { NextResponse } from "next/server";
import { getCurrentCustomer } from "@/lib/customer-session";
import { getCurrentShopLineLoginConfig } from "@/lib/shop-line-config";
import { getShopSettingsCached } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  getWalletBalances,
  type EntitlementKind,
  type EntitlementStatus,
  type WalletAccount,
  type WalletLedgerKind,
} from "@/lib/wallet";

export async function GET() {
  const [shop, customer, lineLogin] = await Promise.all([
    getShopSettingsCached(),
    getCurrentCustomer(),
    getCurrentShopLineLoginConfig(),
  ]);
  const base = {
    shopName: shop?.name ?? "",
    lineLoginEnabled: lineLogin.enabled,
  };
  const headers = { "Cache-Control": "private, no-store" };

  if (!customer) {
    return NextResponse.json({ ...base, loggedIn: false }, { headers });
  }

  const supabase = getSupabaseAdmin();
  const shopId = shop?.id ?? customer.shopId;
  let walletResult: Awaited<ReturnType<typeof getWalletBalances>> | null = null;
  let ledger: {
    id: string;
    account: WalletAccount;
    change_amount: number;
    balance_after: number;
    kind: WalletLedgerKind;
    note: string | null;
    created_at: string;
  }[] = [];
  let ledgerError: string | null = null;
  let entitlements: {
    id: string;
    title: string;
    kind: EntitlementKind;
    expires_at: string;
    status: EntitlementStatus;
  }[] = [];

  if (supabase) {
    const [wallet, ledgerResult, entitlementsResult] = await Promise.all([
      getWalletBalances(supabase, shopId, customer.id),
      supabase
        .from("wallet_ledger")
        .select("id, account, change_amount, balance_after, kind, note, created_at")
        .eq("shop_id", shopId)
        .eq("customer_id", customer.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(30),
      supabase
        .from("entitlements")
        .select("id, title, kind, expires_at, status")
        .eq("shop_id", shopId)
        .eq("customer_id", customer.id)
        .order("created_at", { ascending: false })
        .limit(30),
    ]);
    walletResult = wallet;
    if (ledgerResult.error) {
      ledgerError = "目前無法讀取錢包紀錄。";
    } else {
      ledger = (ledgerResult.data ?? []) as typeof ledger;
    }
    if (!entitlementsResult.error) {
      entitlements = (entitlementsResult.data ?? []) as typeof entitlements;
    }
  }

  return NextResponse.json(
    {
      ...base,
      loggedIn: true,
      customer: {
        name: customer.name || customer.lineDisplayName || "會員",
        phone: customer.phone,
        lineDisplayName: customer.lineDisplayName,
        linePictureUrl: customer.linePictureUrl,
      },
      walletResult,
      ledger,
      ledgerError,
      entitlements,
    },
    { headers },
  );
}
