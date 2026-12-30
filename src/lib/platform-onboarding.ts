import { createHash, randomBytes } from "node:crypto";
import { decryptSecret } from "./secret-crypto";
import { getLineApiBaseUrl } from "./line-config";
import { sendEmail, type SendEmailResult } from "./email";
import {
  getOrCreateFriendVerification,
} from "./onboard-friend-verify";
import type { OnboardSessionUser } from "./onboard-session";
import type { SupabaseClient } from "@supabase/supabase-js";

export const ACTIVATION_KEY_TTL_DAYS = 7;
const KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function isValidLineOaIdInput(value: string): boolean {
  return /^@[A-Za-z0-9._-]{2,}$/.test(value);
}

export function normalizeLineOaId(value: string): string {
  const raw = value.trim();
  if (!raw) return "";
  return raw.startsWith("@") ? raw : `@${raw}`;
}

export function isValidLiffId(value: string): boolean {
  return /^\d+-[A-Za-z0-9]+$/.test(value.trim());
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function randomKeyChunk(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
  }
  return out;
}

/** 回傳含連字號的顯示格式與去除連字號的正規化格式（皆為明文，僅當下使用） */
export function generateActivationKey(): { display: string; raw: string } {
  const chunks = [
    randomKeyChunk(4),
    randomKeyChunk(4),
    randomKeyChunk(4),
    randomKeyChunk(4),
  ];
  return {
    display: chunks.join("-"),
    raw: chunks.join(""),
  };
}

export function normalizeActivationKeyInput(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashActivationKey(value: string): string {
  return createHash("sha256")
    .update(normalizeActivationKeyInput(value))
    .digest("hex");
}

export function buildOnboardUrl(
  baseUrl: string,
  shopId: string,
  activationKey?: string,
): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  const params = new URLSearchParams({ shop: shopId });
  const key = activationKey?.trim();
  // 只帶 shop 與一次性金鑰，不放任何 LINE token / secret
  if (key) params.set("key", key);
  return `${base}/onboard?${params.toString()}`;
}

/** 僅用於 log／顯示遮罩 LINE userId，不揭露完整識別碼 */
export function maskLineUserId(value: string | null | undefined): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "(none)";
  if (raw.length <= 8) return `${raw.slice(0, 2)}***`;
  return `${raw.slice(0, 4)}***${raw.slice(-4)}`;
}

export function buildOwnerRebindEmail(input: {
  shopName: string;
  key: string;
  loginUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = `【美業通mini】${input.shopName} 店主 LINE 重新綁定`;
  const text = [
    `${input.shopName} 的店主 LINE 重新綁定申請已由平台建立。`,
    "",
    "一次性重新綁定金鑰：",
    `${input.key}（點連結自動帶入金鑰）`,
    "",
    "重新綁定連結：",
    input.loginUrl,
    "",
    `請用「${input.shopName}」客人端同一個 LINE 帳號登入（系統會使用本店自己的 LIFF 頻道），並加入本店官方帳號好友後，按驗證金鑰即可把店主 LINE 綁定更新為目前登入的帳號。`,
    "此操作只會更新目前店家的店主綁定，不會影響其他店家；金鑰僅可使用一次、7 天內有效，請勿轉傳。",
  ].join("\n");
  const html = `
    <div style="font-family:'Noto Sans TC','Microsoft JhengHei',sans-serif;color:#4a372f;line-height:1.7;font-size:15px;">
      <h2 style="margin:0 0 12px;font-size:18px;color:#7b5b52;">${escapeHtml(input.shopName)} 店主 LINE 重新綁定</h2>
      <p style="margin:0 0 8px;color:#8a6f66;">一次性重新綁定金鑰（點連結自動帶入金鑰）</p>
      <div style="margin:0 0 8px;padding:14px 16px;border-radius:12px;background:#fff8f3;border:1px solid #e8d8cf;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:20px;letter-spacing:0.12em;font-weight:600;color:#4a372f;">${escapeHtml(input.key)}</div>
      <p style="margin:0 0 8px;color:#8a6f66;">重新綁定連結（點擊會自動帶入金鑰）</p>
      <p style="margin:0 0 18px;"><a href="${escapeHtml(input.loginUrl)}" style="color:#7b5b52;word-break:break-all;">${escapeHtml(input.loginUrl)}</a></p>
      <p style="margin:0 0 8px;">請用與客人端相同的 LINE 帳號登入（系統會使用本店自己的 LIFF 頻道），完成官方帳號好友驗證後按驗證金鑰，即可更新此店家的店主綁定。</p>
      <p style="margin:0;color:#8a6f66;font-size:13px;">只影響目前店家，金鑰僅可使用一次、7 天內有效，請勿轉傳。</p>
    </div>
  `.trim();
  return { subject, html, text };
}

export async function sendOwnerRebindEmail(input: {
  to: string;
  shopName: string;
  key: string;
  loginUrl: string;
}): Promise<SendEmailResult> {
  const { subject, html, text } = buildOwnerRebindEmail(input);
  return sendEmail({
    to: input.to,
    subject,
    html,
    text,
    fromName: "美業通mini",
  });
}

export function buildActivationEmail(input: {
  shopName: string;
  key: string;
  loginUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = `【美業通mini】${input.shopName} 後台開通金鑰`;
  const text = [
    `${input.shopName} 的管理後台已由平台建立。`,
    "",
    "一次性開通金鑰：",
    `${input.key}（點連結自動帶入金鑰）`,
    "",
    "登入連結：",
    input.loginUrl,
    "",
    "請點擊上方登入連結（會自動帶入金鑰，不需複製貼上），先使用 LINE 登入並加入官方帳號好友，完成後直接送出驗證，再填寫店家資料。",
    "此金鑰僅可使用一次、7 天內有效，請勿轉傳。",
  ].join("\n");
  const html = `
    <div style="font-family:'Noto Sans TC','Microsoft JhengHei',sans-serif;color:#4a372f;line-height:1.7;font-size:15px;">
      <h2 style="margin:0 0 12px;font-size:18px;color:#7b5b52;">${escapeHtml(input.shopName)} 管理後台開通</h2>
      <p style="margin:0 0 16px;">${escapeHtml(input.shopName)} 的管理後台已由平台建立，請依下列步驟完成開通：</p>
      <p style="margin:0 0 8px;color:#8a6f66;">一次性開通金鑰（點連結自動帶入金鑰）</p>
      <div style="margin:0 0 8px;padding:14px 16px;border-radius:12px;background:#fff8f3;border:1px solid #e8d8cf;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:20px;letter-spacing:0.12em;font-weight:600;color:#4a372f;">${escapeHtml(input.key)}<span style="font-family:'Noto Sans TC','Microsoft JhengHei',sans-serif;font-size:14px;letter-spacing:0;font-weight:400;color:#8a6f66;">（點連結自動帶入金鑰）</span></div>
      <p style="margin:0 0 8px;color:#8a6f66;">登入連結（點擊會自動帶入金鑰，不需複製貼上）</p>
      <p style="margin:0 0 18px;"><a href="${escapeHtml(input.loginUrl)}" style="color:#7b5b52;word-break:break-all;">${escapeHtml(input.loginUrl)}</a></p>
      <p style="margin:0 0 8px;">請先使用 LINE 登入並加入官方帳號好友，完成後直接按驗證金鑰（連結已自動帶入金鑰），再填寫店家資料。</p>
      <p style="margin:0;color:#8a6f66;font-size:13px;">此金鑰僅可使用一次、7 天內有效，請勿轉傳。</p>
    </div>
  `.trim();
  return { subject, html, text };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export async function sendActivationEmail(input: {
  to: string;
  shopName: string;
  key: string;
  loginUrl: string;
}): Promise<SendEmailResult> {
  const { subject, html, text } = buildActivationEmail(input);
  return sendEmail({
    to: input.to,
    subject,
    html,
    text,
    fromName: "美業通mini",
  });
}

export type OnboardFriendStatus =
  | {
      ok: true;
      following: boolean;
      method: "linked_bot";
      linkedBot: true;
    }
  | {
      ok: true;
      following: boolean;
      method: "verification_code";
      linkedBot: false;
      verification?: { code: string; expiresAt: number };
    }
  | { ok: false; error: string };

type FriendCheckShop = {
  id: string;
  onboarding_status?: string | null;
  line_channel_secret_enc?: string | null;
};

/**
 * 開通好友檢查（比照里鄰通）：
 * 1. 有 linked bot 時，用 LINE Login user access token 呼叫 friendship/v1/status。
 * 2. 無 linked bot（或舊 session 沒有 access token / 呼叫失敗）時，改用驗證碼流程：
 *    店家把頁面驗證碼傳到官方帳號聊天室，webhook 記錄對應 OA uid 後解鎖。
 * 不再用 LINE Login userId 直接查 /v2/bot/profile（兩邊 uid 不同會查不到）。
 */
export async function checkOnboardFriendStatus(
  supabase: SupabaseClient,
  shop: FriendCheckShop,
  user: OnboardSessionUser,
): Promise<OnboardFriendStatus> {
  const accessToken = decryptSecret(user.lineAccessTokenEnc);
  if (accessToken) {
    const apiBase = getLineApiBaseUrl();
    try {
      const response = await fetch(`${apiBase}/friendship/v1/status`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      const data = (await response.json().catch(() => null)) as {
        friendFlag?: unknown;
        friendshipStatus?: { friendFlag?: unknown; following?: unknown };
        following?: unknown;
        message?: unknown;
      } | null;
      if (response.ok && data) {
        const following =
          data.friendFlag === true ||
          data.friendshipStatus?.friendFlag === true ||
          data.friendshipStatus?.following === true ||
          data.following === true;
        console.info(
          "[onboard/friend-check]",
          JSON.stringify({
            shopId: shop.id,
            step: "friendship_status",
            method: "linked_bot",
            linkedBot: true,
            status: response.status,
            following,
            loginLineUserId: user.lineUserId,
          }),
        );
        return {
          ok: true,
          following,
          method: "linked_bot",
          linkedBot: true,
        };
      }
      console.warn(
        "[onboard/friend-check]",
        JSON.stringify({
          shopId: shop.id,
          step: "friendship_status",
          method: "linked_bot",
          linkedBot: false,
          status: response.status,
          error: typeof data?.message === "string" ? data.message : undefined,
          reason: response.status === 401 ? "token_invalid" : "not_linked_or_failed",
          fallback: "verification_code",
          loginLineUserId: user.lineUserId,
        }),
      );
    } catch {
      console.warn(
        "[onboard/friend-check]",
        JSON.stringify({
          shopId: shop.id,
          step: "friendship_status",
          method: "linked_bot",
          linkedBot: false,
          reason: "request_failed",
          fallback: "verification_code",
          loginLineUserId: user.lineUserId,
        }),
      );
    }
  } else {
    console.warn(
      "[onboard/friend-check]",
      JSON.stringify({
        shopId: shop.id,
        step: "friendship_status",
        method: "linked_bot",
        linkedBot: false,
        reason: "no_login_access_token",
        fallback: "verification_code",
        loginLineUserId: user.lineUserId,
      }),
    );
  }

  const channelSecret = decryptSecret(shop.line_channel_secret_enc);
  if (!channelSecret) {
    return {
      ok: false,
      error:
        "店家尚未設定 LINE Channel Secret，無法使用驗證碼確認好友，請聯絡平台管理員。",
    };
  }

  const verification = await getOrCreateFriendVerification(
    supabase,
    shop.id,
    shop.onboarding_status,
    user.lineUserId,
  );
  if (!verification.ok) return verification;

  console.info(
    "[onboard/friend-check]",
    JSON.stringify({
      shopId: shop.id,
      step: "verification_code",
      method: "verification_code",
      linkedBot: false,
      verified: verification.verified,
      loginLineUserId: user.lineUserId,
    }),
  );

  if (verification.verified) {
    return {
      ok: true,
      following: true,
      method: "verification_code",
      linkedBot: false,
    };
  }
  return {
    ok: true,
    following: false,
    method: "verification_code",
    linkedBot: false,
    verification: {
      code: verification.code ?? "",
      expiresAt: verification.expiresAt,
    },
  };
}

export function buildOaAddFriendUrl(oaId: string): string {
  const normalized = normalizeLineOaId(oaId);
  return normalized
    ? `https://line.me/R/ti/p/${normalized}`
    : "https://line.me/";
}
