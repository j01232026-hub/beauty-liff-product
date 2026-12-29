import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, encryptSecret } from "./secret-crypto";

// 無 linked bot 時的好友驗證碼狀態，暫存於 shops.onboarding_status（前綴可辨識，不影響既有狀態字串）
export const FRIEND_VERIFY_STATUS_PREFIX = "onboard_friend_verify:";
export const FRIEND_VERIFY_TTL_MS = 15 * 60 * 1000;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

type StoredState = {
  v: 1;
  stage: "pending" | "verified";
  loginLineUserId: string;
  codeHash: string;
  codeEnc: string;
  expiresAt: number;
  oaUserId?: string;
  verifiedAt?: number;
};

function randomCodeRaw(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

export function formatFriendVerifyCode(raw: string): string {
  const normalized = normalizeFriendVerifyCode(raw);
  if (normalized.length !== CODE_LENGTH) return normalized;
  return `${normalized.slice(0, 4)}-${normalized.slice(4)}`;
}

export function normalizeFriendVerifyCode(value: string): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function hashFriendVerifyCode(value: string): string {
  return createHash("sha256")
    .update(normalizeFriendVerifyCode(value))
    .digest("hex");
}

function parseStoredState(status: string | null | undefined): StoredState | null {
  if (!status || !status.startsWith(FRIEND_VERIFY_STATUS_PREFIX)) return null;
  try {
    const raw = JSON.parse(
      status.slice(FRIEND_VERIFY_STATUS_PREFIX.length),
    ) as Partial<StoredState> | null;
    if (
      !raw ||
      raw.v !== 1 ||
      (raw.stage !== "pending" && raw.stage !== "verified") ||
      typeof raw.loginLineUserId !== "string" ||
      typeof raw.codeHash !== "string" ||
      typeof raw.codeEnc !== "string" ||
      typeof raw.expiresAt !== "number"
    ) {
      return null;
    }
    return raw as StoredState;
  } catch {
    return null;
  }
}

function serializeStoredState(state: StoredState): string {
  return `${FRIEND_VERIFY_STATUS_PREFIX}${JSON.stringify(state)}`;
}

export type FriendVerificationResult =
  | { ok: false; error: string }
  | { ok: true; verified: boolean; code?: string; expiresAt: number };

/** 取得或建立此 LINE 登入使用者的好友驗證碼（無 linked bot 流程使用） */
export async function getOrCreateFriendVerification(
  supabase: SupabaseClient,
  shopId: string,
  currentStatus: string | null | undefined,
  loginLineUserId: string,
): Promise<FriendVerificationResult> {
  const now = Date.now();
  const existing = parseStoredState(currentStatus);
  if (
    existing &&
    existing.loginLineUserId === loginLineUserId &&
    existing.expiresAt > now
  ) {
    if (existing.stage === "verified") {
      return { ok: true, verified: true, expiresAt: existing.expiresAt };
    }
    const raw = decryptSecret(existing.codeEnc);
    if (raw) {
      return {
        ok: true,
        verified: false,
        code: formatFriendVerifyCode(raw),
        expiresAt: existing.expiresAt,
      };
    }
  }

  let raw: string;
  let codeEnc: string;
  try {
    raw = randomCodeRaw();
    codeEnc = encryptSecret(raw);
  } catch {
    return {
      ok: false,
      error: "系統尚未設定伺服器加密金鑰，無法產生好友驗證碼。",
    };
  }
  const expiresAt = now + FRIEND_VERIFY_TTL_MS;
  const state: StoredState = {
    v: 1,
    stage: "pending",
    loginLineUserId,
    codeHash: hashFriendVerifyCode(raw),
    codeEnc,
    expiresAt,
  };
  const { error } = await supabase
    .from("shops")
    .update({ onboarding_status: serializeStoredState(state), updated_at: new Date(now).toISOString() })
    .eq("id", shopId);
  if (error) {
    console.error(
      "[onboard/friend-verify]",
      JSON.stringify({
        shopId,
        step: "save_code",
        error: error.message,
      }),
    );
    return { ok: false, error: "建立好友驗證碼失敗，請稍後再試。" };
  }
  return {
    ok: true,
    verified: false,
    code: formatFriendVerifyCode(raw),
    expiresAt,
  };
}

export type WebhookFriendVerifyResult =
  | { matched: true; loginLineUserId: string; oaUserId: string }
  | { matched: false; reason: "no_pending" | "expired" | "already_verified" | "mismatch" | "save_failed" };

/** webhook 收到官方帳號訊息時，比對店家待驗證驗證碼並記錄對應 OA uid */
export async function verifyFriendCodeFromWebhook(
  supabase: SupabaseClient,
  shopId: string,
  currentStatus: string | null | undefined,
  messageText: string,
  oaUserId: string,
): Promise<WebhookFriendVerifyResult> {
  const state = parseStoredState(currentStatus);
  if (!state) return { matched: false, reason: "no_pending" };
  if (state.stage === "verified") {
    return { matched: false, reason: "already_verified" };
  }
  const now = Date.now();
  if (state.expiresAt <= now) return { matched: false, reason: "expired" };

  const text = String(messageText ?? "");
  const candidates = new Set<string>();
  const whole = normalizeFriendVerifyCode(text);
  if (whole) candidates.add(whole);
  for (const token of text.match(/[A-Za-z0-9][A-Za-z0-9-]{3,31}/g) ?? []) {
    const normalized = normalizeFriendVerifyCode(token);
    if (normalized) candidates.add(normalized);
  }
  const matched = Array.from(candidates).some(
    (candidate) => hashFriendVerifyCode(candidate) === state.codeHash,
  );
  if (!matched) return { matched: false, reason: "mismatch" };

  const verifiedState: StoredState = {
    ...state,
    stage: "verified",
    oaUserId,
    verifiedAt: now,
  };
  const { error } = await supabase
    .from("shops")
    .update({
      onboarding_status: serializeStoredState(verifiedState),
      updated_at: new Date(now).toISOString(),
    })
    .eq("id", shopId);
  if (error) {
    console.error(
      "[onboard/friend-verify]",
      JSON.stringify({
        shopId,
        step: "save_verified",
        error: error.message,
      }),
    );
    return { matched: false, reason: "save_failed" };
  }
  return {
    matched: true,
    loginLineUserId: state.loginLineUserId,
    oaUserId,
  };
}
