import { NextResponse } from "next/server";
import { verifyLineIdToken } from "@/lib/line-auth-server";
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
  } | null;
  const idToken = typeof body?.idToken === "string" ? body.idToken : "";
  const verified = await verifyLineIdToken(idToken);
  if (!verified.ok) {
    return NextResponse.json(
      { ok: false, error: verified.error },
      { status: 400 },
    );
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(
    ONBOARD_SESSION_COOKIE,
    createOnboardSessionToken(secret, {
      lineUserId: verified.lineUserId,
      displayName: verified.displayName,
      pictureUrl: verified.pictureUrl,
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
