import { connection } from "next/server";
import { enqueueScheduledLineNotifications } from "@/lib/line-queue";
import { processDueNotifications } from "@/lib/notifications";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export const instant = false;

async function handleCronRequest(request: Request) {
  await connection();

  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return Response.json(
      { ok: false, error: "尚未設定 CRON_SECRET。" },
      { status: 500 },
    );
  }

  const authorization = request.headers.get("authorization") ?? "";
  if (authorization !== `Bearer ${secret}`) {
    return Response.json({ ok: false, error: "未授權。" }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return Response.json(
      { ok: false, error: "尚未設定 Supabase 環境變數。" },
      { status: 500 },
    );
  }

  const result = await processDueNotifications(supabase);
  if (!result.ok) {
    return Response.json(result, { status: 500 });
  }
  const lineQueue = await enqueueScheduledLineNotifications(supabase);
  return Response.json({ ...result, lineQueue }, { status: 200 });
}

export async function GET(request: Request) {
  return handleCronRequest(request);
}

export async function POST(request: Request) {
  return handleCronRequest(request);
}
