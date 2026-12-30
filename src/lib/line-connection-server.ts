import type { SupabaseClient } from "@supabase/supabase-js";
import { getLineApiBaseUrl, getLineMessagingConfig } from "./line-config";
import { decryptSecret, maskSecret } from "./secret-crypto";

export const LINE_CONNECTION_MIGRATION_HINT =
  "資料庫尚未套用 LINE 連線 migration，請先執行 supabase/migrations/20261223_0030_line_connection.sql。";

export type LineConnectionRow = {
  line_oa_id: string | null;
  line_messaging_token_enc: string | null;
  line_channel_secret_enc: string | null;
  line_liff_id_enc: string | null;
};

export type LineConnectionPublic = {
  oaId: string;
  tokenMask: string;
  configured: boolean;
  secretMask: string;
  secretConfigured: boolean;
  liffId: string;
  liffConfigured: boolean;
  migrationMissing: boolean;
};

function isMissingColumnError(
  error: { code?: string | null; message?: string | null } | null,
): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  if (code === "42703" || code === "PGRST204") return true;
  return /column .* does not exist|could not find the .* column|line_oa_id|line_messaging_token_enc|line_channel_secret_enc|line_liff_id_enc/i.test(
    error.message ?? "",
  );
}

export async function loadLineConnectionRow(
  supabase: SupabaseClient,
  shopId: string,
): Promise<
  | { ok: true; row: LineConnectionRow }
  | { ok: false; error: string; migrationMissing: boolean }
> {
  const { data, error } = await supabase
    .from("shops")
    .select(
      "line_oa_id, line_messaging_token_enc, line_channel_secret_enc, line_liff_id_enc",
    )
    .eq("id", shopId)
    .maybeSingle();

  if (error) {
    if (isMissingColumnError(error)) {
      return {
        ok: false,
        error: LINE_CONNECTION_MIGRATION_HINT,
        migrationMissing: true,
      };
    }
    return {
      ok: false,
      error: "讀取 LINE 連線設定失敗，請稍後再試。",
      migrationMissing: false,
    };
  }
  if (!data) {
    return { ok: false, error: "找不到店家資料。", migrationMissing: false };
  }
  const row = data as Record<string, unknown>;
  return {
    ok: true,
    row: {
      line_oa_id:
        typeof row.line_oa_id === "string" ? row.line_oa_id.trim() : null,
      line_messaging_token_enc:
        typeof row.line_messaging_token_enc === "string"
          ? row.line_messaging_token_enc
          : null,
      line_channel_secret_enc:
        typeof row.line_channel_secret_enc === "string"
          ? row.line_channel_secret_enc
          : null,
      line_liff_id_enc:
        typeof row.line_liff_id_enc === "string"
          ? row.line_liff_id_enc
          : null,
    },
  };
}

// 只回傳遮罩末碼；完整 Token／Channel Secret 永不出後端
export function toLineConnectionPublic(
  row: LineConnectionRow,
): Omit<LineConnectionPublic, "migrationMissing"> {
  const token = decryptSecret(row.line_messaging_token_enc);
  const secret = decryptSecret(row.line_channel_secret_enc);
  const liffId = decryptSecret(row.line_liff_id_enc)?.trim() ?? "";
  return {
    oaId: row.line_oa_id ?? "",
    tokenMask: maskSecret(token),
    configured: Boolean(row.line_messaging_token_enc),
    secretMask: maskSecret(secret),
    secretConfigured: Boolean(row.line_channel_secret_enc && secret),
    liffId,
    liffConfigured: Boolean(liffId),
  };
}

export async function loadLineConnectionPublic(
  supabase: SupabaseClient,
  shopId: string,
): Promise<LineConnectionPublic> {
  const result = await loadLineConnectionRow(supabase, shopId);
  if (!result.ok) {
    return {
      oaId: "",
      tokenMask: "",
      configured: false,
      secretMask: "",
      secretConfigured: false,
      liffId: "",
      liffConfigured: false,
      migrationMissing: result.migrationMissing,
    };
  }
  return {
    ...toLineConnectionPublic(result.row),
    migrationMissing: false,
  };
}

export type ShopMessagingAccess =
  | {
      ok: true;
      token: string;
      apiBase: string;
      source: "stored";
    }
  | { ok: false; error: string };

// LINE 推播一律使用本店加密儲存的 Channel Access Token，不借用全站環境變數。
export async function resolveShopLineMessagingAccess(
  supabase: SupabaseClient,
  shopId: string,
): Promise<ShopMessagingAccess> {
  const id = String(shopId ?? "").trim();
  if (!id) return { ok: false, error: "缺少店家資訊，無法發送 LINE 通知。" };
  const envConfig = getLineMessagingConfig();
  const result = await loadLineConnectionRow(supabase, id);
  if (!result.ok) return { ok: false, error: result.error };
  const stored = result.row.line_messaging_token_enc;
  if (stored) {
    const decrypted = decryptSecret(stored)?.trim() ?? "";
    if (decrypted) {
      return {
        ok: true,
        token: decrypted,
        apiBase: envConfig.apiBase,
        source: "stored",
      };
    }
    return {
      ok: false,
      error: "本店 LINE Access Token 無法解密，請由平台或店家重新儲存。",
    };
  }
  return {
    ok: false,
    error: "尚未設定本店 LINE Messaging API Access Token，無法發送通知。",
  };
}

// 測試連線優先用畫面上新輸入的 Token；留空時才讀取已加密儲存的版本
export async function resolveLineAccessTokenForTest(
  supabase: SupabaseClient,
  shopId: string,
  inputToken: string,
): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  const provided = inputToken.trim();
  if (provided) return { ok: true, token: provided };

  const result = await loadLineConnectionRow(supabase, shopId);
  if (!result.ok) return { ok: false, error: result.error };
  const stored = result.row.line_messaging_token_enc;
  if (!stored) {
    return {
      ok: false,
      error: "請先輸入 Messaging API Access Token，或先儲存 Token 再測試連線。",
    };
  }
  const decrypted = decryptSecret(stored);
  if (!decrypted) {
    return {
      ok: false,
      error: "已儲存的 Access Token 無法解密，請重新輸入並儲存。",
    };
  }
  return { ok: true, token: decrypted };
}

export type LineBotInfo = {
  displayName: string;
  basicId: string;
};

export async function fetchLineBotInfo(
  token: string,
): Promise<{ ok: true; info: LineBotInfo } | { ok: false; error: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(`${getLineApiBaseUrl()}/v2/bot/info`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 401) {
        return {
          ok: false,
          error: "Access Token 無效或已失效，請確認 Messaging API Channel Access Token。",
        };
      }
      if (response.status === 403) {
        return {
          ok: false,
          error: "Access Token 權限不足，請確認官方帳號已啟用 Messaging API。",
        };
      }
      const data = (await response.json().catch(() => null)) as {
        message?: string;
      } | null;
      const reason =
        typeof data?.message === "string" && data.message.trim()
          ? `：${data.message.trim().slice(0, 120)}`
          : "";
      return {
        ok: false,
        error: `LINE 驗證失敗（HTTP ${response.status}）${reason}`,
      };
    }
    const data = (await response.json().catch(() => null)) as {
      displayName?: unknown;
      basicId?: unknown;
    } | null;
    const displayName =
      typeof data?.displayName === "string" ? data.displayName.trim() : "";
    if (!displayName) {
      return { ok: false, error: "LINE 回傳資料缺少官方帳號名稱。" };
    }
    const basicId =
      typeof data?.basicId === "string" ? data.basicId.trim() : "";
    return { ok: true, info: { displayName, basicId } };
  } catch (caught) {
    if (caught instanceof Error && caught.name === "AbortError") {
      return { ok: false, error: "連線 LINE 逾時，請稍後再試。" };
    }
    return {
      ok: false,
      error: "無法連線到 LINE 驗證服務，請檢查網路後再試。",
    };
  } finally {
    clearTimeout(timeout);
  }
}
