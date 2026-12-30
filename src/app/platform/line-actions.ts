"use server";

import { revalidatePath, updateTag } from "next/cache";
import { isPlatformAuthenticated } from "@/lib/platform-auth";
import { isValidLineOaIdInput } from "@/lib/line-consult";
import { isValidLiffId } from "@/lib/platform-onboarding";
import { encryptSecret } from "@/lib/secret-crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { applyShopWebhook } from "@/lib/line-webhook-setup";
import type { PlatformShopWebhookStatus } from "@/lib/platform-types";

export type PlatformLineState = {
  error: string | null;
  success: string | null;
  webhookStatus?: PlatformShopWebhookStatus | null;
};

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

export async function updatePlatformShopLineAction(
  _prevState: PlatformLineState,
  formData: FormData,
): Promise<PlatformLineState> {
  if (!(await isPlatformAuthenticated())) {
    return { error: "請先登入平台最高管理員。", success: null };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { error: "系統尚未設定資料庫，請聯絡系統管理員。", success: null };
  }

  const shopId = text(formData, "shopId");
  if (!shopId) {
    return { error: "找不到要設定的店家。", success: null };
  }

  const rawLineOaId = text(formData, "line_oa_id");
  if (!isValidLineOaIdInput(rawLineOaId)) {
    return {
      error: "LINE 官方帳號 ID 需以 @ 開頭，例如 @nuna_beauty。",
      success: null,
    };
  }
  const rawLiffId = text(formData, "line_liff_id");
  if (!isValidLiffId(rawLiffId)) {
    return {
      error: "LIFF ID 格式不正確，例如 1234567890-abcdefgh。",
      success: null,
    };
  }
  const rawLineToken = text(formData, "line_messaging_token");
  const rawChannelSecret = text(formData, "line_channel_secret");
  let lineTokenEncrypted: string | null = null;
  let lineSecretEncrypted: string | null = null;
  let liffIdEncrypted: string | null = null;
  try {
    if (rawLineToken) lineTokenEncrypted = encryptSecret(rawLineToken);
    if (rawChannelSecret) lineSecretEncrypted = encryptSecret(rawChannelSecret);
    liffIdEncrypted = encryptSecret(rawLiffId);
  } catch {
    return {
      error: "系統尚未設定伺服器加密金鑰，無法儲存 LINE 資料，請聯絡系統管理員。",
      success: null,
    };
  }

  const { data: updated, error: updateError } = await supabase
    .from("shops")
    .update({
      line_oa_id: rawLineOaId || null,
      line_liff_id_enc: liffIdEncrypted,
      ...(lineTokenEncrypted
        ? { line_messaging_token_enc: lineTokenEncrypted }
        : {}),
      ...(lineSecretEncrypted
        ? { line_channel_secret_enc: lineSecretEncrypted }
        : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", shopId)
    .select("id, line_messaging_token_enc")
    .maybeSingle();

  if (updateError) {
    const message = updateError.message ?? "";
    const missingColumn =
      updateError.code === "42703" ||
      updateError.code === "PGRST204" ||
      /column .* does not exist|could not find the .* column|line_oa_id|line_messaging_token_enc|line_channel_secret_enc|line_liff_id_enc/i.test(
        message,
      );
    return {
      error: missingColumn
        ? "資料庫尚未套用 LINE 連線／平台開通 migration（0030、0031）。"
        : "儲存 LINE 連線設定失敗，請稍後再試。",
      success: null,
    };
  }
  if (!updated) {
    console.warn(
      "[platform/line] rejected",
      JSON.stringify({
        action: "update_line",
        shopId,
        reason: "shop_not_found",
      }),
    );
    return { error: "找不到要設定的店家。", success: null };
  }

  const savedTokenEnc =
    lineTokenEncrypted ||
    (updated as { line_messaging_token_enc?: string | null })
      .line_messaging_token_enc ||
    null;
  // 儲存 LINE 資料後自動用本店 Token 設定本店專屬 Webhook（?shop=本店 shopId）；
  // 失敗不影響已儲存的 LINE 設定，結果交由平台卡片顯示原因與重試按鈕。
  const webhookSetup = await applyShopWebhook(shopId, savedTokenEnc);

  revalidatePath("/platform");
  revalidatePath(`/platform/shops/${shopId}/line`);
  updateTag("shop-line-liff");
  updateTag(`shop-line-liff:${shopId}`);
  console.info(
    "[platform/line]",
    JSON.stringify({
      action: "update_line",
      shopId,
      tokenUpdated: Boolean(rawLineToken),
      secretUpdated: Boolean(rawChannelSecret),
      liffUpdated: Boolean(rawLiffId),
      webhookResult:
        webhookSetup.status.state === "active"
          ? "completed"
          : webhookSetup.status.state === "inactive"
            ? "url_set_use_webhook_off"
            : "failed",
      webhookState: webhookSetup.status.state,
      webhookActive: webhookSetup.status.active,
      webhookUrlMatched:
        Boolean(webhookSetup.status.endpoint) &&
        webhookSetup.status.endpoint === webhookSetup.status.expectedUrl,
      webhookEndpoint: webhookSetup.status.endpoint,
      webhookExpectedUrl: webhookSetup.status.expectedUrl,
      webhookReason: webhookSetup.status.reason,
      result: "ok",
    }),
  );
  const updatedParts = ["官方帳號 ID", "LIFF ID"];
  if (rawLineToken) updatedParts.push("Token");
  if (rawChannelSecret) updatedParts.push("Channel Secret");
  return {
    error: null,
    success: `已儲存 LINE 連線設定（${updatedParts.join("、")}已更新${rawLineToken || rawChannelSecret ? "，Token／Secret 已加密" : ""}）。`,
    webhookStatus: webhookSetup.status,
  };
}
