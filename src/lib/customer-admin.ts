import type { CurrentCustomer } from "./customer-session";
import {
  parseStaffPermissions,
  type AdminFeatureKey,
} from "./admin-permissions";
import { getSupabaseAdmin } from "./supabase-admin";

export type CustomerAdminEntry = {
  visible: boolean;
  role: "owner" | "staff" | null;
  staffId: string | null;
  features: AdminFeatureKey[];
  reason:
    | "owner"
    | "staff"
    | "not_logged_in"
    | "line_not_bound"
    | "staff_no_admin_access"
    | "not_admin";
};

// 客人端齒輪顯示與後台入口的唯一判斷：只看「目前店家 shop_id + 目前登入 LINE 客人」。
export async function resolveCustomerAdminEntry(input: {
  shopId: string;
  customer: CurrentCustomer | null;
}): Promise<CustomerAdminEntry> {
  const { shopId, customer } = input;
  if (!customer) {
    return {
      visible: false,
      role: null,
      staffId: null,
      features: [],
      reason: "not_logged_in",
    };
  }
  const lineUserId = (customer.lineUserId ?? "").trim();
  if (!lineUserId) {
    return {
      visible: false,
      role: null,
      staffId: null,
      features: [],
      reason: "line_not_bound",
    };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return {
      visible: false,
      role: null,
      staffId: null,
      features: [],
      reason: "not_admin",
    };
  }

  const [shopRes, shopAdminRes, staffRes] = await Promise.all([
    supabase
      .from("shops")
      .select("owner_line_user_id")
      .eq("id", shopId)
      .maybeSingle(),
    supabase
      .from("shop_admins")
      .select("role")
      .eq("shop_id", shopId)
      .eq("line_user_id", lineUserId)
      .eq("role", "owner")
      .limit(1)
      .maybeSingle(),
    supabase
      .from("staff_members")
      .select("id, is_active, line_user_id, permissions")
      .eq("shop_id", shopId)
      .eq("line_user_id", lineUserId)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle(),
  ]);

  const ownerLineUserId =
    !shopRes.error && shopRes.data
      ? String(
          (shopRes.data as { owner_line_user_id?: string | null })
            .owner_line_user_id ?? "",
        ).trim()
      : "";
  const isShopAdminOwner = !shopAdminRes.error && Boolean(shopAdminRes.data);
  const staffRow =
    !staffRes.error && staffRes.data
      ? (staffRes.data as {
          id: string;
          is_active: boolean;
          line_user_id: string | null;
          permissions: unknown;
        })
      : null;
  const parsed = staffRow
    ? parseStaffPermissions(staffRow.permissions)
    : null;

  if (
    ownerLineUserId === lineUserId ||
    isShopAdminOwner ||
    (parsed?.legacyOwner && staffRow?.is_active)
  ) {
    return {
      visible: true,
      role: "owner",
      staffId: parsed?.legacyOwner && staffRow ? staffRow.id : null,
      features: [],
      reason: "owner",
    };
  }
  if (staffRow) {
    if (parsed?.adminAccess) {
      return {
        visible: true,
        role: "staff",
        staffId: staffRow.id,
        features: parsed.features,
        reason: "staff",
      };
    }
    return {
      visible: false,
      role: null,
      staffId: staffRow.id,
      features: [],
      reason: "staff_no_admin_access",
    };
  }
  return {
    visible: false,
    role: null,
    staffId: null,
    features: [],
    reason: "not_admin",
  };
}
