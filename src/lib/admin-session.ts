import { createHmac, timingSafeEqual } from "node:crypto";

export const ADMIN_SESSION_COOKIE = "nuna_admin_session";

// 7 天（秒）
export const ADMIN_SESSION_MAX_AGE = 60 * 60 * 24 * 7;

export type AdminSessionPayload = {
  exp: number;
  shopId?: string;
  role?: "owner";
};

export function createSessionToken(
  secret: string,
  options?: { shopId?: string; role?: "owner" },
): string {
  const payloadData: AdminSessionPayload = {
    exp: Date.now() + ADMIN_SESSION_MAX_AGE * 1000,
    ...(options?.shopId ? { shopId: options.shopId } : {}),
    ...(options?.role ? { role: options.role } : {}),
  };
  const payload = Buffer.from(JSON.stringify(payloadData)).toString(
    "base64url",
  );
  const signature = createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}

export function readSessionTokenPayload(
  token: string | undefined,
  secret: string,
): AdminSessionPayload | null {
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
    ) as { exp?: unknown; shopId?: unknown; role?: unknown };
    if (typeof data.exp !== "number" || data.exp <= Date.now()) return null;
    return {
      exp: data.exp,
      ...(typeof data.shopId === "string" && data.shopId
        ? { shopId: data.shopId }
        : {}),
      ...(data.role === "owner" ? { role: "owner" as const } : {}),
    };
  } catch {
    return null;
  }
}

export function verifySessionToken(
  token: string | undefined,
  secret: string,
): boolean {
  return readSessionTokenPayload(token, secret) !== null;
}
