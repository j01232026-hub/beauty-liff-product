import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  ADMIN_CONTEXT_COOKIE,
  LEGACY_ADMIN_CONTEXT_COOKIE,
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
    cookieStore.get(ADMIN_CONTEXT_COOKIE)?.value ??
      cookieStore.get(LEGACY_ADMIN_CONTEXT_COOKIE)?.value,
    secret,
  );

  // 平台最高管理員檢視別店後台優先於可能殘留的舊 owner session，
  // 避免平台檢視被舊 session 蓋成 owner 而失去唯讀限制或讀到錯店家。
  if (context?.mode === "platform" && (await isPlatformAuthenticated())) {
    return {
      mode: "platform",
      shopId: context.shopId,
      editable: context.edit,
    };
  }

  if (adminPayload) {
    // 自己的店家管理員：預設可直接編輯；shopId 只接受已簽章的 owner context
    // 或 session 內綁定的店家，絕不回退公開預設店家。
    const shopId =
      context?.mode === "owner" ? context.shopId : (adminPayload.shopId ?? null);
    return {
      mode: "owner",
      shopId,
      editable: true,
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
