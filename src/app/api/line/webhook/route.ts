import { decryptSecret } from "@/lib/secret-crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isLegacyLineEnvFallbackShop } from "@/lib/line-config";
import { verifyLineWebhookSignature } from "@/lib/line-webhook";
import { verifyFriendCodeFromWebhook } from "@/lib/onboard-friend-verify";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function json(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: NO_STORE_HEADERS });
}

type LineWebhookEvent = {
  type?: unknown;
  mode?: unknown;
  timestamp?: unknown;
  webhookEventId?: unknown;
  replyToken?: unknown;
  source?: {
    type?: unknown;
    userId?: unknown;
    groupId?: unknown;
    roomId?: unknown;
  };
  message?: {
    id?: unknown;
    type?: unknown;
    text?: unknown;
  };
};

function summarizeEvent(event: LineWebhookEvent) {
  const source = event.source ?? {};
  const message = event.message;
  return {
    type: typeof event.type === "string" ? event.type : null,
    mode: typeof event.mode === "string" ? event.mode : null,
    timestamp: typeof event.timestamp === "number" ? event.timestamp : null,
    webhookEventId:
      typeof event.webhookEventId === "string" ? event.webhookEventId : null,
    replyTokenPresent: typeof event.replyToken === "string" && event.replyToken.length > 0,
    source: {
      type: typeof source.type === "string" ? source.type : null,
      userId: typeof source.userId === "string" ? source.userId : null,
      groupId: typeof source.groupId === "string" ? source.groupId : null,
      roomId: typeof source.roomId === "string" ? source.roomId : null,
    },
    message: message
      ? {
          id: typeof message.id === "string" ? message.id : null,
          type: typeof message.type === "string" ? message.type : null,
          text:
            typeof message.text === "string"
              ? message.text.slice(0, 200)
              : null,
        }
      : null,
  };
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const shopId = (url.searchParams.get("shop") ?? "").trim();
  if (!shopId) {
    return json({ ok: false, error: "缺少 shop 參數。" }, 400);
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-line-signature")?.trim() ?? "";

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    console.error(
      "[line/webhook]",
      JSON.stringify({ shopId, step: "supabase_client", error: "missing_env" }),
    );
    return json({ ok: false, error: "系統尚未設定資料庫。" }, 500);
  }

  const { data: shop, error: shopError } = await supabase
    .from("shops")
    .select("id, line_channel_secret_enc, onboarding_status")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shop) {
    console.warn(
      "[line/webhook]",
      JSON.stringify({
        shopId,
        step: "load_shop",
        error: shopError?.message ?? "not_found",
      }),
    );
    return json({ ok: false, error: "找不到店家。" }, 404);
  }

  let channelSecret = decryptSecret(
    (shop as { line_channel_secret_enc?: string | null }).line_channel_secret_enc,
  );
  let secretSource: "stored" | "env_legacy" | "none" = channelSecret
    ? "stored"
    : "none";
  // 只有明確標示的舊店（預設生活美學）且 DB 沒有 stored secret 時，
  // 才允許使用舊單店環境變數；其他店家一律要求自己的 Channel Secret。
  if (!channelSecret && isLegacyLineEnvFallbackShop(shopId)) {
    const envSecret = process.env.LINE_LOGIN_CHANNEL_SECRET?.trim() ?? "";
    if (envSecret) {
      channelSecret = envSecret;
      secretSource = "env_legacy";
    }
  }
  if (!channelSecret) {
    console.error(
      "[line/webhook]",
      JSON.stringify({
        shopId,
        step: "verify_signature",
        error: "channel_secret_missing_or_undecryptable",
        secretSource,
      }),
    );
    return json({ ok: false, error: "店家尚未設定 LINE Channel Secret。" }, 400);
  }

  if (!verifyLineWebhookSignature(rawBody, signature, channelSecret)) {
    console.warn(
      "[line/webhook]",
      JSON.stringify({
        shopId,
        step: "verify_signature",
        result: "invalid_signature",
        secretSource,
      }),
    );
    return json({ ok: false, error: "Invalid signature." }, 401);
  }

  let payload: { events?: unknown } | null = null;
  try {
    payload = JSON.parse(rawBody) as { events?: unknown };
  } catch {
    console.warn(
      "[line/webhook]",
      JSON.stringify({ shopId, step: "parse_payload", result: "invalid_json" }),
    );
    return json({ ok: false, error: "Invalid JSON." }, 400);
  }

  const rawEvents = Array.isArray(payload?.events) ? payload.events : [];
  const eventObjects = rawEvents.filter((item): item is LineWebhookEvent =>
    Boolean(item && typeof item === "object"),
  );
  const events = eventObjects.map(summarizeEvent);

  // 先驗簽章並記錄事件（structured log 進 Vercel Runtime Logs），不自動回覆客服訊息。
  console.info(
    "[line/webhook]",
    JSON.stringify({
      shopId,
      step: "event_received",
      verified: true,
      secretSource,
      eventCount: events.length,
      events,
    }),
  );

  // 無 linked bot 的開通好友驗證：店家傳送驗證碼到官方帳號，對應 webhook 的 OA uid 後解鎖。
  const shopStatus =
    typeof (shop as { onboarding_status?: unknown }).onboarding_status === "string"
      ? (shop as { onboarding_status: string }).onboarding_status
      : null;
  for (const event of eventObjects) {
    const source = event.source;
    const message = event.message;
    if (
      event.type !== "message" ||
      message?.type !== "text" ||
      typeof message.text !== "string" ||
      source?.type !== "user" ||
      typeof source.userId !== "string" ||
      !source.userId.trim()
    ) {
      continue;
    }
    const result = await verifyFriendCodeFromWebhook(
      supabase,
      shopId,
      shopStatus,
      message.text,
      source.userId.trim(),
    );
    if (result.matched) {
      console.info(
        "[line/webhook]",
        JSON.stringify({
          shopId,
          step: "onboard_friend_verify",
          matched: true,
          oaUserId: result.oaUserId,
          loginLineUserId: result.loginLineUserId,
          webhookEventId:
            typeof event.webhookEventId === "string"
              ? event.webhookEventId
              : null,
        }),
      );
    } else if (
      result.reason === "mismatch" ||
      result.reason === "expired" ||
      result.reason === "save_failed"
    ) {
      console.info(
        "[line/webhook]",
        JSON.stringify({
          shopId,
          step: "onboard_friend_verify",
          matched: false,
          reason: result.reason,
          oaUserId: source.userId.trim(),
          webhookEventId:
            typeof event.webhookEventId === "string"
              ? event.webhookEventId
              : null,
        }),
      );
    }
  }

  return json({ ok: true, verified: true, eventCount: events.length });
}
