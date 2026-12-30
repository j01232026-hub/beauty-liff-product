"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  ONBOARD_SESSION_COOKIE,
  verifyOnboardSessionToken,
  getOnboardSessionSecret,
} from "@/lib/onboard-session";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_MAX_AGE,
  createSessionToken,
} from "@/lib/admin-session";
import {
  ADMIN_CONTEXT_COOKIE,
  ADMIN_CONTEXT_MAX_AGE,
  ADMIN_CONTEXT_PATH,
  createAdminContextToken,
} from "@/lib/admin-context";
import {
  checkOnboardFriendStatus,
  hashActivationKey,
  maskLineUserId,
} from "@/lib/platform-onboarding";
import type { ActivateKeyState } from "@/lib/platform-types";

async function getOnboardUser() {
  const secret = getOnboardSessionSecret();
  if (!secret) return null;
  const cookieStore = await cookies();
  return verifyOnboardSessionToken(
    cookieStore.get(ONBOARD_SESSION_COOKIE)?.value,
    secret,
  );
}

async function grantOwnerAdmin(shopId: string): Promise<void> {
  const adminSecret = process.env.ADMIN_SESSION_SECRET?.trim();
  if (!adminSecret) throw new Error("missing admin secret");
  const cookieStore = await cookies();
  cookieStore.set(
    ADMIN_SESSION_COOKIE,
    createSessionToken(adminSecret, {
      shopId,
      role: "owner",
      via: "onboard",
    }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: ADMIN_SESSION_MAX_AGE,
    },
  );
  cookieStore.set(
    ADMIN_CONTEXT_COOKIE,
    createAdminContextToken(adminSecret, {
      shopId,
      mode: "owner",
      edit: true,
    }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: ADMIN_CONTEXT_PATH,
      maxAge: ADMIN_CONTEXT_MAX_AGE,
    },
  );
  cookieStore.delete(ONBOARD_SESSION_COOKIE);
}

export async function activateOnboardingKeyAction(
  _prevState: ActivateKeyState,
  formData: FormData,
): Promise<ActivateKeyState> {
  const user = await getOnboardUser();
  if (!user) return { error: "請先使用 LINE 登入，再輸入開通金鑰。" };

  const supabase = getSupabaseAdmin();
  if (!supabase) return { error: "系統尚未設定資料庫，請聯絡平台管理員。" };

  const shopId = String(formData.get("shopId") ?? "").trim();
  const rawKey = String(formData.get("key") ?? "").trim();
  if (!shopId) return { error: "缺少店家資訊，請由 Email 中的開通連結重新開啟。" };
  if (user.shopId !== shopId) {
    console.warn(
      "[onboard] activate rejected",
      JSON.stringify({
        sessionShopId: user.shopId,
        targetShopId: shopId,
        reason: "shop_mismatch",
      }),
    );
    return { error: "登入店家與開通店家不符，請由 Email 中的開通連結重新登入。" };
  }
  if (!rawKey) return { error: "請輸入一次性開通金鑰。" };

  const { data: shop, error: shopError } = await supabase
    .from("shops")
    .select(
      "id, name, owner_email, owner_line_user_id, setup_completed, onboarding_status, line_channel_secret_enc",
    )
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shop) {
    return { error: "找不到要開通的店家，請聯絡平台管理員。" };
  }

  // 後端再次驗證已加入官方帳號好友（linked bot 用 friendship/v1/status；無 linked bot 需先傳驗證碼）
  const friend = await checkOnboardFriendStatus(
    supabase,
    {
      id: shopId,
      onboarding_status: shop.onboarding_status,
      line_channel_secret_enc: shop.line_channel_secret_enc,
    },
    user,
  );
  if (!friend.ok) return { error: friend.error };
  if (!friend.following) {
    return {
      error:
        friend.method === "verification_code"
          ? "請先加入官方帳號好友，並在官方帳號聊天室傳送頁面顯示的驗證碼完成確認後，再輸入金鑰。"
          : "請先加入官方帳號好友，完成後再輸入金鑰。",
    };
  }

  const keyHash = hashActivationKey(rawKey);
  const nowIso = new Date().toISOString();
  const { data: keyRow, error: keyError } = await supabase
    .from("shop_activation_keys")
    .select("id, expires_at, status")
    .eq("shop_id", shopId)
    .eq("key_hash", keyHash)
    .eq("status", "issued")
    .gt("expires_at", nowIso)
    .maybeSingle();
  if (keyError) {
    return { error: "驗證金鑰失敗，請稍後再試。" };
  }
  if (!keyRow) {
    const { data: anyKey } = await supabase
      .from("shop_activation_keys")
      .select("status")
      .eq("shop_id", shopId)
      .eq("key_hash", keyHash)
      .maybeSingle();
    if (anyKey?.status === "used") {
      return { error: "這組金鑰已經使用過，請改用 Email 中的登入連結重新登入。" };
    }
    if (anyKey?.status === "revoked" || anyKey?.status === "expired") {
      return { error: "這組金鑰已失效，請聯絡平台管理員重新產生。" };
    }
    return { error: "金鑰不正確或已過期，請確認 Email 中的金鑰。" };
  }

  const { data: consumed, error: consumeError } = await supabase
    .from("shop_activation_keys")
    .update({
      status: "used",
      used_at: nowIso,
      used_by_line_user_id: user.lineUserId,
    })
    .eq("id", keyRow.id)
    .eq("shop_id", shopId)
    .eq("status", "issued")
    .select("id")
    .maybeSingle();
  if (consumeError || !consumed) {
    return { error: "金鑰已被使用，請改用 Email 中的登入連結重新登入。" };
  }

  const isRebind = shop.setup_completed !== false;
  const previousOwnerLineUserId = String(shop.owner_line_user_id ?? "").trim();

  // 重新綁定只清理目前店家的舊 owner 綁定（例如早期用錯 Channel 取得的 uid），
  // 絕不動到其他店家的 shop_admins。
  const { data: removedOwners, error: cleanupOwnerError } = await supabase
    .from("shop_admins")
    .delete()
    .eq("shop_id", shopId)
    .eq("role", "owner")
    .neq("line_user_id", user.lineUserId)
    .select("id");
  if (cleanupOwnerError) {
    console.warn(
      "[onboard] owner rebind cleanup failed",
      JSON.stringify({
        shopId,
        previousOwnerLineUserId: maskLineUserId(previousOwnerLineUserId),
        newOwnerLineUserId: maskLineUserId(user.lineUserId),
        code: cleanupOwnerError.code,
      }),
    );
    return { error: "更新店主 LINE 綁定失敗，請再試一次。" };
  }

  const updatePayload: Record<string, unknown> = {
    owner_line_user_id: user.lineUserId,
    owner_line_name: user.displayName,
    owner_email: shop.owner_email,
    updated_at: nowIso,
  };
  if (!isRebind) {
    updatePayload.onboarding_status = "key_verified";
  }
  const { error: updateShopError } = await supabase
    .from("shops")
    .update(updatePayload)
    .eq("id", shopId);
  if (updateShopError) {
    return { error: "更新店家開通狀態失敗，請再試一次。" };
  }

  const { error: upsertAdminError } = await supabase.from("shop_admins").upsert(
    {
      shop_id: shopId,
      line_user_id: user.lineUserId,
      display_name: user.displayName,
      email: shop.owner_email ?? null,
      role: "owner",
      last_login_at: nowIso,
      updated_at: nowIso,
    },
    { onConflict: "shop_id,line_user_id" },
  );
  if (upsertAdminError) {
    console.warn(
      "[onboard] owner admin upsert failed",
      JSON.stringify({
        shopId,
        newOwnerLineUserId: maskLineUserId(user.lineUserId),
        code: upsertAdminError.code,
      }),
    );
    return { error: "更新店主管理員綁定失敗，請再試一次。" };
  }

  console.info(
    "[onboard] owner line binding",
    JSON.stringify({
      event: isRebind ? "rebind" : "activate",
      shopId,
      previousOwnerLineUserId: maskLineUserId(previousOwnerLineUserId),
      newOwnerLineUserId: maskLineUserId(user.lineUserId),
      removedOldOwnerRows: removedOwners?.length ?? 0,
      result: "ok",
    }),
  );

  try {
    await grantOwnerAdmin(shopId);
  } catch {
    return { error: "系統尚未完成管理員設定，請聯絡平台管理員。" };
  }

  redirect(shop.setup_completed === false ? "/admin/setup" : "/admin");
}

export async function resumeOwnerAdminAction(formData: FormData): Promise<void> {
  const user = await getOnboardUser();
  const shopId = String(formData.get("shopId") ?? "").trim();
  if (!user || !shopId) redirect("/onboard");
  if (user.shopId !== shopId) {
    console.warn(
      "[onboard] resume rejected",
      JSON.stringify({
        sessionShopId: user.shopId,
        targetShopId: shopId,
        reason: "shop_mismatch",
      }),
    );
    redirect("/onboard");
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) redirect(`/onboard?shop=${encodeURIComponent(shopId)}`);

  const { data: shop } = await supabase
    .from("shops")
    .select(
      "id, owner_line_user_id, setup_completed, onboarding_status, line_channel_secret_enc",
    )
    .eq("id", shopId)
    .maybeSingle();
  if (!shop || shop.owner_line_user_id !== user.lineUserId) {
    redirect(`/onboard?shop=${encodeURIComponent(shopId)}`);
  }
  const friend = await checkOnboardFriendStatus(
    supabase,
    {
      id: shopId,
      onboarding_status: shop.onboarding_status,
      line_channel_secret_enc: shop.line_channel_secret_enc,
    },
    user,
  );
  if (!friend.ok || !friend.following) {
    redirect(`/onboard?shop=${encodeURIComponent(shopId)}`);
  }
  await grantOwnerAdmin(shopId);
  redirect(shop.setup_completed === false ? "/admin/setup" : "/admin");
}
