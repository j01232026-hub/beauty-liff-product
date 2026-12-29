"use server";

import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  PLATFORM_SESSION_COOKIE,
  PLATFORM_SESSION_MAX_AGE,
  createPlatformSessionToken,
  getPlatformAccessCode,
  getPlatformSessionSecret,
} from "@/lib/platform-session";

export type PlatformLoginState = { error: string | null };

function safeEqual(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a).digest();
  const hashB = createHash("sha256").update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

export async function loginPlatformAction(
  _prevState: PlatformLoginState,
  formData: FormData,
): Promise<PlatformLoginState> {
  const accessCode = getPlatformAccessCode();
  const secret = getPlatformSessionSecret();
  if (!accessCode || !secret) {
    return { error: "系統尚未完成平台最高管理員設定，請聯絡系統管理員。" };
  }
  const input = formData.get("code");
  if (typeof input !== "string" || input.length === 0) {
    return { error: "請輸入平台管理密碼。" };
  }
  if (!safeEqual(input, accessCode)) {
    return { error: "平台管理密碼不正確，請再試一次。" };
  }
  const cookieStore = await cookies();
  cookieStore.set(
    PLATFORM_SESSION_COOKIE,
    createPlatformSessionToken(secret),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: PLATFORM_SESSION_MAX_AGE,
    },
  );
  redirect("/platform");
}
