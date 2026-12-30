import { createHmac, timingSafeEqual } from "node:crypto";

export const ONBOARD_SESSION_COOKIE = "nuna_onboard_session";
export const ONBOARD_SESSION_MAX_AGE = 60 * 30;

export type OnboardSessionUser = {
  shopId: string;
  lineUserId: string;
  displayName: string;
  pictureUrl: string;
  // LINE Login user access token（AES-256-GCM 加密），用來呼叫 friendship/v1/status
  lineAccessTokenEnc?: string;
};

export function getOnboardSessionSecret(): string {
  return (
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.CUSTOMER_SESSION_SECRET?.trim() ||
    ""
  );
}

export function createOnboardSessionToken(
  secret: string,
  user: OnboardSessionUser,
): string {
  const payload = Buffer.from(
    JSON.stringify({
      typ: "onboard",
      shopId: user.shopId,
      lineUserId: user.lineUserId,
      displayName: user.displayName,
      pictureUrl: user.pictureUrl,
      lineAccessTokenEnc: user.lineAccessTokenEnc,
      exp: Date.now() + ONBOARD_SESSION_MAX_AGE * 1000,
    }),
  ).toString("base64url");
  const signature = createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyOnboardSessionToken(
  token: string | undefined,
  secret: string,
): OnboardSessionUser | null {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const provided = Buffer.from(signature, "base64url");
  if (
    provided.length !== expected.length ||
    !timingSafeEqual(provided, expected)
  ) {
    return null;
  }
  try {
    const data = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as {
      typ?: unknown;
      shopId?: unknown;
      lineUserId?: unknown;
      displayName?: unknown;
      pictureUrl?: unknown;
      lineAccessTokenEnc?: unknown;
      exp?: unknown;
    };
    if (
      data.typ !== "onboard" ||
      typeof data.shopId !== "string" ||
      !data.shopId.trim() ||
      typeof data.lineUserId !== "string" ||
      !data.lineUserId ||
      typeof data.exp !== "number" ||
      data.exp <= Date.now()
    ) {
      return null;
    }
    return {
      shopId: data.shopId.trim(),
      lineUserId: data.lineUserId,
      displayName:
        typeof data.displayName === "string" ? data.displayName : "LINE 使用者",
      pictureUrl: typeof data.pictureUrl === "string" ? data.pictureUrl : "",
      ...(typeof data.lineAccessTokenEnc === "string" && data.lineAccessTokenEnc
        ? { lineAccessTokenEnc: data.lineAccessTokenEnc }
        : {}),
    };
  } catch {
    return null;
  }
}
