import { NextResponse } from "next/server";
import { lookupMyBookingsForSessionAction, type MyBookingItem } from "@/app/my-bookings/actions";
import { buildCustomerHeaderShop } from "@/lib/customer-header";
import { getCurrentCustomer } from "@/lib/customer-session";
import { buildPublicTree, loadCatalogRows } from "@/lib/customer-catalog";
import { buildWallPortfolio, type WallPortfolio } from "@/lib/home-wall-data";
import { getCurrentShopLineLoginConfig } from "@/lib/shop-line-config";
import { loadPublishedPortfolioForWall } from "@/lib/portfolio";
import { getShopSettingsCached } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  getWalletBalances,
  type EntitlementKind,
  type EntitlementStatus,
  type WalletAccount,
  type WalletLedgerKind,
} from "@/lib/wallet";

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

async function loadFavoritePortfolio(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  shopId: string,
  customerId: string,
): Promise<WallPortfolio[]> {
  const { data: favoriteRows, error } = await supabase
    .from("customer_favorites")
    .select("item_id, created_at")
    .eq("shop_id", shopId)
    .eq("customer_id", customerId)
    .eq("item_type", "portfolio")
    .order("created_at", { ascending: false });
  if (error || !favoriteRows || favoriteRows.length === 0) return [];

  const favoriteIds = (favoriteRows as { item_id: string }[]).map((row) => row.item_id);
  const [rows, portfolioItems] = await Promise.all([
    loadCatalogRows(supabase, shopId, { mode: "display" }),
    loadPublishedPortfolioForWall(supabase, shopId, { ids: favoriteIds }),
  ]);
  if (!rows.ok) return [];
  const tree = buildPublicTree(rows.categories);
  const wallItems = buildWallPortfolio(tree, rows.services, portfolioItems);
  const byId = new Map(wallItems.map((item) => [item.id, item]));
  return favoriteIds
    .map((id) => byId.get(id))
    .filter((item): item is WallPortfolio => Boolean(item));
}

export async function GET() {
  const [shopSettings, customer, lineLogin] = await Promise.all([
    getShopSettingsCached(),
    getCurrentCustomer(),
    getCurrentShopLineLoginConfig(),
  ]);
  const shop = shopSettings ? buildCustomerHeaderShop(shopSettings) : null;
  const headers = { "Cache-Control": "private, no-store" };
  const base = {
    loggedIn: false as const,
    lineLoginEnabled: lineLogin.enabled,
    shop,
  };

  if (!customer) {
    return NextResponse.json(base, { headers });
  }

  const supabase = getSupabaseAdmin();
  const shopId = shopSettings?.id ?? customer.shopId;
  const emptyBookings: MyBookingItem[] = [];
  let bookings: MyBookingItem[] = [];
  let walletResult: Awaited<ReturnType<typeof getWalletBalances>> | null = null;
  let ledger: LedgerRow[] = [];
  let ledgerError: string | null = null;
  let entitlements: EntitlementRow[] = [];
  let favorites: WallPortfolio[] = [];

  if (supabase) {
    const [wallet, ledgerResult, entitlementsResult, favoritesResult, bookingsResult] =
      await Promise.all([
        getWalletBalances(supabase, shopId, customer.id),
        supabase
          .from("wallet_ledger")
          .select("id, account, change_amount, balance_after, kind, note, created_at")
          .eq("shop_id", shopId)
          .eq("customer_id", customer.id)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(50),
        supabase
          .from("entitlements")
          .select("id, title, kind, expires_at, status")
          .eq("shop_id", shopId)
          .eq("customer_id", customer.id)
          .order("created_at", { ascending: false })
          .limit(50),
        loadFavoritePortfolio(supabase, shopId, customer.id).catch(() => []),
        lookupMyBookingsForSessionAction().catch(
          () => ({ ok: false as const, error: "目前無法載入預約。" }),
        ),
      ]);
    walletResult = wallet;
    if (ledgerResult.error) {
      ledgerError = "目前無法讀取錢包紀錄。";
    } else {
      ledger = (ledgerResult.data ?? []) as LedgerRow[];
    }
    if (!entitlementsResult.error) {
      entitlements = (entitlementsResult.data ?? []) as EntitlementRow[];
    }
    favorites = favoritesResult;
    bookings = bookingsResult.ok ? bookingsResult.bookings : emptyBookings;
  }

  return NextResponse.json(
    {
      loggedIn: true as const,
      lineLoginEnabled: lineLogin.enabled,
      shop,
      customer: {
        name: customer.name || customer.lineDisplayName || "會員",
        lineDisplayName: customer.lineDisplayName,
        linePictureUrl: customer.linePictureUrl,
        phone: customer.phone,
        email: customer.email,
        lineBound: Boolean(customer.lineUserId),
        notifyPrefs: customer.notifyPrefs,
      },
      counts: {
        bookings: bookings.length,
        favorites: favorites.length,
        benefits: entitlements.filter((item) => item.status === "active").length,
      },
      walletResult,
      favorites,
      bookings,
      entitlements,
      ledger,
      ledgerError,
    },
    { headers },
  );
}
