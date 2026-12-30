"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath, updateTag } from "next/cache";
import { isPlatformAuthenticated } from "@/lib/platform-auth";
import {
  PLATFORM_LOGIN_PATH,
  PLATFORM_SESSION_COOKIE,
} from "@/lib/platform-session";
import { ADMIN_CONTEXT_COOKIE, ADMIN_CONTEXT_PATH } from "@/lib/admin-context";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { encryptSecret } from "@/lib/secret-crypto";
import { applyShopWebhook } from "@/lib/line-webhook-setup";
import { applyBuiltinRichMenuToShop } from "@/lib/shop-rich-menu";
import {
  buildOnboardUrl,
  isValidEmail,
  isValidLiffId,
  isValidLineOaIdInput,
  maskLineUserId,
  normalizeLineOaId,
  sendActivationEmail,
  sendOwnerRebindEmail,
} from "@/lib/platform-onboarding";
import {
  createOnboardLink,
  hashOnboardLinkToken,
  validateOnboardLink,
} from "@/lib/onboard-link";
import { getShopLineLoginConfigById } from "@/lib/shop-line-config";
import type {
  OnboardingFormState,
  OnboardingSendEmailResult,
  PlatformRegenerateKeyState,
  PlatformShopResult,
  PlatformWebhookSetupResult,
} from "@/lib/platform-types";

const INITIAL_STATE: OnboardingFormState = {
  ok: false,
  error: null,
  result: null,
};

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function isMissingColumnError(error: { code?: string; message?: string } | null) {
  const message = error?.message ?? "";
  return (
    error?.code === "42703" ||
    error?.code === "PGRST204" ||
    /column .* does not exist|could not find the .* column|schema cache/i.test(
      message,
    )
  );
}

async function resolveBaseUrl(): Promise<string> {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.APP_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const headerStore = await headers();
  const host =
    headerStore.get("x-forwarded-host") || headerStore.get("host") || "";
  const proto =
    headerStore.get("x-forwarded-proto") ||
    (host.startsWith("localhost") || host.startsWith("127.0.0.1")
      ? "http"
      : "https");
  return host ? `${proto}://${host}` : "http://localhost:3000";
}

export async function platformLogoutAction(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(PLATFORM_SESSION_COOKIE);
  cookieStore.set(ADMIN_CONTEXT_COOKIE, "", {
    path: ADMIN_CONTEXT_PATH,
    maxAge: 0,
  });
  redirect(PLATFORM_LOGIN_PATH);
}

export async function createShopOnboardingAction(
  _prevState: OnboardingFormState,
  formData: FormData,
): Promise<OnboardingFormState> {
  if (!(await isPlatformAuthenticated())) {
    return { ...INITIAL_STATE, error: "平台登入已失效，請重新登入平台。" };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ...INITIAL_STATE, error: "尚未設定 Supabase 環境變數，無法開通店家。" };
  }

  const shopName = text(formData, "shop_name");
  const recipientEmail = text(formData, "recipient_email");
  const rawOaId = text(formData, "line_oa_id");
  const lineOaId = normalizeLineOaId(rawOaId);
  const accessToken = text(formData, "line_messaging_token");
  const channelSecret = text(formData, "line_channel_secret");
  const liffId = text(formData, "line_liff_id");

  if (!shopName) return { ...INITIAL_STATE, error: "請輸入店家名稱。" };
  if (shopName.length > 80) {
    return { ...INITIAL_STATE, error: "店家名稱請勿超過 80 個字。" };
  }
  if (!isValidEmail(recipientEmail)) {
    return { ...INITIAL_STATE, error: "請輸入正確的收件 Email。" };
  }
  if (!isValidLineOaIdInput(lineOaId)) {
    return {
      ...INITIAL_STATE,
      error: "LINE 官方帳號 ID 需以 @ 開頭，例如 @nuna_beauty。",
    };
  }
  if (!accessToken) {
    return { ...INITIAL_STATE, error: "請輸入 LINE Channel Access Token。" };
  }
  if (!channelSecret) {
    return { ...INITIAL_STATE, error: "請輸入 LINE Channel Secret。" };
  }
  if (!isValidLiffId(liffId)) {
    return {
      ...INITIAL_STATE,
      error: "LIFF ID 格式不正確，例如 1234567890-abcdefgh。",
    };
  }

  let tokenEnc: string;
  let secretEnc: string;
  let liffIdEnc: string;
  try {
    tokenEnc = encryptSecret(accessToken);
    secretEnc = encryptSecret(channelSecret);
    liffIdEnc = encryptSecret(liffId);
  } catch {
    return {
      ...INITIAL_STATE,
      error: "系統尚未設定伺服器加密金鑰，無法加密 LINE 憑證。",
    };
  }

  const slug = `shop-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;

  const { data: shop, error: shopError } = await supabase
    .from("shops")
    .insert({
      name: shopName,
      slug,
      line_oa_id: lineOaId,
      line_messaging_token_enc: tokenEnc,
      line_channel_secret_enc: secretEnc,
      line_liff_id_enc: liffIdEnc,
      owner_email: recipientEmail,
      contact_email: recipientEmail,
      setup_completed: false,
      onboarding_status: "pending_profile",
      is_active: false,
      topup_plans: [],
    })
    .select("id")
    .single();

  if (shopError || !shop) {
    return {
      ...INITIAL_STATE,
      error: isMissingColumnError(shopError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "建立店家失敗，請稍後再試。",
    };
  }
  const shopId = String(shop.id);

  let link: ReturnType<typeof createOnboardLink>;
  try {
    link = createOnboardLink({ shopId, kind: "activation" });
  } catch {
    await supabase.from("shops").delete().eq("id", shopId);
    return {
      ...INITIAL_STATE,
      error: "系統尚未設定開通連結簽章金鑰，請聯絡平台管理員。",
    };
  }

  const { error: keyError } = await supabase
    .from("shop_activation_keys")
    .insert({
      shop_id: shopId,
      key_hash: hashOnboardLinkToken(link.token),
      recipient_email: recipientEmail,
      status: "issued",
      expires_at: link.expiresAtIso,
      created_by: "platform_admin",
    });

  if (keyError) {
    await supabase.from("shops").delete().eq("id", shopId);
    return {
      ...INITIAL_STATE,
      error: isMissingColumnError(keyError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "產生專屬開通連結失敗，請稍後再試。",
    };
  }

  // 自動用該店 Channel Access Token 呼叫 LINE API 設定 Webhook URL 並啟用 Use webhook；
  // 失敗不阻擋開通，平台卡片會顯示原因並提供一鍵補設／重試。
  const webhookSetup = await applyShopWebhook(shopId, tokenEnc);

  // 平台開通完成：依店家配色自動上傳對應內建圖文選單（用剛存好的 Token，
  // 七區座標固定）；失敗不阻擋開通，平台 LINE 連線頁仍可手動上傳。
  const richMenuSetup = await applyBuiltinRichMenuToShop(supabase, shopId, {
    reason: "platform_onboarding",
    tokenOverride: accessToken,
    oaIdOverride: lineOaId,
    liffIdOverride: liffId,
    shopNameOverride: shopName,
    respectCustom: false,
  });

  const baseUrl = await resolveBaseUrl();
  const loginUrl = buildOnboardUrl(baseUrl, shopId, link.token);

  revalidatePath("/platform");
  console.info(
    "[platform/onboarding]",
    JSON.stringify({
      action: "create_shop",
      shopId,
      lineOaId,
      linkKind: link.kind,
      linkExpiresAt: link.expiresAtIso,
      webhookState: webhookSetup.status.state,
      webhookActive: webhookSetup.status.active,
      webhookEndpoint: webhookSetup.status.endpoint,
      emailStatus: "pending",
      result: "ok",
    }),
  );

  return {
    ok: true,
    error: null,
    result: {
      shopId,
      shopName,
      recipientEmail,
      linkToken: link.token,
      loginUrl,
      emailStatus: "pending",
      emailDetail: "",
      lineOaId,
      webhookStatus: webhookSetup.status,
      richMenuStatus: richMenuSetup.ok
        ? {
            ok: true,
            palette: richMenuSetup.palette,
            paletteLabel: richMenuSetup.paletteLabel,
            richMenuId: richMenuSetup.richMenuId,
            error: null,
          }
        : {
            ok: false,
            palette: richMenuSetup.palette,
            paletteLabel: richMenuSetup.paletteLabel,
            richMenuId: null,
            error: richMenuSetup.error,
          },
    },
  };
}

/** 開通完成頁：Webhook 確認完成後，才由「發送開通信」按鈕寄出專屬開通連結（郵件不含金鑰） */
export async function sendOnboardingActivationEmailAction(
  formData: FormData,
): Promise<OnboardingSendEmailResult> {
  if (!(await isPlatformAuthenticated())) {
    return {
      ok: false,
      error: "平台登入已失效，請重新登入平台。",
      emailStatus: null,
      emailDetail: "",
      recipientEmail: "",
    };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return {
      ok: false,
      error: "尚未設定 Supabase 環境變數，無法寄出開通信。",
      emailStatus: null,
      emailDetail: "",
      recipientEmail: "",
    };
  }
  const shopId = text(formData, "shopId");
  const token = text(formData, "token");
  if (!shopId || !token) {
    return {
      ok: false,
      error: "缺少開通店家或專屬連結資訊，請重新整理後再試。",
      emailStatus: null,
      emailDetail: "",
      recipientEmail: "",
    };
  }
  const link = await validateOnboardLink(supabase, token, {
    shopParam: shopId,
  });
  if (!link.ok || link.shopId !== shopId) {
    return {
      ok: false,
      error: link.ok
        ? "此開通連結與店家資訊不符，無法寄出開通信。"
        : link.message,
      emailStatus: null,
      emailDetail: "",
      recipientEmail: "",
    };
  }

  const { data: shopData, error: shopError } = await supabase
    .from("shops")
    .select("id, name, owner_email, contact_email")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shopData) {
    return {
      ok: false,
      error: isMissingColumnError(shopError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "找不到要寄送開通信的店家，請重新整理後再試。",
      emailStatus: null,
      emailDetail: "",
      recipientEmail: "",
    };
  }
  const shop = shopData as {
    id: string;
    name: string | null;
    owner_email: string | null;
    contact_email: string | null;
  };
  const shopName = String(shop.name ?? "").trim() || "未命名店家";
  const recipientEmail = (shop.owner_email || shop.contact_email || "").trim();
  if (!isValidEmail(recipientEmail)) {
    return {
      ok: false,
      error: "此店家尚未設定有效的收件 Email，請先按「編輯店家」更新。",
      emailStatus: null,
      emailDetail: "",
      recipientEmail: recipientEmail,
    };
  }

  const baseUrl = await resolveBaseUrl();
  const loginUrl = buildOnboardUrl(baseUrl, shopId, token);
  const emailResult = await sendActivationEmail({
    to: recipientEmail,
    shopName,
    loginUrl,
  });
  revalidatePath("/platform");
  console.info(
    "[platform/onboarding]",
    JSON.stringify({
      action: "send_activation_email",
      shopId,
      linkRowId: link.rowId,
      linkKind: link.kind,
      recipientEmail,
      emailStatus: emailResult.status,
      result: emailResult.status === "sent" ? "ok" : "not_sent",
    }),
  );

  return {
    ok: emailResult.status === "sent",
    error:
      emailResult.status === "failed"
        ? emailResult.error
        : emailResult.status === "skipped"
          ? emailResult.reason
          : null,
    emailStatus: emailResult.status,
    emailDetail:
      emailResult.status === "skipped"
        ? emailResult.reason
        : emailResult.status === "failed"
          ? emailResult.error
          : "",
    recipientEmail,
  };
}

export async function setupShopWebhookAction(
  formData: FormData,
): Promise<PlatformWebhookSetupResult> {
  if (!(await isPlatformAuthenticated())) {
    return {
      ok: false,
      error: "平台登入已失效，請重新登入平台。",
      message: null,
      status: {
        state: "error",
        endpoint: null,
        expectedUrl: "",
        active: false,
        reason: "平台登入已失效，請重新登入平台。",
      },
    };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return {
      ok: false,
      error: "尚未設定 Supabase 環境變數，無法設定 Webhook。",
      message: null,
      status: {
        state: "error",
        endpoint: null,
        expectedUrl: "",
        active: false,
        reason: "尚未設定 Supabase 環境變數，無法設定 Webhook。",
      },
    };
  }
  const shopId = text(formData, "shopId");
  if (!shopId) {
    const reason = "找不到要設定 Webhook 的商店。";
    return {
      ok: false,
      error: reason,
      message: null,
      status: {
        state: "error",
        endpoint: null,
        expectedUrl: "",
        active: false,
        reason,
      },
    };
  }
  const { data: shopData, error: shopError } = await supabase
    .from("shops")
    .select("id, line_messaging_token_enc")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shopData) {
    const reason = "找不到要設定 Webhook 的商店，請重新整理後再試。";
    return {
      ok: false,
      error: reason,
      message: null,
      status: {
        state: "error",
        endpoint: null,
        expectedUrl: "",
        active: false,
        reason,
      },
    };
  }
  const result = await applyShopWebhook(
    shopId,
    (shopData as { line_messaging_token_enc?: string | null })
      .line_messaging_token_enc,
  );
  revalidatePath("/platform");
  return result;
}

export async function updateShopDetailsAction(
  formData: FormData,
): Promise<PlatformShopResult> {
  if (!(await isPlatformAuthenticated())) {
    return {
      ok: false,
      error: "平台登入已失效，請重新登入平台。",
      message: null,
    };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數，無法更新商店。", message: null };
  }

  const shopId = text(formData, "shopId");
  const shopName = text(formData, "shop_name");
  const recipientEmail = text(formData, "owner_email");
  const statusValue = text(formData, "status");
  if (!shopId) {
    return { ok: false, error: "找不到要編輯的商店。", message: null };
  }
  if (!shopName) {
    return { ok: false, error: "請輸入店名。", message: null };
  }
  if (shopName.length > 80) {
    return { ok: false, error: "店名請勿超過 80 個字。", message: null };
  }
  if (!isValidEmail(recipientEmail)) {
    return { ok: false, error: "請輸入正確的收件 Email。", message: null };
  }
  if (statusValue !== "active" && statusValue !== "disabled") {
    return { ok: false, error: "狀態設定不正確，請重新選擇。", message: null };
  }
  const active = statusValue === "active";

  const { data: updated, error: updateError } = await supabase
    .from("shops")
    .update({
      name: shopName,
      owner_email: recipientEmail,
      is_active: active,
      updated_at: new Date().toISOString(),
    })
    .eq("id", shopId)
    .select("id")
    .maybeSingle();

  if (updateError) {
    return {
      ok: false,
      error: isMissingColumnError(updateError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "更新商店資料失敗，請稍後再試。",
      message: null,
    };
  }
  if (!updated) {
    return { ok: false, error: "找不到要編輯的商店。", message: null };
  }

  updateTag("shop-settings");
  updateTag(`shop-settings:${shopId}`);
  revalidatePath("/platform");
  revalidatePath("/admin");
  revalidatePath("/");
  return {
    ok: true,
    error: null,
    message: active
      ? "已更新商店資料，商店目前為啟用狀態。"
      : "已更新商店資料，商店已停用（資料保留，前台不啟用）。",
  };
}

export async function regenerateShopKeyAction(
  formData: FormData,
): Promise<PlatformRegenerateKeyState> {
  if (!(await isPlatformAuthenticated())) {
    return {
      ok: false,
      error: "平台登入已失效，請重新登入平台。",
      result: null,
    };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return {
      ok: false,
      error: "尚未設定 Supabase 環境變數，無法重新發送開通信。",
      result: null,
    };
  }
  const shopId = text(formData, "shopId");
  if (!shopId) {
    return { ok: false, error: "找不到要重新發送開通信的商店。", result: null };
  }

  const { data: shopData, error: shopError } = await supabase
    .from("shops")
    .select("id, name, owner_email, contact_email")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shopData) {
    console.warn(
      "[platform/shop] rejected",
      JSON.stringify({
        action: "resend_activation_link",
        shopId,
        reason: shopError ? "query_failed" : "shop_not_found",
      }),
    );
    return {
      ok: false,
      error: isMissingColumnError(shopError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "找不到要重新發送開通信的商店。",
      result: null,
    };
  }
  const shop = shopData as {
    id: string;
    name: string | null;
    owner_email: string | null;
    contact_email: string | null;
  };
  const shopName = String(shop.name ?? "").trim() || "未命名商店";
  const recipientEmail = (shop.owner_email || shop.contact_email || "").trim();
  if (!isValidEmail(recipientEmail)) {
    return {
      ok: false,
      error: "此商店尚未設定有效的收件 Email，請先按「編輯商店」更新收件 Email。",
      result: null,
    };
  }

  const { data: revokedRows, error: revokeError } = await supabase
    .from("shop_activation_keys")
    .update({ status: "revoked" })
    .eq("shop_id", shopId)
    .eq("status", "issued")
    .select("id");
  if (revokeError) {
    return {
      ok: false,
      error: isMissingColumnError(revokeError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "作廢舊開通連結失敗，請稍後再試。",
      result: null,
    };
  }

  let link: ReturnType<typeof createOnboardLink>;
  try {
    link = createOnboardLink({ shopId, kind: "activation" });
  } catch {
    return {
      ok: false,
      error: "系統尚未設定開通連結簽章金鑰，請聯絡平台管理員。",
      result: null,
    };
  }
  const { error: keyError } = await supabase
    .from("shop_activation_keys")
    .insert({
      shop_id: shopId,
      key_hash: hashOnboardLinkToken(link.token),
      recipient_email: recipientEmail,
      status: "issued",
      expires_at: link.expiresAtIso,
      created_by: "platform_admin",
    });
  if (keyError) {
    return {
      ok: false,
      error: isMissingColumnError(keyError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "產生新開通連結失敗，請稍後再試。",
      result: null,
    };
  }

  const baseUrl = await resolveBaseUrl();
  const loginUrl = buildOnboardUrl(baseUrl, shopId, link.token);
  const emailResult = await sendActivationEmail({
    to: recipientEmail,
    shopName,
    loginUrl,
  });
  revalidatePath("/platform");
  console.info(
    "[platform/shop]",
    JSON.stringify({
      action: "resend_activation_link",
      shopId,
      shopName,
      revokedOldLinks: Array.isArray(revokedRows) ? revokedRows.length : 0,
      linkKind: link.kind,
      linkExpiresAt: link.expiresAtIso,
      emailStatus: emailResult.status,
      result: "ok",
    }),
  );

  return {
    ok: true,
    error: null,
    result: {
      shopId,
      shopName,
      recipientEmail,
      linkToken: link.token,
      loginUrl,
      emailStatus: emailResult.status,
      emailDetail:
        emailResult.status === "skipped"
          ? emailResult.reason
          : emailResult.status === "failed"
            ? emailResult.error
            : "",
    },
  };
}

export async function rebindShopOwnerLineAction(
  formData: FormData,
): Promise<PlatformRegenerateKeyState> {
  if (!(await isPlatformAuthenticated())) {
    return {
      ok: false,
      error: "平台登入已失效，請重新登入平台。",
      result: null,
    };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return {
      ok: false,
      error: "尚未設定 Supabase 環境變數，無法重新綁定店主 LINE。",
      result: null,
    };
  }
  const shopId = text(formData, "shopId");
  if (!shopId) {
    return { ok: false, error: "找不到要重新綁定店主 LINE 的商店。", result: null };
  }

  const { data: shopData, error: shopError } = await supabase
    .from("shops")
    .select(
      "id, name, owner_email, contact_email, owner_line_user_id, line_liff_id_enc",
    )
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shopData) {
    console.warn(
      "[platform/shop] rejected",
      JSON.stringify({
        action: "rebind_owner_line",
        shopId,
        reason: shopError ? "query_failed" : "shop_not_found",
      }),
    );
    return {
      ok: false,
      error: isMissingColumnError(shopError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "找不到要重新綁定店主 LINE 的商店。",
      result: null,
    };
  }
  const shop = shopData as {
    id: string;
    name: string | null;
    owner_email: string | null;
    contact_email: string | null;
    owner_line_user_id: string | null;
    line_liff_id_enc: string | null;
  };
  const shopName = String(shop.name ?? "").trim() || "未命名商店";
  const recipientEmail = (shop.owner_email || shop.contact_email || "").trim();
  if (!isValidEmail(recipientEmail)) {
    return {
      ok: false,
      error: "此商店尚未設定有效的收件 Email，請先按「編輯商店」更新收件 Email。",
      result: null,
    };
  }

  // 重新綁定必須使用此店家自己的 LIFF／Channel，才能取得與客人端一致的 LINE uid；
  // 一般店家沒有自己的 LIFF 時不允許借用其他店家的頻道。
  const lineConfig = await getShopLineLoginConfigById(shopId);
  if (!lineConfig.enabled || !lineConfig.liffId || !lineConfig.channelId) {
    console.warn(
      "[platform/shop] rejected",
      JSON.stringify({
        action: "rebind_owner_line",
        shopId,
        reason: "shop_line_config_missing",
      }),
    );
    return {
      ok: false,
      error:
        "此店家尚未設定可用的 LIFF ID／LINE Channel，請先確認平台開通資料完整後再重新綁定。",
      result: null,
    };
  }

  const { data: revokedRows, error: revokeError } = await supabase
    .from("shop_activation_keys")
    .update({ status: "revoked" })
    .eq("shop_id", shopId)
    .eq("status", "issued")
    .select("id");
  if (revokeError) {
    return {
      ok: false,
      error: isMissingColumnError(revokeError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "作廢舊重新綁定連結失敗，請稍後再試。",
      result: null,
    };
  }

  let link: ReturnType<typeof createOnboardLink>;
  try {
    link = createOnboardLink({ shopId, kind: "rebind" });
  } catch {
    return {
      ok: false,
      error: "系統尚未設定開通連結簽章金鑰，請聯絡平台管理員。",
      result: null,
    };
  }
  const { error: keyError } = await supabase
    .from("shop_activation_keys")
    .insert({
      shop_id: shopId,
      key_hash: hashOnboardLinkToken(link.token),
      recipient_email: recipientEmail,
      status: "issued",
      expires_at: link.expiresAtIso,
      created_by: "platform_owner_rebind",
    });
  if (keyError) {
    return {
      ok: false,
      error: isMissingColumnError(keyError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "產生重新綁定連結失敗，請稍後再試。",
      result: null,
    };
  }

  const baseUrl = await resolveBaseUrl();
  const loginUrl = buildOnboardUrl(baseUrl, shopId, link.token);
  const emailResult = await sendOwnerRebindEmail({
    to: recipientEmail,
    shopName,
    loginUrl,
  });
  revalidatePath("/platform");
  console.info(
    "[platform/shop]",
    JSON.stringify({
      action: "rebind_owner_line",
      shopId,
      shopName,
      liffChannelId: lineConfig.channelId,
      previousOwnerLineUserId: maskLineUserId(shop.owner_line_user_id),
      revokedOldLinks: Array.isArray(revokedRows) ? revokedRows.length : 0,
      linkKind: link.kind,
      linkExpiresAt: link.expiresAtIso,
      emailStatus: emailResult.status,
      result: "link_issued",
    }),
  );

  return {
    ok: true,
    error: null,
    result: {
      shopId,
      shopName,
      recipientEmail,
      linkToken: link.token,
      loginUrl,
      emailStatus: emailResult.status,
      emailDetail:
        emailResult.status === "skipped"
          ? emailResult.reason
          : emailResult.status === "failed"
            ? emailResult.error
            : "",
    },
  };
}

export async function deleteShopAction(
  formData: FormData,
): Promise<PlatformShopResult> {
  if (!(await isPlatformAuthenticated())) {
    return {
      ok: false,
      error: "平台登入已失效，請重新登入平台。",
      message: null,
    };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數，無法刪除商店。", message: null };
  }
  const shopId = text(formData, "shopId");
  if (!shopId) {
    return { ok: false, error: "找不到要刪除的商店。", message: null };
  }

  const { data: shopData, error: shopError } = await supabase
    .from("shops")
    .select("id, name")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shopData) {
    console.warn(
      "[platform/shop] rejected",
      JSON.stringify({
        action: "delete_shop",
        shopId,
        reason: shopError ? "query_failed" : "shop_not_found",
      }),
    );
    return {
      ok: false,
      error: isMissingColumnError(shopError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "找不到要刪除的商店。",
      message: null,
    };
  }

  // shop_activation_keys / shop_admins 對 shops 為 on delete cascade，
  // 刪除商店列時會一併清理金鑰與管理員綁定；其他營業資料為 on delete restrict，
  // 若已有營業資料會阻擋刪除，不會被默默刪掉。
  const { error: deleteError } = await supabase
    .from("shops")
    .delete()
    .eq("id", shopId);

  if (deleteError) {
    if (deleteError.code === "23503") {
      return {
        ok: false,
        error:
          "此商店已有營業資料（如服務、人員、預約、客人、商品、錢包或作品等），為避免資料遺失，系統不允許永久刪除。請改用「停用」；若確定要永久刪除整店，請先清空該店營業資料。",
        message: null,
      };
    }
    return { ok: false, error: "刪除商店失敗，請稍後再試。", message: null };
  }

  updateTag("shop-settings");
  updateTag(`shop-settings:${shopId}`);
  revalidatePath("/platform");
  revalidatePath("/admin");
  revalidatePath("/");
  console.info(
    "[platform/shop]",
    JSON.stringify({
      action: "delete_shop",
      shopId,
      shopName: shopData.name ?? null,
      result: "ok",
    }),
  );
  return {
    ok: true,
    error: null,
    message: `已永久刪除商店「${String(shopData.name ?? "")}」，連帶清理開通連結紀錄與管理員綁定；其他營業資料未被刪除。`,
  };
}
