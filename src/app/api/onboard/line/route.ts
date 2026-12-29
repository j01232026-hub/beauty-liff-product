import { NextResponse } from "next/server";
import {
  verifyLineAccessTokenOwner,
  verifyLineIdToken,
} from "@/lib/line-auth-server";
import { encryptSecret } from "@/lib/secret-crypto";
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
  } | null;
  const idToken = typeof body?.idToken === "string" ? body.idToken : "";
  const accessToken =
    typeof body?.accessToken === "string" ? body.accessToken.trim() : "";
  const shopId = typeof body?.shopId === "string" ? body.shopId.trim() : "";
  const verified = await verifyLineIdToken(
    idToken,
    shopId ? { shopId } : undefined,
  );
  if (!verified.ok) {
    console.warn(
      "[onboard/line] verify rejected",
      JSON.stringify({ reason: verified.reason, error: verified.error }),
    );
    return NextResponse.json(
      { ok: false, error: verified.error, reason: verified.reason },
      { status: 400 },
    );
  }

  let lineAccessTokenEnc: string | undefined;
  if (
    accessToken &&
    (await verifyLineAccessTokenOwner(
      accessToken,
      verified.lineUserId,
      shopId ? { shopId } : undefined,
    ))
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
      lineUserId: verified.lineUserId,
      hasAccessToken: Boolean(lineAccessTokenEnc),
    }),
  );

  const response = NextResponse.json({ ok: true });
  response.cookies.set(
    ONBOARD_SESSION_COOKIE,
    createOnboardSessionToken(secret, {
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
