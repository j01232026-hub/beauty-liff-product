import { decryptSecret } from "@/lib/secret-crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { verifyLineWebhookSignature } from "@/lib/line-webhook";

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
    .select("id, line_channel_secret_enc")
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

  const channelSecret = decryptSecret(
    (shop as { line_channel_secret_enc?: string | null }).line_channel_secret_enc,
  );
  if (!channelSecret) {
    console.error(
      "[line/webhook]",
      JSON.stringify({
        shopId,
        step: "verify_signature",
        error: "channel_secret_missing_or_undecryptable",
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
  const events = rawEvents
    .filter((item): item is LineWebhookEvent => Boolean(item && typeof item === "object"))
    .map(summarizeEvent);

  // 先只驗簽章並記錄事件（structured log 進 Vercel Runtime Logs），不自動回覆客服訊息。
  console.info(
    "[line/webhook]",
    JSON.stringify({
      shopId,
      step: "event_received",
      verified: true,
      eventCount: events.length,
      events,
    }),
  );

  return json({ ok: true, verified: true, eventCount: events.length });
}
