import { randomUUID } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { getAdminAccess } from "@/lib/admin-auth";
import { getAdminShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

function json(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: NO_STORE_HEADERS });
}

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

function logInfo(requestId: string, payload: Record<string, unknown>) {
  console.info("[admin/setup]", JSON.stringify({ requestId, ...payload }));
}

function logError(requestId: string, payload: Record<string, unknown>, error?: unknown) {
  const detail =
    error instanceof Error
      ? {
          name: error.name,
          message: error.message,
          stack: error.stack,
        }
      : error;
  console.error(
    "[admin/setup]",
    JSON.stringify({ requestId, ...payload, error: detail }),
  );
}

export async function POST(request: Request) {
  const requestId = randomUUID();
  const startedAt = Date.now();
  try {
    logInfo(requestId, { step: "request_received" });

    const contentType = request.headers.get("content-type") ?? "";
    if (
      !contentType.includes("multipart/form-data") &&
      !contentType.includes("application/x-www-form-urlencoded")
    ) {
      return json({ error: "請求格式不正確，請重新整理頁面再試。" }, 400);
    }

    const formData = await request.formData();

    const access = await getAdminAccess();
    if (!access) {
      logInfo(requestId, { step: "unauthorized" });
      return json(
        { error: "登入已逾時，請重新登入後再試。", redirectTo: "/admin/login" },
        401,
      );
    }
    if (access.mode !== "owner" && !access.editable) {
      return json({ error: "目前為平台唯讀檢視，無法修改店鋪開通資料。" }, 403);
    }

    // 一律使用已驗證的後台店家；找不到時回錯，不回退公開預設店家。
    const settings = await getAdminShopSettings();
    const shopId = access.shopId ?? settings?.id ?? null;
    if (!shopId) {
      logError(requestId, { step: "resolve_shop", accessMode: access.mode });
      return json({ error: "找不到要設定的店家，請由開通連結重新登入。" }, 400);
    }
    logInfo(requestId, {
      step: "authenticated",
      mode: access.mode,
      editable: access.editable,
      shopId,
    });

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      logError(requestId, { step: "supabase_client" });
      return json({ error: "系統尚未設定資料庫，請聯絡平台管理員。" }, 500);
    }

    const name = text(formData, "name");
    if (!name) return json({ error: "請輸入店家名稱。" }, 400);

    const nameEn = text(formData, "name_en");
    const phone = text(formData, "phone");
    if (!phone) return json({ error: "請輸入店家電話。" }, 400);
    const address = text(formData, "address");
    if (!address) return json({ error: "請輸入店家地址。" }, 400);

    const openTime = text(formData, "open_time");
    const closeTime = text(formData, "close_time");
    if (!openTime || !closeTime) {
      return json({ error: "請填寫開始與結束營業時間。" }, 400);
    }
    if (!TIME_PATTERN.test(openTime) || !TIME_PATTERN.test(closeTime)) {
      return json({ error: "營業時間格式需為 HH:MM。" }, 400);
    }
    if (openTime >= closeTime) {
      return json({ error: "結束營業時間需晚於開始營業時間。" }, 400);
    }

    const contactEmail = text(formData, "contact_email");
    if (contactEmail && !EMAIL_PATTERN.test(contactEmail)) {
      return json({ error: "聯絡 Email 格式不正確。" }, 400);
    }

    const closedWeekdays = Array.from(
      new Set(
        formData
          .getAll("closed_weekdays")
          .map((value) => Number(String(value)))
          .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
      ),
    ).sort((a, b) => a - b);

    const { data: existing, error: loadError } = await supabase
      .from("shops")
      .select("setup_completed, onboarded_at")
      .eq("id", shopId)
      .maybeSingle();
    if (loadError || !existing) {
      logError(requestId, { step: "load_shop", shopId, code: loadError?.code }, loadError);
      return json({ error: "找不到店家資料，請確認資料庫連線。" }, 500);
    }
    const wasOnboarding = existing.setup_completed === false;

    const nowIso = new Date().toISOString();
    const { error: updateError } = await supabase
      .from("shops")
      .update({
        name,
        name_en: nameEn || null,
        phone,
        address,
        open_time: openTime,
        close_time: closeTime,
        closed_weekdays: closedWeekdays,
        contact_email: contactEmail || null,
        ...(wasOnboarding
          ? {
              setup_completed: true,
              onboarding_status: "active",
              is_active: true,
              onboarded_at: existing.onboarded_at ?? nowIso,
            }
          : {}),
        updated_at: nowIso,
      })
      .eq("id", shopId);

    if (updateError) {
      const message = updateError.message ?? "";
      const missingColumn =
        updateError.code === "42703" ||
        updateError.code === "PGRST204" ||
        /column .* does not exist|could not find the .* column/i.test(message);
      logError(
        requestId,
        { step: "update_shop", shopId, code: updateError.code, missingColumn },
        updateError,
      );
      return json(
        {
          error: missingColumn
            ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
            : "儲存開通資料失敗，請稍後再試。",
          requestId,
        },
        500,
      );
    }

    try {
      revalidateTag("shop-settings", { expire: 0 });
      revalidateTag(`shop-settings:${shopId}`, { expire: 0 });
      revalidatePath("/admin/setup");
      revalidatePath("/admin");
      revalidatePath("/");
    } catch (cacheError) {
      logError(requestId, { step: "cache_invalidation", shopId }, cacheError);
    }

    const inLineClient = /\bLine\//i.test(
      request.headers.get("user-agent") ?? "",
    );
    const redirectTo = wasOnboarding
      ? inLineClient
        ? "/admin/settings?onboarding=1"
        : "/admin"
      : `/admin/setup?${new URLSearchParams({
          type: "success",
          notice: "已儲存店鋪開通資料。",
          t: String(Date.now()),
        }).toString()}`;

    logInfo(requestId, {
      step: "success",
      shopId,
      wasOnboarding,
      inLineClient,
      redirectTo,
      elapsedMs: Date.now() - startedAt,
    });
    return json({ ok: true, redirectTo, requestId });
  } catch (error) {
    logError(requestId, { step: "unhandled", elapsedMs: Date.now() - startedAt }, error);
    return json(
      {
        error: "伺服器暫時異常，資料尚未儲存，請再試一次。",
        requestId,
      },
      500,
    );
  }
}
