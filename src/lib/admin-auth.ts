import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  ADMIN_CONTEXT_COOKIE,
  verifyAdminContextToken,
} from "./admin-context";
import {
  ADMIN_SESSION_COOKIE,
  readSessionTokenPayload,
} from "./admin-session";
import { isPlatformAuthenticated } from "./platform-auth";

export type AdminAccess = {
  mode: "owner" | "platform";
  shopId: string | null;
  editable: boolean;
};

export async function getAdminAccess(): Promise<AdminAccess | null> {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret) return null;

  const cookieStore = await cookies();
  const adminPayload = readSessionTokenPayload(
    cookieStore.get(ADMIN_SESSION_COOKIE)?.value,
    secret,
  );
  const context = verifyAdminContextToken(
    cookieStore.get(ADMIN_CONTEXT_COOKIE)?.value,
    secret,
  );

  if (adminPayload) {
    // 自己的店家管理員：預設可直接編輯
    return {
      mode: "owner",
      shopId: context?.mode === "owner" ? context.shopId : (adminPayload.shopId ?? null),
      editable: true,
    };
  }

  if (context?.mode === "platform" && (await isPlatformAuthenticated())) {
    // 平台最高管理員檢視別店後台：預設唯讀，需另外啟用編輯
    return {
      mode: "platform",
      shopId: context.shopId,
      editable: context.edit,
    };
  }

  return null;
}

export async function isAdminAuthenticated(): Promise<boolean> {
  const access = await getAdminAccess();
  if (!access) return false;
  // 平台檢視唯讀時不視為可執行寫入操作的管理員
  return access.mode === "owner" || access.editable;
}

export async function requireAdmin(): Promise<AdminAccess> {
  const access = await getAdminAccess();
  if (!access) {
    redirect("/admin/login");
  }
  return access;
}
