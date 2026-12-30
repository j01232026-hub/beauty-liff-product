import { decryptSecret } from "./secret-crypto";
import { getLineApiBaseUrl } from "./line-config";
import { buildShopWebhookUrl } from "./line-webhook";
import type {
  PlatformShopWebhookStatus,
  PlatformWebhookSetupResult,
} from "./platform-types";

type LineErrorBody = {
  message?: unknown;
  details?: unknown;
};

function extractLineErrorMessage(data: LineErrorBody | null): string {
  if (!data) return "";
  if (typeof data.message === "string" && data.message.trim()) {
    return data.message.trim();
  }
  if (Array.isArray(data.details)) {
    const first = data.details[0] as { message?: unknown } | undefined;
    if (first && typeof first.message === "string") return first.message.trim();
  }
  return "";
}

function failureReasonForStatus(status: number, apiMessage: string): string {
  if (status === 401 || status === 403) {
    return `LINE Channel Access Token 無效或已過期（HTTP ${status}${apiMessage ? `：${apiMessage}` : ""}）。請確認 Messaging API channel 的 Channel Access Token 後重試。`;
  }
  if (status === 400) {
    return `LINE API 拒絕 Webhook 設定（HTTP 400${apiMessage ? `：${apiMessage}` : ""}）。`;
  }
  if (status === 429) {
    return "LINE API 請求次數超過限制（HTTP 429），請稍後重試。";
  }
  return `LINE API 回應異常（HTTP ${status}${apiMessage ? `：${apiMessage}` : ""}），請稍後重試。`;
}

/**
 * 讀取 LINE Messaging API 目前的 webhook endpoint 狀態，判斷是否已指向此店專屬 URL 且 Use webhook 已啟用。
 */
export async function getShopWebhookStatus(
  shopId: string,
  tokenEnc: string | null | undefined,
): Promise<PlatformShopWebhookStatus> {
  const expectedUrl = buildShopWebhookUrl(shopId);
  const token = decryptSecret(tokenEnc);
  if (!token) {
    return {
      state: "error",
      endpoint: null,
      expectedUrl,
      active: false,
      reason: "店家尚未設定 LINE Channel Access Token，無法查看或設定 Webhook。",
    };
  }

  try {
    const response = await fetch(
      `${getLineApiBaseUrl()}/v2/bot/channel/webhook/endpoint`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      },
    );
    const data = (await response.json().catch(() => null)) as
      | (LineErrorBody & { endpoint?: unknown; active?: unknown })
      | null;
    // LINE 的 GET endpoint 在頻道尚未設定 Webhook URL 時會回 404「Webhook endpoint not found」，
    // 這屬於「尚未設定」而不是 API 異常，應讓平台卡片顯示未設定並提供一鍵補設。
    if (response.status === 404) {
      return {
        state: "unconfigured",
        endpoint: null,
        expectedUrl,
        active: false,
        reason: "LINE 店家頻道尚未設定 Webhook URL。",
      };
    }
    if (!response.ok || !data) {
      return {
        state: "error",
        endpoint: null,
        expectedUrl,
        active: false,
        reason: failureReasonForStatus(
          response.status,
          extractLineErrorMessage(data),
        ),
      };
    }
    const endpoint =
      typeof data.endpoint === "string" && data.endpoint.trim()
        ? data.endpoint.trim()
        : null;
    const active = data.active === true;

    if (endpoint === expectedUrl && active) {
      return {
        state: "active",
        endpoint,
        expectedUrl,
        active: true,
        reason: null,
      };
    }
    if (endpoint === expectedUrl && !active) {
      return {
        state: "inactive",
        endpoint,
        expectedUrl,
        active: false,
        reason:
          "Webhook URL 已設定為本店專屬網址，但 LINE 的 Use webhook 開關尚未開啟（LINE 官方 Messaging API 只能設定 URL，無法用 Token 代開）。請依下方步驟手動開啟後，再按「重新檢查」。",
      };
    }
    if (!endpoint) {
      return {
        state: "unconfigured",
        endpoint: null,
        expectedUrl,
        active: false,
        reason: "LINE 店家頻道尚未設定 Webhook URL。",
      };
    }
    return {
      state: "mismatch",
      endpoint,
      expectedUrl,
      active,
      reason:
        endpoint === expectedUrl
          ? "LINE 店家頻道的 Webhook 設定未生效。"
          : "LINE 店家頻道目前的 Webhook URL 指向其他網址，需重新設定為本店專屬網址。",
    };
  } catch {
    return {
      state: "error",
      endpoint: null,
      expectedUrl,
      active: false,
      reason: "連線 LINE API 逾時或失敗，請稍後重試。",
    };
  }
}

/**
 * 用店家自己的 Channel Access Token 呼叫 LINE API：
 * PUT /v2/bot/channel/webhook/endpoint 設定本店 URL（官方 API 只接受 endpoint 欄位），
 * 再 GET 確認 endpoint 一致且 active=true（Use webhook 已啟用）。
 * LINE 官方 Messaging API 沒有開啟 Use webhook 的端點；若 active 仍為 false，回傳 inactive 狀態與手動開啟指引。
 */
export async function applyShopWebhook(
  shopId: string,
  tokenEnc: string | null | undefined,
): Promise<PlatformWebhookSetupResult> {
  const expectedUrl = buildShopWebhookUrl(shopId);
  const token = decryptSecret(tokenEnc);
  if (!token) {
    const status: PlatformShopWebhookStatus = {
      state: "error",
      endpoint: null,
      expectedUrl,
      active: false,
      reason: "店家尚未設定 LINE Channel Access Token，無法自動設定 Webhook。",
    };
    return { ok: false, error: status.reason, message: null, status };
  }

  const apiBase = getLineApiBaseUrl();
  try {
    const putResponse = await fetch(
      `${apiBase}/v2/bot/channel/webhook/endpoint`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ endpoint: expectedUrl }),
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      },
    );
    const putData = (await putResponse.json().catch(() => null)) as
      | LineErrorBody
      | null;
    if (!putResponse.ok) {
      const reason = failureReasonForStatus(
        putResponse.status,
        extractLineErrorMessage(putData),
      );
      const status: PlatformShopWebhookStatus = {
        state: "error",
        endpoint: null,
        expectedUrl,
        active: false,
        reason,
      };
      console.warn(
        "[platform/webhook-setup]",
        JSON.stringify({
          shopId,
          step: "set_endpoint",
          endpoint: expectedUrl,
          ok: false,
          status: putResponse.status,
          reason,
        }),
      );
      return { ok: false, error: reason, message: null, status };
    }

    console.info(
      "[platform/webhook-setup]",
      JSON.stringify({
        shopId,
        step: "set_endpoint",
        endpoint: expectedUrl,
        ok: true,
        status: putResponse.status,
      }),
    );

    const status = await getShopWebhookStatus(shopId, tokenEnc);
    if (status.state === "inactive") {
      console.warn(
        "[platform/webhook-setup]",
        JSON.stringify({
          shopId,
          step: "enable_required",
          endpoint: status.endpoint ?? expectedUrl,
          expectedUrl,
          urlSet: true,
          ok: false,
          state: status.state,
          active: status.active,
          lineApiSupportsUseWebhook: false,
          evidence:
            "PUT /v2/bot/channel/webhook/endpoint only accepts endpoint; GET still returns active=false",
          reason: status.reason,
        }),
      );
      return {
        ok: false,
        error: status.reason,
        message: null,
        status,
      };
    }
    if (status.state !== "active") {
      console.warn(
        "[platform/webhook-setup]",
        JSON.stringify({
          shopId,
          step: "verify_endpoint",
          endpoint: expectedUrl,
          ok: false,
          state: status.state,
          active: status.active,
          currentEndpoint: status.endpoint,
          reason: status.reason,
        }),
      );
      return {
        ok: false,
        error: status.reason ?? "Webhook 設定後驗證未通過。",
        message: null,
        status,
      };
    }

    console.info(
      "[platform/webhook-setup]",
      JSON.stringify({
        shopId,
        step: "webhook_ready",
        endpoint: expectedUrl,
        ok: true,
        active: true,
      }),
    );
    return {
      ok: true,
      error: null,
      message:
        "Webhook 已完成：Webhook URL 已設定為本店專屬網址，且 LINE 的 Use webhook 已啟用。",
      status,
    };
  } catch {
    const reason = "連線 LINE API 逾時或失敗，請稍後重試。";
    console.warn(
      "[platform/webhook-setup]",
      JSON.stringify({
        shopId,
        step: "request_failed",
        endpoint: expectedUrl,
        ok: false,
        reason,
      }),
    );
    const status: PlatformShopWebhookStatus = {
      state: "error",
      endpoint: null,
      expectedUrl,
      active: false,
      reason,
    };
    return { ok: false, error: reason, message: null, status };
  }
}
