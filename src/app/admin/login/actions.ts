"use server";

import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_MAX_AGE,
  createSessionToken,
} from "@/lib/admin-session";
import {
  ADMIN_CONTEXT_COOKIE,
  ADMIN_CONTEXT_MAX_AGE,
  ADMIN_CONTEXT_PATH,
  LEGACY_ADMIN_CONTEXT_COOKIE,
  LEGACY_ADMIN_CONTEXT_PATH,
  createAdminContextToken,
  verifyAdminContextToken,
} from "@/lib/admin-context";
import {
  CUSTOMER_SHOP_COOKIE,
  normalizeShopIdParam,
} from "@/lib/shop-context-cookie";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type LoginState = {
  error: string | null;
};

function safeEqual(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a).digest();
  const hashB = createHash("sha256").update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

export async function loginAction(
  _prevState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const accessCode = process.env.ADMIN_ACCESS_CODE;
  const secret = process.env.ADMIN_SESSION_SECRET;

  if (!accessCode || !secret) {
    return { error: "系統尚未完成管理員設定，請聯絡管理者。" };
  }

  const input = formData.get("code");
  if (typeof input !== "string" || input.length === 0) {
    return { error: "請輸入管理密碼。" };
  }

  if (!safeEqual(input, accessCode)) {
    return { error: "管理密碼不正確，請再試一次。" };
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { error: "系統尚未設定資料庫，請聯絡管理者。" };
  }

  const cookieStore = await cookies();
  const context = verifyAdminContextToken(
    cookieStore.get(ADMIN_CONTEXT_COOKIE)?.value ??
      cookieStore.get(LEGACY_ADMIN_CONTEXT_COOKIE)?.value,
    secret,
  );
  const candidateShopId =
    normalizeShopIdParam(String(formData.get("shopId") ?? "")) ??
    context?.shopId ??
    normalizeShopIdParam(cookieStore.get(CUSTOMER_SHOP_COOKIE)?.value);

  let shopId: string | null = null;
  if (candidateShopId) {
    const { data } = await supabase
      .from("shops")
      .select("id")
      .eq("id", candidateShopId)
      .eq("is_active", true)
      .maybeSingle();
    shopId = (data as { id?: string } | null)?.id ?? null;
    if (!shopId) {
      return { error: "找不到所選店家或店家已停用，請重新選擇。" };
    }
  } else {
    const { data } = await supabase
      .from("shops")
      .select("id")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(2);
    const rows = (data ?? []) as { id: string }[];
    if (rows.length === 1) {
      shopId = rows[0].id;
    } else {
      return { error: "請先選擇要登入的店家。" };
    }
  }

  const secure = process.env.NODE_ENV === "production";
  cookieStore.set(
    ADMIN_SESSION_COOKIE,
    createSessionToken(secret, { shopId, role: "owner", via: "password" }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: ADMIN_SESSION_MAX_AGE,
    },
  );
  // 登入即綁定單一店家 owner context（path=/，/admin 與 /api/admin 都讀得到）
  cookieStore.set(
    ADMIN_CONTEXT_COOKIE,
    createAdminContextToken(secret, {
      shopId,
      mode: "owner",
      edit: true,
    }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: ADMIN_CONTEXT_PATH,
      maxAge: ADMIN_CONTEXT_MAX_AGE,
    },
  );
  cookieStore.set(LEGACY_ADMIN_CONTEXT_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: LEGACY_ADMIN_CONTEXT_PATH,
    maxAge: 0,
  });

  redirect("/admin");
}
