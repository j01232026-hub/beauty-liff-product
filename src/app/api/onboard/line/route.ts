import { NextResponse } from "next/server";
import {
  verifyLineAccessTokenOwner,
  verifyLineIdToken,
} from "@/lib/line-auth-server";
import { getShopLineLoginConfigById } from "@/lib/shop-line-config";
import { encryptSecret } from "@/lib/secret-crypto";
import { maskLineUserId } from "@/lib/platform-onboarding";
import { validateOnboardLink } from "@/lib/onboard-link";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  ONBOARD_SESSION_COOKIE,
  ONBOARD_SESSION_MAX_AGE,
  createOnboardSessionToken,
  getOnboardSessionSecret,
} from "@/lib/onboard-session";

export async function POST(request: Request) {
  const secret = getOnboardSessionSecret();
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "系統尚未設定登入金鑰，請聯絡平台管理員。" },
      { status: 500 },
    );
  }
  const body = (await request.json().catch(() => null)) as {
    idToken?: unknown;
    accessToken?: unknown;
    shopId?: unknown;
    token?: unknown;
  } | null;
  const idToken = typeof body?.idToken === "string" ? body.idToken : "";
  const accessToken =
    typeof body?.accessToken === "string" ? body.accessToken.trim() : "";
  const shopId = typeof body?.shopId === "string" ? body.shopId.trim() : "";
  const linkToken = typeof body?.token === "string" ? body.token.trim() : "";
  if (!shopId) {
    console.warn(
      "[onboard/line] verify rejected",
      JSON.stringify({ reason: "missing_shop_id", error: "缺少店家資訊。" }),
    );
    return NextResponse.json(
      { ok: false, error: "缺少店家資訊，請由開通連結重新開啟。", reason: "missing_shop_id" },
      { status: 400 },
    );
  }
  // 以開通連結的 shopId 直接查店家（新店開通時 is_active 仍為 false，
  // 不能用只解析 active 店家的 getCurrentShopSettings，否則新店永遠無法完成開通）。
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json(
      { ok: false, error: "系統尚未設定資料庫，請聯絡平台管理員。", reason: "system_error" },
      { status: 500 },
    );
  }
  // 專屬開通連結必須有效且屬於這個店家，避免已登入別間店或舊連結串店登入
  const link = await validateOnboardLink(supabase, linkToken, {
    shopParam: shopId,
  });
  if (!link.ok || link.shopId !== shopId) {
    const result = link.ok ? "shop_mismatch" : link.code;
    console.warn(
      "[onboard/link]",
      JSON.stringify({
        event: "line_login",
        shopId,
        linkKind: link.ok ? link.kind : link.kind ?? null,
        result,
      }),
    );
    return NextResponse.json(
      {
        ok: false,
        error: link.ok
          ? "此開通連結與店家資訊不符，請聯絡平台重新發送開通連結。"
          : link.message,
        reason: result,
      },
      { status: 400 },
    );
  }

  const { data: targetShop, error: shopError } = await supabase
    .from("shops")
    .select("id, name")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !targetShop) {
    console.warn(
      "[onboard/line] verify rejected",
      JSON.stringify({
        reason: "shop_not_found",
        targetShopId: shopId,
        code: shopError?.code ?? null,
      }),
    );
    return NextResponse.json(
      { ok: false, error: "找不到開通店家，請由開通連結重新開啟。", reason: "shop_not_found" },
      { status: 404 },
    );
  }
  const lineConfig = await getShopLineLoginConfigById(shopId);
  const verified = await verifyLineIdToken(idToken, { shopId });
  if (!verified.ok) {
    console.warn(
      "[onboard/line] verify rejected",
      JSON.stringify({ shopId, reason: verified.reason, error: verified.error }),
    );
    return NextResponse.json(
      { ok: false, error: verified.error, reason: verified.reason },
      { status: 400 },
    );
  }

  let lineAccessTokenEnc: string | undefined;
  if (
    accessToken &&
    (await verifyLineAccessTokenOwner(accessToken, verified.lineUserId, { shopId }))
  ) {
    try {
      lineAccessTokenEnc = encryptSecret(accessToken);
    } catch {
      console.warn("[line-auth] access token encrypt failed");
    }
  }
  console.info(
    "[line-auth] onboard session created",
    JSON.stringify({
      shopId,
      shopName: targetShop.name,
      liffChannelId: lineConfig.channelId,
      lineUserId: maskLineUserId(verified.lineUserId),
      linkRowId: link.rowId,
      linkKind: link.kind,
      hasAccessToken: Boolean(lineAccessTokenEnc),
      result: "ok",
    }),
  );

  const response = NextResponse.json({ ok: true });
  response.cookies.set(
    ONBOARD_SESSION_COOKIE,
    createOnboardSessionToken(secret, {
      shopId,
      lineUserId: verified.lineUserId,
      displayName: verified.displayName,
      pictureUrl: verified.pictureUrl,
      lineAccessTokenEnc,
    }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: ONBOARD_SESSION_MAX_AGE,
    },
  );
  return response;
}
