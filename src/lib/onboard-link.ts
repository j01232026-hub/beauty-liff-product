import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 平台專屬開通連結（簽章 + DB 一次性紀錄）
 *
 * 連結只帶 signed token（payload 含店家 shopId 與 7 天到期時間），
 * 不再寄一次性金鑰、也不需要客人手動輸入：
 * - 簽章：HMAC-SHA256，避免改 shop 參數串到別間店
 * - DB：shop_activation_keys.key_hash = sha256(token)，重發時舊列改 revoked、
 *   開通完成改 used，立刻失效
 */
export const ONBOARD_LINK_TTL_DAYS = 7;
const LINK_VERSION = 1;
const LINK_SIGN_PREFIX = "nuna-onboard-link:v1:";

export type OnboardLinkKind = "activation" | "rebind";

export type OnboardLinkFailureCode =
  | "missing_token"
  | "invalid_token"
  | "shop_mismatch"
  | "expired"
  | "used"
  | "revoked"
  | "not_found"
  | "system_error";

export type OnboardLinkValidation =
  | {
      ok: true;
      rowId: string;
      shopId: string;
      kind: OnboardLinkKind;
      expiresAt: string;
      linkHash: string;
    }
  | {
      ok: false;
      code: OnboardLinkFailureCode;
      message: string;
      shopId?: string;
      kind?: OnboardLinkKind;
    };

type OnboardLinkPayload = {
  v: number;
  typ: "onboard_link";
  kind: OnboardLinkKind;
  sid: string;
  exp: number;
  nonce: string;
};

const CONTACT_PLATFORM = "請聯絡平台重新發送開通連結。";
const FAILURE_MESSAGES: Record<OnboardLinkFailureCode, string> = {
  missing_token: `此開通連結格式不正確或已失效，${CONTACT_PLATFORM}`,
  invalid_token: `此開通連結無效，請確認 Email 中的連結完整，或${CONTACT_PLATFORM}`,
  shop_mismatch: `此開通連結與店家資訊不符，${CONTACT_PLATFORM}`,
  expired: `此開通連結已過期（連結 7 天內有效），${CONTACT_PLATFORM}`,
  used: `此開通連結已完成開通並失效，不能重複使用；${CONTACT_PLATFORM}`,
  revoked: `此開通連結已失效（平台已重新發送開通連結），請使用最新一封 Email 的連結或${CONTACT_PLATFORM}`,
  not_found: `找不到此開通連結對應的店家，${CONTACT_PLATFORM}`,
  system_error: `系統暫時無法驗證開通連結，請稍後再試或${CONTACT_PLATFORM}`,
};

export function failureMessage(code: OnboardLinkFailureCode): string {
  return FAILURE_MESSAGES[code];
}

function getLinkSecret(): string {
  return (
    process.env.ONBOARD_LINK_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.CUSTOMER_SESSION_SECRET?.trim() ||
    ""
  );
}

export function hashOnboardLinkToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function createOnboardLink(input: {
  shopId: string;
  kind?: OnboardLinkKind;
  nowMs?: number;
}): {
  token: string;
  expiresAt: Date;
  expiresAtIso: string;
  kind: OnboardLinkKind;
} {
  const secret = getLinkSecret();
  if (!secret) {
    throw new Error(
      "缺少 ONBOARD_LINK_SECRET 或 ADMIN_SESSION_SECRET，無法簽發開通連結",
    );
  }
  const shopId = String(input.shopId ?? "").trim();
  const kind: OnboardLinkKind = input.kind === "rebind" ? "rebind" : "activation";
  const nowMs = input.nowMs ?? Date.now();
  const expiresAt = new Date(nowMs + ONBOARD_LINK_TTL_DAYS * 24 * 60 * 60 * 1000);
  const payload: OnboardLinkPayload = {
    v: LINK_VERSION,
    typ: "onboard_link",
    kind,
    sid: shopId,
    exp: Math.floor(expiresAt.getTime() / 1000),
    nonce: randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = createHmac("sha256", secret)
    .update(`${LINK_SIGN_PREFIX}${encoded}`)
    .digest("base64url");
  return {
    token: `${encoded}.${signature}`,
    expiresAt,
    expiresAtIso: expiresAt.toISOString(),
    kind,
  };
}

export function parseOnboardLinkToken(token: string | null | undefined):
  | { ok: true; payload: OnboardLinkPayload }
  | {
      ok: false;
      code: "missing_token" | "invalid_token" | "expired";
      shopId?: string;
      kind?: OnboardLinkKind;
    } {
  const raw = String(token ?? "").trim();
  if (!raw) return { ok: false, code: "missing_token" };
  const secret = getLinkSecret();
  if (!secret) return { ok: false, code: "invalid_token" };
  const parts = raw.split(".");
  if (parts.length !== 2) return { ok: false, code: "invalid_token" };
  const [encoded, signature] = parts;
  if (!encoded || !signature) return { ok: false, code: "invalid_token" };

  let signatureMatches = false;
  try {
    const expected = createHmac("sha256", secret)
      .update(`${LINK_SIGN_PREFIX}${encoded}`)
      .digest();
    const provided = Buffer.from(signature, "base64url");
    signatureMatches =
      provided.length === expected.length && timingSafeEqual(provided, expected);
  } catch {
    signatureMatches = false;
  }
  if (!signatureMatches) return { ok: false, code: "invalid_token" };

  let payload: Partial<OnboardLinkPayload> | null = null;
  try {
    payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as Partial<OnboardLinkPayload>;
  } catch {
    return { ok: false, code: "invalid_token" };
  }
  const sid = typeof payload?.sid === "string" ? payload.sid.trim() : "";
  const kind: OnboardLinkKind =
    payload?.kind === "rebind" ? "rebind" : "activation";
  if (
    payload?.v !== LINK_VERSION ||
    payload?.typ !== "onboard_link" ||
    !sid ||
    typeof payload?.exp !== "number"
  ) {
    return { ok: false, code: "invalid_token" };
  }
  if (payload.exp * 1000 <= Date.now()) {
    return { ok: false, code: "expired", shopId: sid, kind };
  }
  return {
    ok: true,
    payload: {
      v: LINK_VERSION,
      typ: "onboard_link",
      kind,
      sid,
      exp: payload.exp,
      nonce: String(payload.nonce ?? ""),
    },
  };
}

/** 驗簽 + 查 DB：確認連結未被重發作廢、未開通使用、未過期，且店家一致 */
export async function validateOnboardLink(
  supabase: SupabaseClient,
  token: string | null | undefined,
  options: { shopParam?: string | null } = {},
): Promise<OnboardLinkValidation> {
  const parsed = parseOnboardLinkToken(token);
  if (!parsed.ok) {
    return {
      ok: false,
      code: parsed.code,
      message: failureMessage(parsed.code),
      ...(parsed.shopId ? { shopId: parsed.shopId } : {}),
      ...(parsed.kind ? { kind: parsed.kind } : {}),
    };
  }
  const { payload } = parsed;
  const shopParam = String(options.shopParam ?? "").trim();
  if (shopParam && shopParam !== payload.sid) {
    return {
      ok: false,
      code: "shop_mismatch",
      message: failureMessage("shop_mismatch"),
      shopId: payload.sid,
      kind: payload.kind,
    };
  }

  const rawToken = String(token).trim();
  const linkHash = hashOnboardLinkToken(rawToken);
  const { data: row, error } = await supabase
    .from("shop_activation_keys")
    .select("id, shop_id, status, expires_at")
    .eq("shop_id", payload.sid)
    .eq("key_hash", linkHash)
    .maybeSingle();
  if (error) {
    console.error("[onboard/link] db lookup failed", {
      shopId: payload.sid,
      reason: error.message,
    });
    return {
      ok: false,
      code: "system_error",
      message: failureMessage("system_error"),
      shopId: payload.sid,
      kind: payload.kind,
    };
  }
  if (!row) {
    return {
      ok: false,
      code: "invalid_token",
      message: failureMessage("invalid_token"),
      shopId: payload.sid,
      kind: payload.kind,
    };
  }
  const status = String((row as { status?: string }).status ?? "");
  if (status === "used") {
    return {
      ok: false,
      code: "used",
      message: failureMessage("used"),
      shopId: payload.sid,
      kind: payload.kind,
    };
  }
  if (status === "revoked") {
    return {
      ok: false,
      code: "revoked",
      message: failureMessage("revoked"),
      shopId: payload.sid,
      kind: payload.kind,
    };
  }
  const expiresAt = String((row as { expires_at?: string }).expires_at ?? "");
  const expiresMs = new Date(expiresAt).getTime();
  if (status !== "issued" || !Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
    return {
      ok: false,
      code: "expired",
      message: failureMessage("expired"),
      shopId: payload.sid,
      kind: payload.kind,
    };
  }
  return {
    ok: true,
    rowId: String((row as { id: string }).id),
    shopId: payload.sid,
    kind: payload.kind,
    expiresAt,
    linkHash,
  };
}
