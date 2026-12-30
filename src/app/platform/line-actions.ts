"use server";

import { revalidatePath } from "next/cache";
import { isPlatformAuthenticated } from "@/lib/platform-auth";
import { isValidLineOaIdInput } from "@/lib/line-consult";
import { encryptSecret } from "@/lib/secret-crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type PlatformLineState = {
  error: string | null;
  success: string | null;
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
  const rawLineToken = text(formData, "line_messaging_token");
  let lineTokenEncrypted: string | null = null;
  if (rawLineToken) {
    try {
      lineTokenEncrypted = encryptSecret(rawLineToken);
    } catch {
      return {
        error: "系統尚未設定伺服器加密金鑰，無法儲存 LINE Token，請聯絡系統管理員。",
        success: null,
      };
    }
  }

  const { data: updated, error: updateError } = await supabase
    .from("shops")
    .update({
      line_oa_id: rawLineOaId || null,
      ...(lineTokenEncrypted
        ? { line_messaging_token_enc: lineTokenEncrypted }
        : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", shopId)
    .select("id")
    .maybeSingle();

  if (updateError) {
    const message = updateError.message ?? "";
    const missingColumn =
      updateError.code === "42703" ||
      updateError.code === "PGRST204" ||
      /column .* does not exist|could not find the .* column|line_oa_id|line_messaging_token_enc/i.test(
        message,
      );
    return {
      error: missingColumn
        ? "資料庫尚未套用 LINE 連線 migration（20261223_0030_line_connection.sql）。"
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

  revalidatePath("/platform");
  revalidatePath(`/platform/shops/${shopId}/line`);
  console.info(
    "[platform/line]",
    JSON.stringify({
      action: "update_line",
      shopId,
      tokenUpdated: Boolean(rawLineToken),
      result: "ok",
    }),
  );
  return {
    error: null,
    success: rawLineToken
      ? "已儲存 LINE 連線設定（Token 已加密）。"
      : "已儲存 LINE 連線設定。",
  };
}
