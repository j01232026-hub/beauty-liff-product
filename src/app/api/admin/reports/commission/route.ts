import { NextResponse } from "next/server";
import { getAdminAccess } from "@/lib/admin-auth";
import { todayInTaipei } from "@/lib/calendar";
import {
  resolveCommissionRange,
  type CommissionPeriod,
} from "@/lib/commission";
import { loadCommissionReport } from "@/lib/commission-report";
import { getAdminShopSettings } from "@/lib/shop-settings-server";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };
const PERIODS: CommissionPeriod[] = ["month", "last_month", "custom"];

export async function GET(request: Request) {
  const access = await getAdminAccess();
  if (!access) {
    return NextResponse.json(
      { error: "請先登入管理後台。" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const url = new URL(request.url);
  const periodParam = url.searchParams.get("period") ?? "month";
  const period: CommissionPeriod = PERIODS.includes(
    periodParam as CommissionPeriod,
  )
    ? (periodParam as CommissionPeriod)
    : "month";
  const today = todayInTaipei();
  const range = resolveCommissionRange(
    period,
    today,
    url.searchParams.get("from"),
    url.searchParams.get("to"),
  );
  if (!range.ok) {
    return NextResponse.json(
      { error: range.error },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const shopSettings = await getAdminShopSettings();
  if (!shopSettings) {
    return NextResponse.json(
      { error: "找不到目前管理店家，請重新登入或由平台重新進入後台。" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }
  console.info(
    "[admin-api/commission]",
    JSON.stringify({
      shopId: shopSettings.id,
      shopName: shopSettings.name,
      accessMode: access.mode,
      editable: access.editable,
      staffId: url.searchParams.get("staffId"),
      period,
    }),
  );

  const result = await loadCommissionReport({
    shopId: shopSettings.id,
    period,
    from: range.from,
    to: range.to,
    staffId: url.searchParams.get("staffId"),
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result.report, { headers: NO_STORE_HEADERS });
}
