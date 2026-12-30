import { decryptSecret } from "./secret-crypto";
import { getLineApiBaseUrl } from "./line-config";
import { sendEmail, type SendEmailResult } from "./email";
import {
  getOrCreateFriendVerification,
} from "./onboard-friend-verify";
import type { OnboardSessionUser } from "./onboard-session";
import type { SupabaseClient } from "@supabase/supabase-js";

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

export function buildOnboardUrl(
  baseUrl: string,
  shopId: string,
  linkToken?: string,
): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  const params = new URLSearchParams({ shop: shopId });
  const token = linkToken?.trim();
  // 只帶 shop 與簽章連結 token（7 天有效、可撤銷），不放金鑰或任何 LINE token / secret
  if (token) params.set("token", token);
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
  loginUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = `【美業通mini】${input.shopName} 店主 LINE 重新綁定`;
  const text = [
    `${input.shopName} 的店主 LINE 重新綁定申請已由平台建立。`,
    "",
    "專屬重新綁定連結（7 天內有效、只可使用一次）：",
    input.loginUrl,
    "",
    `請點擊上方連結，用「${input.shopName}」客人端同一個 LINE 帳號登入（系統會使用本店自己的 LIFF 頻道），並加入本店官方帳號好友後，按完成重新綁定即可把店主 LINE 綁定更新為目前登入的帳號。`,
    "此操作只會更新目前店家的店主綁定，不會影響其他店家；連結僅可使用一次、7 天內有效，請勿轉傳，平台重新發送後舊連結會立即失效。",
  ].join("\n");
  const html = `
    <div style="font-family:'Noto Sans TC','Microsoft JhengHei',sans-serif;color:#4a372f;line-height:1.7;font-size:15px;">
      <h2 style="margin:0 0 12px;font-size:18px;color:#7b5b52;">${escapeHtml(input.shopName)} 店主 LINE 重新綁定</h2>
      <p style="margin:0 0 8px;color:#8a6f66;">專屬重新綁定連結（7 天內有效、只可使用一次）</p>
      <p style="margin:0 0 18px;"><a href="${escapeHtml(input.loginUrl)}" style="color:#7b5b52;word-break:break-all;">${escapeHtml(input.loginUrl)}</a></p>
      <p style="margin:0 0 8px;">請點擊上方連結，用與客人端相同的 LINE 帳號登入（系統會使用本店自己的 LIFF 頻道），完成官方帳號好友驗證後按完成重新綁定，即可更新此店家的店主綁定。</p>
      <p style="margin:0;color:#8a6f66;font-size:13px;">只影響目前店家，連結僅可使用一次、7 天內有效，請勿轉傳；平台重新發送後舊連結會立即失效。</p>
    </div>
  `.trim();
  return { subject, html, text };
}

export async function sendOwnerRebindEmail(input: {
  to: string;
  shopName: string;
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
  loginUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = `【美業通mini】${input.shopName} 管理後台開通連結`;
  const text = [
    `${input.shopName} 的管理後台已由平台建立。`,
    "",
    "專屬開通連結（7 天內有效、只可使用一次）：",
    input.loginUrl,
    "",
    "請直接點擊上方連結，使用 LINE 登入並加入官方帳號好友，完成好友驗證後按完成開通，再填寫店家資料。",
    "此連結已含簽章資訊，只會開通本店家；連結僅可使用一次、7 天內有效，請勿轉傳，平台重新發送後舊連結會立即失效。",
  ].join("\n");
  const html = `
    <div style="font-family:'Noto Sans TC','Microsoft JhengHei',sans-serif;color:#4a372f;line-height:1.7;font-size:15px;">
      <h2 style="margin:0 0 12px;font-size:18px;color:#7b5b52;">${escapeHtml(input.shopName)} 管理後台開通</h2>
      <p style="margin:0 0 16px;">${escapeHtml(input.shopName)} 的管理後台已由平台建立，請直接點擊下方專屬連結完成開通：</p>
      <p style="margin:0 0 8px;color:#8a6f66;">專屬開通連結（7 天內有效、只可使用一次）</p>
      <p style="margin:0 0 18px;"><a href="${escapeHtml(input.loginUrl)}" style="color:#7b5b52;word-break:break-all;">${escapeHtml(input.loginUrl)}</a></p>
      <p style="margin:0 0 8px;">請使用 LINE 登入並加入官方帳號好友，完成好友驗證後按完成開通，再填寫店家資料。</p>
      <p style="margin:0;color:#8a6f66;font-size:13px;">連結已含簽章資訊，只會開通本店家；僅可使用一次、7 天內有效，請勿轉傳，平台重新發送後舊連結會立即失效。</p>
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

/** 開啟指定官方帳號對話框並自動預填訊息（好友驗證碼備援用） */
export function buildOaMessageUrl(oaId: string, message: string): string {
  const normalized = normalizeLineOaId(oaId);
  if (!normalized) return "";
  const text = String(message ?? "").trim();
  return text
    ? `https://line.me/R/oaMessage/${normalized}/?${encodeURIComponent(text)}`
    : `https://line.me/R/oaMessage/${normalized}/`;
}
