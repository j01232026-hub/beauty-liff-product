"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isPlatformAuthenticated } from "@/lib/platform-auth";
import {
  PLATFORM_LOGIN_PATH,
  PLATFORM_SESSION_COOKIE,
} from "@/lib/platform-session";
import { ADMIN_CONTEXT_COOKIE, ADMIN_CONTEXT_PATH } from "@/lib/admin-context";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { encryptSecret } from "@/lib/secret-crypto";
import {
  ACTIVATION_KEY_TTL_DAYS,
  buildOnboardUrl,
  generateActivationKey,
  hashActivationKey,
  isValidEmail,
  isValidLiffId,
  isValidLineOaIdInput,
  normalizeLineOaId,
  sendActivationEmail,
} from "@/lib/platform-onboarding";
import type { OnboardingFormState } from "@/lib/platform-types";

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

  const { display: keyDisplay, raw: keyRaw } = generateActivationKey();
  const expiresAt = new Date(
    Date.now() + ACTIVATION_KEY_TTL_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { error: keyError } = await supabase
    .from("shop_activation_keys")
    .insert({
      shop_id: shopId,
      key_hash: hashActivationKey(keyRaw),
      recipient_email: recipientEmail,
      status: "issued",
      expires_at: expiresAt,
      created_by: "platform_admin",
    });

  if (keyError) {
    await supabase.from("shops").delete().eq("id", shopId);
    return {
      ...INITIAL_STATE,
      error: isMissingColumnError(keyError)
        ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
        : "產生一次性金鑰失敗，請稍後再試。",
    };
  }

  const baseUrl = await resolveBaseUrl();
  const loginUrl = buildOnboardUrl(baseUrl, shopId);
  const emailResult = await sendActivationEmail({
    to: recipientEmail,
    shopName,
    key: keyDisplay,
    loginUrl,
  });

  revalidatePath("/platform");

  return {
    ok: true,
    error: null,
    result: {
      shopId,
      shopName,
      recipientEmail,
      key: keyDisplay,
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
