import { NextResponse } from "next/server";
import { getCurrentCustomer } from "@/lib/customer-session";
import {
  isValidCustomerPhone,
  normalizeCustomerPhone,
} from "@/lib/line-auth-server";
import {
  parseNotifyPrefsInput,
  type NotifyPrefs,
} from "@/lib/notify-prefs";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function hasField(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

// 已登入客人更新自己的手機、Email 與通知偏好（只更新 session 客人本人）
export async function POST(request: Request) {
  const customer = await getCurrentCustomer();
  if (!customer) {
    return NextResponse.json(
      { ok: false, code: "unauthenticated", error: "請先使用 LINE 登入。" },
      { status: 401 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  const hasPhone = hasField(body, "phone");
  const hasEmail = hasField(body, "email");
  const hasPrefs = hasField(body, "notifyPrefs");

  if (!hasPhone && !hasEmail && !hasPrefs) {
    return NextResponse.json(
      { ok: false, code: "empty_update", error: "沒有可更新的資料。" },
      { status: 400 },
    );
  }

  let phone: string | null = null;
  if (hasPhone) {
    phone = normalizeCustomerPhone(String(body.phone ?? ""));
    if (!isValidCustomerPhone(phone)) {
      return NextResponse.json(
        {
          ok: false,
          code: "invalid_phone",
          error: "手機格式不正確，請輸入例如 0912345678。",
        },
        { status: 400 },
      );
    }
  }

  let email: string | null = null;
  if (hasEmail) {
    const rawEmail = String(body.email ?? "").trim();
    email = rawEmail ? rawEmail.toLowerCase() : null;
    if (email && !EMAIL_PATTERN.test(email)) {
      return NextResponse.json(
        { ok: false, code: "invalid_email", error: "Email 格式不正確。" },
        { status: 400 },
      );
    }
  }

  let notifyPrefs: NotifyPrefs | null = null;
  if (hasPrefs) {
    notifyPrefs = parseNotifyPrefsInput(body.notifyPrefs);
    if (!notifyPrefs) {
      return NextResponse.json(
        {
          ok: false,
          code: "invalid_notify_prefs",
          error: "通知偏好格式不正確。",
        },
        { status: 400 },
      );
    }
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json(
      { ok: false, code: "system_error", error: "系統尚未完成設定，請稍後再試。" },
      { status: 503 },
    );
  }

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (hasPhone && phone !== null) patch.phone = phone;
  if (hasEmail) patch.email = email;
  if (hasPrefs && notifyPrefs) patch.notify_prefs = notifyPrefs;

  const { error } = await supabase
    .from("customers")
    .update(patch)
    .eq("id", customer.id)
    .eq("shop_id", customer.shopId);

  if (error) {
    if (error.code === "23505") {
      return NextResponse.json(
        {
          ok: false,
          code: "phone_conflict",
          error: "此手機號碼已有會員資料，請聯絡店家協助合併會員。",
        },
        { status: 409 },
      );
    }
    if (
      error.code === "42703" ||
      error.code === "PGRST204" ||
      error.message.includes("notify_prefs")
    ) {
      return NextResponse.json(
        {
          ok: false,
          code: "notify_prefs_unavailable",
          error: "通知偏好功能尚未完成設定，請先套用資料庫 migration。",
        },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { ok: false, code: "system_error", error: "更新會員資料失敗，請稍後再試。" },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,
    phone: hasPhone ? phone : customer.phone,
    email: hasEmail ? email : customer.email,
    notifyPrefs: hasPrefs && notifyPrefs ? notifyPrefs : customer.notifyPrefs,
  });
}
