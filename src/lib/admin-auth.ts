import { cookies, headers } from "next/headers";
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
import {
  adminFeatureForPath,
  parseStaffPermissions,
  type AdminFeatureKey,
} from "./admin-permissions";
import {
  CUSTOMER_SESSION_COOKIE,
  getCustomerSessionSecret,
  verifyToken,
  type CustomerSessionPayload,
} from "./customer-session";
import { isPlatformAuthenticated } from "./platform-auth";
import { REQUEST_PATH_HEADER } from "./platform-route";
import {
  CUSTOMER_SHOP_COOKIE,
  normalizeShopIdParam,
} from "./shop-context-cookie";
import { getSupabaseAdmin } from "./supabase-admin";

export type AdminAccess = {
  mode: "owner" | "platform";
  role: "owner" | "staff" | "platform";
  shopId: string | null;
  editable: boolean;
  staffId: string | null;
  customerId: string | null;
  features: AdminFeatureKey[] | null;
};

function logAdminAccessRejected(payload: Record<string, unknown>) {
  console.warn(
    "[admin-access] rejected",
    JSON.stringify({ event: "rejected", ...payload }),
  );
}

function verifyLineAdminBinding(
  cookieStore: Awaited<ReturnType<typeof cookies>>,
  shopId: string,
  customerId: string | null | undefined,
): boolean {
  if (!customerId) return false;
  const shopCookie = normalizeShopIdParam(
    cookieStore.get(CUSTOMER_SHOP_COOKIE)?.value,
  );
  if (shopCookie !== shopId) return false;
  const secret = getCustomerSessionSecret();
  if (!secret) return false;
  const payload = verifyToken<CustomerSessionPayload>(
    cookieStore.get(CUSTOMER_SESSION_COOKIE)?.value,
    secret,
  );
  return Boolean(
    payload &&
      payload.typ === "customer" &&
      payload.sid === shopId &&
      payload.cid === customerId,
  );
}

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

  let pathname: string | null = null;
  try {
    pathname = (await headers()).get(REQUEST_PATH_HEADER);
  } catch {
    pathname = null;
  }
  const feature = adminFeatureForPath(pathname);

  // 平台最高管理員檢視別店後台優先於可能殘留的舊 owner／staff session，
  // 避免平台檢視被舊 session 蓋成 owner 而失去唯讀限制或讀到錯店家。
  if (context?.mode === "platform" && (await isPlatformAuthenticated())) {
    return {
      mode: "platform",
      role: "platform",
      shopId: context.shopId,
      editable: context.edit,
      staffId: null,
      customerId: null,
      features: null,
    };
  }

  if (!adminPayload) return null;

  const sessionRole = adminPayload.role ?? "owner";
  const sessionShopId = adminPayload.shopId ?? null;

  if (sessionRole === "staff") {
    if (!sessionShopId || !adminPayload.staffId) {
      logAdminAccessRejected({
        role: "staff",
        shopId: sessionShopId,
        staffId: adminPayload.staffId ?? null,
        pathname,
        reason: "missing_shop_or_staff",
      });
      return null;
    }
    // 舊的別店 owner context 不可覆蓋 staff session 的店家
    if (
      context &&
      (context.mode !== "owner" || context.shopId !== sessionShopId)
    ) {
      logAdminAccessRejected({
        role: "staff",
        shopId: sessionShopId,
        staffId: adminPayload.staffId,
        contextShopId: context.shopId,
        pathname,
        reason: "context_shop_mismatch",
      });
      return null;
    }
    // 切換到其他店家後，原店 staff 後台 session 立即不可沿用
    if (
      adminPayload.via === "line" &&
      !verifyLineAdminBinding(
        cookieStore,
        sessionShopId,
        adminPayload.customerId,
      )
    ) {
      logAdminAccessRejected({
        role: "staff",
        shopId: sessionShopId,
        staffId: adminPayload.staffId,
        pathname,
        reason: "line_session_or_shop_mismatch",
      });
      return null;
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) return null;
    const { data: staff, error } = await supabase
      .from("staff_members")
      .select("id, shop_id, line_user_id, is_active, permissions")
      .eq("id", adminPayload.staffId)
      .eq("shop_id", sessionShopId)
      .maybeSingle();
    if (error || !staff) {
      logAdminAccessRejected({
        role: "staff",
        shopId: sessionShopId,
        staffId: adminPayload.staffId,
        pathname,
        reason: "staff_not_found",
      });
      return null;
    }
    const staffRow = staff as {
      id: string;
      shop_id: string;
      line_user_id: string | null;
      is_active: boolean;
      permissions: unknown;
    };
    const parsed = parseStaffPermissions(staffRow.permissions);
    if (!staffRow.is_active || !parsed.adminAccess) {
      logAdminAccessRejected({
        role: "staff",
        shopId: sessionShopId,
        staffId: adminPayload.staffId,
        pathname,
        reason: !staffRow.is_active ? "staff_inactive" : "admin_access_revoked",
      });
      return null;
    }
    if (
      adminPayload.customerId &&
      parsed.customerId &&
      parsed.customerId !== adminPayload.customerId
    ) {
      logAdminAccessRejected({
        role: "staff",
        shopId: sessionShopId,
        staffId: adminPayload.staffId,
        pathname,
        reason: "customer_link_mismatch",
      });
      return null;
    }
    if (
      feature !== null &&
      (feature === "restricted" || !parsed.features.includes(feature))
    ) {
      logAdminAccessRejected({
        role: "staff",
        shopId: sessionShopId,
        staffId: adminPayload.staffId,
        pathname,
        feature,
        reason: "feature_not_granted",
      });
      return null;
    }
    return {
      mode: "owner",
      role: "staff",
      shopId: sessionShopId,
      editable: true,
      staffId: staffRow.id,
      customerId: adminPayload.customerId ?? parsed.customerId ?? null,
      features: parsed.features,
    };
  }

  // 自己的店家管理員（密碼／開通／LINE 齒輪）：預設可直接編輯；
  // shopId 只接受已簽章的 owner context 或 session 內綁定的店家，絕不回退公開預設店家。
  const viaLine = adminPayload.via === "line";
  const shopId = viaLine
    ? sessionShopId
    : context?.mode === "owner"
      ? context.shopId
      : sessionShopId;
  if (!shopId) {
    logAdminAccessRejected({
      role: "owner",
      shopId: null,
      pathname,
      reason: "missing_shop",
    });
    return null;
  }
  if (viaLine) {
    if (
      context &&
      context.mode === "owner" &&
      context.shopId !== sessionShopId
    ) {
      logAdminAccessRejected({
        role: "owner",
        shopId,
        pathname,
        reason: "context_shop_mismatch",
      });
      return null;
    }
    if (
      !verifyLineAdminBinding(cookieStore, shopId, adminPayload.customerId)
    ) {
      logAdminAccessRejected({
        role: "owner",
        shopId,
        pathname,
        reason: "line_session_or_shop_mismatch",
      });
      return null;
    }
  }
  return {
    mode: "owner",
    role: "owner",
    shopId,
    editable: true,
    staffId: null,
    customerId: adminPayload.customerId ?? null,
    features: null,
  };
}

export function isOwnerAdminAccess(access: AdminAccess): boolean {
  return access.mode === "platform"
    ? access.editable
    : access.role === "owner";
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
    redirect("/api/admin/session-expired?next=/admin/login");
  }
  return access;
}
