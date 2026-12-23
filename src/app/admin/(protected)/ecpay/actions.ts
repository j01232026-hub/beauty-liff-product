"use server";

import { revalidatePath } from "next/cache";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { decryptSecret, encryptSecret } from "@/lib/secret-crypto";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  ECPAY_MIGRATION_HINT,
  ecpayTestMerchantId,
  isEcpayMode,
  isMissingEcpayError,
  loadEcpayShopRow,
  toEcpaySettingsPublic,
  type EcpaySettingsPublic,
} from "@/lib/ecpay-server";

export type SaveEcpaySettingsInput = {
  enabled: boolean;
  mode: string;
  merchantId: string;
  hashKey: string;
  hashIv: string;
};

export type SaveEcpaySettingsResult =
  | { ok: true; notice: string; settings: EcpaySettingsPublic }
  | { ok: false; error: string };

export async function saveEcpaySettingsAction(
  input: SaveEcpaySettingsInput,
): Promise<SaveEcpaySettingsResult> {
  if (!(await isAdminAuthenticated())) {
    return { ok: false, error: "請先登入管理後台。" };
  }

  const mode = isEcpayMode(input.mode) ? input.mode : "test";
  const merchantId = String(input.merchantId ?? "").trim();
  const newKey = String(input.hashKey ?? "").trim();
  const newIv = String(input.hashIv ?? "").trim();
  const testMerchantId = ecpayTestMerchantId();

  const shop = await getCurrentShopSettings();
  if (!shop) {
    return { ok: false, error: "找不到店家資料，請稍後再試。" };
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  }
  const rowResult = await loadEcpayShopRow(supabase, shop.id);
  if (!rowResult.ok) return { ok: false, error: rowResult.error };
  const row = rowResult.row;

  const update: Record<string, unknown> = {
    ecpay_credit_enabled: Boolean(input.enabled),
    ecpay_mode: mode,
  };

  if (mode === "test") {
    update.ecpay_test_merchant_id = merchantId || null;
    if (newKey) update.ecpay_test_hash_key_enc = encryptSecret(newKey);
    if (newIv) update.ecpay_test_hash_iv_enc = encryptSecret(newIv);
  } else {
    if (!merchantId || merchantId === testMerchantId) {
      return {
        ok: false,
        error:
          "正式值尚未填寫完整，請先填寫正式特店資料（MerchantID、HashKey、HashIV）後再切換正式模式，且不可使用測試特店編號。",
      };
    }
    const existingKey = decryptSecret(row.ecpay_hash_key_enc);
    const existingIv = decryptSecret(row.ecpay_hash_iv_enc);
    if ((!newKey && !existingKey) || (!newIv && !existingIv)) {
      return {
        ok: false,
        error:
          "正式值尚未填寫完整，請先填寫正式特店資料（MerchantID、HashKey、HashIV）後再切換正式模式。",
      };
    }
    update.ecpay_merchant_id = merchantId;
    if (newKey) update.ecpay_hash_key_enc = encryptSecret(newKey);
    if (newIv) update.ecpay_hash_iv_enc = encryptSecret(newIv);
  }

  const { error } = await supabase
    .from("shops")
    .update(update)
    .eq("id", shop.id);
  if (error) {
    if (isMissingEcpayError(error)) {
      return { ok: false, error: ECPAY_MIGRATION_HINT };
    }
    return { ok: false, error: "儲存綠界設定失敗，請稍後再試。" };
  }

  const refreshed = await loadEcpayShopRow(supabase, shop.id);
  if (!refreshed.ok) {
    return { ok: false, error: "設定已儲存，但重新讀取失敗，請重新整理頁面。" };
  }

  revalidatePath("/admin/ecpay");
  revalidatePath("/admin/ecpay/transactions");
  revalidatePath("/admin/settings");

  return {
    ok: true,
    notice: "設定已儲存",
    settings: toEcpaySettingsPublic(refreshed.row),
  };
}
