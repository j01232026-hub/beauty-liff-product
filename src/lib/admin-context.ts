import { createHmac, timingSafeEqual } from "node:crypto";

// 這顆 cookie 限定 path=/admin，只會隨 /admin 請求送出，
// 因此不會影響客人端（/、/services、/me…）的店家設定快取。
export const ADMIN_CONTEXT_COOKIE = "nuna_admin_context";
export const ADMIN_CONTEXT_PATH = "/admin";
export const ADMIN_CONTEXT_MAX_AGE = 60 * 60 * 8;

export type AdminContextPayload = {
  typ: "admin_ctx";
  shopId: string;
  mode: "owner" | "platform";
  edit: boolean;
  exp: number;
};

export function createAdminContextToken(
  secret: string,
  input: { shopId: string; mode: "owner" | "platform"; edit: boolean },
): string {
  const payload = Buffer.from(
    JSON.stringify({
      typ: "admin_ctx",
      shopId: input.shopId,
      mode: input.mode,
      edit: input.edit,
      exp: Date.now() + ADMIN_CONTEXT_MAX_AGE * 1000,
    }),
  ).toString("base64url");
  const signature = createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyAdminContextToken(
  token: string | undefined,
  secret: string,
): AdminContextPayload | null {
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
    ) as Partial<AdminContextPayload>;
    if (
      data.typ !== "admin_ctx" ||
      typeof data.shopId !== "string" ||
      !data.shopId ||
      (data.mode !== "owner" && data.mode !== "platform") ||
      typeof data.edit !== "boolean" ||
      typeof data.exp !== "number" ||
      data.exp <= Date.now()
    ) {
      return null;
    }
    return data as AdminContextPayload;
  } catch {
    return null;
  }
}
