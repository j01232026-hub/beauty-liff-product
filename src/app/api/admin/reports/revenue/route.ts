import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { todayInTaipei } from "@/lib/calendar";
import {
  loadRevenueReport,
  resolveRevenueRange,
} from "@/lib/revenue-report";
import type { RevenuePeriod } from "@/lib/revenue-report-types";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

const PERIODS: RevenuePeriod[] = ["today", "week", "month", "custom"];

export async function GET(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json(
      { error: "請先登入管理後台。" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const url = new URL(request.url);
  const periodParam = url.searchParams.get("period") ?? "month";
  const period: RevenuePeriod = PERIODS.includes(periodParam as RevenuePeriod)
    ? (periodParam as RevenuePeriod)
    : "month";
  const today = todayInTaipei();
  const range = resolveRevenueRange(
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

  const shopSettings = await getCurrentShopSettings();
  if (!shopSettings) {
    return NextResponse.json(
      { error: "找不到目前店家資料，請稍後再試。" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  const result = await loadRevenueReport({
    shopId: shopSettings.id,
    today,
    period,
    from: range.from,
    to: range.to,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result.report, { headers: NO_STORE_HEADERS });
}
