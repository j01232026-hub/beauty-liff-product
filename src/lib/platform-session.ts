import { createHmac, timingSafeEqual } from "node:crypto";

export const PLATFORM_SESSION_COOKIE = "nuna_platform_session";
export const PLATFORM_SESSION_MAX_AGE = 60 * 60 * 12;
// 與單店後台 `nuna_admin_session` 分開，不混用、不互相切換
export const PLATFORM_LOGIN_PATH = "/platform/login";

export function getPlatformAccessCode(): string {
  return (
    process.env.PLATFORM_ACCESS_CODE?.trim() ||
    process.env.ADMIN_ACCESS_CODE?.trim() ||
    ""
  );
}

export function getPlatformSessionSecret(): string {
  return (
    process.env.PLATFORM_SESSION_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    ""
  );
}

export function createPlatformSessionToken(secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      typ: "platform",
      exp: Date.now() + PLATFORM_SESSION_MAX_AGE * 1000,
    }),
  ).toString("base64url");
  const signature = createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyPlatformSessionToken(
  token: string | undefined,
  secret: string,
): boolean {
  if (!token || !secret) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, signature] = parts;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const provided = Buffer.from(signature, "base64url");
  if (
    provided.length !== expected.length ||
    !timingSafeEqual(provided, expected)
  ) {
    return false;
  }
  try {
    const data = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { typ?: unknown; exp?: unknown };
    return (
      data.typ === "platform" &&
      typeof data.exp === "number" &&
      data.exp > Date.now()
    );
  } catch {
    return false;
  }
}
