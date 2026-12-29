import { createHash, randomBytes } from "node:crypto";
import { decryptSecret } from "./secret-crypto";
import { getLineApiBaseUrl } from "./line-config";
import { sendEmail, type SendEmailResult } from "./email";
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

export type FriendCheckResult =
  | { ok: true; following: boolean }
  | { ok: false; error: string };

/**
 * 使用店家自己的 Channel Access Token 檢查 LINE 使用者是否已加官方帳號好友。
 * 只回傳檢查結果，不外洩 token。
 */
export async function verifyLineUserFollowsShop(
  supabase: SupabaseClient,
  shopId: string,
  lineUserId: string,
): Promise<FriendCheckResult> {
  const { data: shop, error } = await supabase
    .from("shops")
    .select("line_messaging_token_enc")
    .eq("id", shopId)
    .maybeSingle();
  if (error || !shop) {
    return { ok: false, error: "找不到店家資料，請聯絡平台管理員。" };
  }
  const token = decryptSecret(
    typeof shop.line_messaging_token_enc === "string"
      ? shop.line_messaging_token_enc
      : null,
  );
  if (!token) {
    return { ok: false, error: "店家 LINE 憑證尚未設定完成，請聯絡平台管理員。" };
  }

  const apiBase = getLineApiBaseUrl();
  const endpoints = [
    `${apiBase}/v2/bot/friendship/${encodeURIComponent(lineUserId)}`,
    `${apiBase}/v2/bot/profile/${encodeURIComponent(lineUserId)}`,
  ];
  let lastError = "無法確認官方帳號好友狀態，請稍後再試。";

  for (const url of endpoints) {
    try {
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        lastError =
          response.status === 401 || response.status === 403
            ? "店家 LINE 憑證驗證失敗，請聯絡平台管理員更新。"
            : lastError;
        continue;
      }
      const data = (await response.json().catch(() => null)) as {
        friendshipStatus?: { following?: unknown; friendFlag?: unknown };
        friendFlag?: unknown;
        following?: unknown;
      } | null;
      if (!data) continue;
      const following =
        data.friendshipStatus?.following === true ||
        data.friendshipStatus?.friendFlag === true ||
        data.friendFlag === true ||
        data.following === true;
      return { ok: true, following };
    } catch {
      lastError = "LINE 好友狀態檢查逾時，請稍後再試。";
    }
  }
  return { ok: false, error: lastError };
}

export function buildOaAddFriendUrl(oaId: string): string {
  const normalized = normalizeLineOaId(oaId);
  return normalized
    ? `https://line.me/R/ti/p/${normalized}`
    : "https://line.me/";
}
