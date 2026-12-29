import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  PLATFORM_LOGIN_PATH,
  PLATFORM_SESSION_COOKIE,
  getPlatformSessionSecret,
  verifyPlatformSessionToken,
} from "./platform-session";

export async function isPlatformAuthenticated(): Promise<boolean> {
  const secret = getPlatformSessionSecret();
  if (!secret) return false;
  const cookieStore = await cookies();
  return verifyPlatformSessionToken(
    cookieStore.get(PLATFORM_SESSION_COOKIE)?.value,
    secret,
  );
}

export async function requirePlatform(): Promise<void> {
  if (!(await isPlatformAuthenticated())) {
    redirect(PLATFORM_LOGIN_PATH);
  }
}
