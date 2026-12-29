import { NextResponse } from "next/server";
import { isPlatformAuthenticated } from "@/lib/platform-auth";
import {
  fetchLineBotInfo,
  resolveLineAccessTokenForTest,
} from "@/lib/line-connection-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  if (!(await isPlatformAuthenticated())) {
    return NextResponse.json(
      { ok: false, error: "請先登入平台最高管理員。" },
      { status: 401, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    shopId?: unknown;
    token?: unknown;
  };
  const shopId = typeof body.shopId === "string" ? body.shopId.trim() : "";
  const supabase = getSupabaseAdmin();
  if (!shopId || !supabase) {
    return NextResponse.json(
      { ok: false, error: "找不到店家資料或系統尚未完成設定。" },
      { status: 400, headers: NO_STORE },
    );
  }

  const { data: shop, error: shopError } = await supabase
    .from("shops")
    .select("id")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shop) {
    return NextResponse.json(
      { ok: false, error: "找不到店家資料。" },
      { status: 404, headers: NO_STORE },
    );
  }

  const tokenResult = await resolveLineAccessTokenForTest(
    supabase,
    shopId,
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
