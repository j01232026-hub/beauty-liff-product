import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  fetchLineBotInfo,
  resolveLineAccessTokenForTest,
} from "@/lib/line-connection-server";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json(
      { ok: false, error: "請先登入管理後台。" },
      { status: 401, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    token?: unknown;
  };
  const shop = await getCurrentShopSettings();
  const supabase = getSupabaseAdmin();
  if (!shop || !supabase) {
    return NextResponse.json(
      { ok: false, error: "找不到店家資料或系統尚未完成設定。" },
      { status: 500, headers: NO_STORE },
    );
  }

  const tokenResult = await resolveLineAccessTokenForTest(
    supabase,
    shop.id,
    typeof body.token === "string" ? body.token : "",
  );
  if (!tokenResult.ok) {
    return NextResponse.json(
      { ok: false, error: tokenResult.error },
      { status: 400, headers: NO_STORE },
    );
  }

  const result = await fetchLineBotInfo(tokenResult.token);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 400, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      displayName: result.info.displayName,
      basicId: result.info.basicId,
    },
    { headers: NO_STORE },
  );
}
