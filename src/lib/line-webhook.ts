import { createHmac, timingSafeEqual } from "node:crypto";

// 每間店的 webhook 網址固定帶 shopId，讓平台與 LINE 連線頁可直接複製貼到 LINE Developers Console。
export const DEFAULT_LINE_WEBHOOK_BASE_URL = "https://beauty-liff-product.vercel.app";

export function getPublicAppBaseUrl(): string {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.APP_BASE_URL?.trim() ||
    DEFAULT_LINE_WEBHOOK_BASE_URL;
  return configured.replace(/\/+$/, "");
}

export function buildShopWebhookUrl(
  shopId: string,
  baseUrl: string = getPublicAppBaseUrl(),
): string {
  const id = encodeURIComponent(shopId.trim());
  return `${baseUrl.replace(/\/+$/, "")}/api/line/webhook?shop=${id}`;
}

export function verifyLineWebhookSignature(
  rawBody: string,
  signature: string,
  channelSecret: string,
): boolean {
  if (!signature || !channelSecret) return false;
  const expected = createHmac("sha256", channelSecret)
    .update(rawBody, "utf8")
    .digest("base64");
  const providedBuffer = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (providedBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(providedBuffer, expectedBuffer);
}
