import { createHmac, timingSafeEqual } from "node:crypto";

export const ADMIN_SESSION_COOKIE = "nuna_admin_session";

// 7 天（秒）
export const ADMIN_SESSION_MAX_AGE = 60 * 60 * 24 * 7;

export type AdminSessionRole = "owner" | "staff";
export type AdminSessionVia = "password" | "onboard" | "line";

export type AdminSessionPayload = {
  exp: number;
  shopId?: string;
  role?: AdminSessionRole;
  staffId?: string;
  customerId?: string;
  via?: AdminSessionVia;
};

export function createSessionToken(
  secret: string,
  options?: {
    shopId?: string;
    role?: AdminSessionRole;
    staffId?: string;
    customerId?: string;
    via?: AdminSessionVia;
  },
): string {
  const payloadData: AdminSessionPayload = {
    exp: Date.now() + ADMIN_SESSION_MAX_AGE * 1000,
    ...(options?.shopId ? { shopId: options.shopId } : {}),
    ...(options?.role ? { role: options.role } : {}),
    ...(options?.staffId ? { staffId: options.staffId } : {}),
    ...(options?.customerId ? { customerId: options.customerId } : {}),
    ...(options?.via ? { via: options.via } : {}),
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
    ) as {
      exp?: unknown;
      shopId?: unknown;
      role?: unknown;
      staffId?: unknown;
      customerId?: unknown;
      via?: unknown;
    };
    if (typeof data.exp !== "number" || data.exp <= Date.now()) return null;
    const role =
      data.role === "staff" ? "staff" : data.role === "owner" ? "owner" : undefined;
    const via =
      data.via === "password" || data.via === "onboard" || data.via === "line"
        ? data.via
        : undefined;
    return {
      exp: data.exp,
      ...(typeof data.shopId === "string" && data.shopId
        ? { shopId: data.shopId }
        : {}),
      ...(role ? { role } : {}),
      ...(typeof data.staffId === "string" && data.staffId
        ? { staffId: data.staffId }
        : {}),
      ...(typeof data.customerId === "string" && data.customerId
        ? { customerId: data.customerId }
        : {}),
      ...(via ? { via } : {}),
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
