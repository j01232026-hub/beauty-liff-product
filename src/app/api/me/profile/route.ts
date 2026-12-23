import { NextResponse } from "next/server";
import { getCurrentCustomer } from "@/lib/customer-session";
import {
  isValidCustomerPhone,
  normalizeCustomerPhone,
} from "@/lib/line-auth-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 已登入客人更新自己的手機與 Email（只更新 session 客人本人）
export async function POST(request: Request) {
  const customer = await getCurrentCustomer();
  if (!customer) {
    return NextResponse.json(
      { ok: false, code: "unauthenticated", error: "請先使用 LINE 登入。" },
      { status: 401 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    phone?: unknown;
    email?: unknown;
  };
  const phone = normalizeCustomerPhone(String(body.phone ?? ""));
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

  const rawEmail = String(body.email ?? "").trim();
  const email = rawEmail ? rawEmail.toLowerCase() : null;
  if (email && !EMAIL_PATTERN.test(email)) {
    return NextResponse.json(
      { ok: false, code: "invalid_email", error: "Email 格式不正確。" },
      { status: 400 },
    );
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json(
      { ok: false, code: "system_error", error: "系統尚未完成設定，請稍後再試。" },
      { status: 503 },
    );
  }

  const { error } = await supabase
    .from("customers")
    .update({ phone, email, updated_at: new Date().toISOString() })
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
    return NextResponse.json(
      { ok: false, code: "system_error", error: "更新會員資料失敗，請稍後再試。" },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true, phone, email });
}
