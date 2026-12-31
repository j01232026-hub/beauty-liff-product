"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getShopLineLoginConfigById } from "@/lib/shop-line-config";
import { buildShopLiffAppUrl } from "@/lib/liff-path";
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
  maskLineUserId,
} from "@/lib/platform-onboarding";
import { validateOnboardLink } from "@/lib/onboard-link";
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

export async function activateOnboardingLinkAction(
  _prevState: ActivateKeyState,
  formData: FormData,
): Promise<ActivateKeyState> {
  const user = await getOnboardUser();
  if (!user) return { error: "請先使用 LINE 登入，再完成開通。" };

  const supabase = getSupabaseAdmin();
  if (!supabase) return { error: "系統尚未設定資料庫，請聯絡平台管理員。" };

  const shopId = String(formData.get("shopId") ?? "").trim();
  const rawToken = String(formData.get("token") ?? "").trim();
  const autoComplete = String(formData.get("auto") ?? "") === "1";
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

  const link = await validateOnboardLink(supabase, rawToken, {
    shopParam: shopId,
  });
  if (!link.ok || link.shopId !== shopId) {
    console.warn(
      "[onboard/link]",
      JSON.stringify({
        event: "activate",
        shopId,
        linkKind: link.ok ? link.kind : link.kind ?? null,
        sessionShopId: user.shopId,
        result: link.ok ? "shop_mismatch" : link.code,
      }),
    );
    return {
      error: link.ok
        ? "此開通連結與店家資訊不符，請聯絡平台重新發送開通連結。"
        : link.message,
    };
  }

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
          ? "請先按「加入好友並驗證」，在官方帳號對話框送出已預填的驗證碼；完成後頁面會自動解鎖。"
          : "請先按「加入好友並驗證」加入官方帳號好友；加入後頁面會自動確認並繼續。",
    };
  }
  console.info(
    "[onboard/friend-check]",
    JSON.stringify({
      shopId,
      step: "friend_passed",
      method: friend.method,
      linkedBot: friend.method === "linked_bot",
      following: true,
      autoComplete,
    }),
  );

  const nowIso = new Date().toISOString();
  const { data: consumed, error: consumeError } = await supabase
    .from("shop_activation_keys")
    .update({
      status: "used",
      used_at: nowIso,
      used_by_line_user_id: user.lineUserId,
    })
    .eq("id", link.rowId)
    .eq("shop_id", shopId)
    .eq("status", "issued")
    .select("id")
    .maybeSingle();
  if (consumeError || !consumed) {
    console.warn(
      "[onboard/link]",
      JSON.stringify({
        event: "activate",
        shopId,
        linkRowId: link.rowId,
        linkKind: link.kind,
        result: "used_or_invalid",
      }),
    );
    return {
      error: "此開通連結已失效或已被使用，請聯絡平台重新發送開通連結。",
    };
  }
  console.info(
    "[onboard/link]",
    JSON.stringify({
      event: "activate",
      shopId,
      linkRowId: link.rowId,
      linkKind: link.kind,
      lineUserId: maskLineUserId(user.lineUserId),
      friendMethod: friend.method,
      autoComplete,
      result: "ok",
    }),
  );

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

  const lineConfig = await getShopLineLoginConfigById(shopId);
  const liffAdminUrl =
    lineConfig.enabled && lineConfig.liffId
      ? buildShopLiffAppUrl(
          lineConfig.liffId,
          `/liff/owner?shop=${encodeURIComponent(shopId)}`,
        )
      : "";
  if (!liffAdminUrl) {
    // LIFF 尚未設定時沿用舊流程；設定完成後一律由該店 LIFF 後台建立店主 session。
    try {
      await grantOwnerAdmin(shopId);
    } catch {
      return { error: "系統尚未完成管理員設定，請聯絡平台管理員。" };
    }
    redirect("/admin/setup");
  }

  // server action 執行後 Next 會重新渲染目前頁面；已使用的連結會被判為失效，
  // 因此必須在 action 內直接導向，不能依賴開通頁 client state 接手。
  const cookieStore = await cookies();
  cookieStore.delete(ONBOARD_SESSION_COOKIE);
  const requestHeaders = await headers();
  const inLineClient = /\bLine\//i.test(
    requestHeaders.get("user-agent") ?? "",
  );
  if (inLineClient) {
    console.info(
      "[onboard] redirect to LIFF admin",
      JSON.stringify({
        event: "redirect_liff_admin",
        shopId,
        liffId: lineConfig.liffId,
        targetPath: "/liff/owner",
        result: "ok",
      }),
    );
    redirect(liffAdminUrl);
  }

  // 外部瀏覽器只顯示「在 LINE 開啟後台」大按鈕，不留在瀏覽器填資料。
  console.info(
    "[onboard] redirect to LINE open button",
    JSON.stringify({
      event: "redirect_line_open_button",
      shopId,
      liffId: lineConfig.liffId,
      targetPath: "/onboard/open-line",
      result: "ok",
    }),
  );
  redirect(`/onboard/open-line?shop=${encodeURIComponent(shopId)}`);
}

export async function resumeOwnerAdminAction(formData: FormData): Promise<void> {
  const user = await getOnboardUser();
  const shopId = String(formData.get("shopId") ?? "").trim();
  const rawToken = String(formData.get("token") ?? "").trim();
  const backUrl = rawToken
    ? `/onboard?shop=${encodeURIComponent(shopId)}&token=${encodeURIComponent(rawToken)}`
    : "/onboard";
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
  if (!supabase) redirect(backUrl);

  const { data: shop } = await supabase
    .from("shops")
    .select(
      "id, owner_line_user_id, setup_completed, onboarding_status, line_channel_secret_enc",
    )
    .eq("id", shopId)
    .maybeSingle();
  if (!shop || shop.owner_line_user_id !== user.lineUserId) {
    redirect(backUrl);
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
    redirect(backUrl);
  }
  await grantOwnerAdmin(shopId);
  redirect(shop.setup_completed === false ? "/admin/setup" : "/admin");
}
