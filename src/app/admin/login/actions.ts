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
  ADMIN_CONTEXT_PATH,
} from "@/lib/admin-context";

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

  const cookieStore = await cookies();
  cookieStore.set(ADMIN_SESSION_COOKIE, createSessionToken(secret), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ADMIN_SESSION_MAX_AGE,
  });
  // 清除殘留的平台檢視別店 context，單店管理員一律回到自己的店家
  cookieStore.delete({ name: ADMIN_CONTEXT_COOKIE, path: ADMIN_CONTEXT_PATH });

  redirect("/admin");
}
