import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, maskSecret } from "./secret-crypto";

// 僅供伺服器端使用；此檔不可由 client component 匯入，避免測試金鑰進入前端 bundle。
const ECPAY_TEST_MERCHANT_ID = "2000132";
const ECPAY_TEST_HASH_KEY = "5294y06JbISpM5x9";
const ECPAY_TEST_HASH_IV = "v77hoKGq4kWxNNIS";
export const ECPAY_TEST_ACTION_URL =
  "https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5";
export const ECPAY_PROD_ACTION_URL =
  "https://payment.ecpay.com.tw/Cashier/AioCheckOut/V5";

export const ECPAY_MIGRATION_HINT =
  "資料庫尚未套用綠界金流 migration，請先執行 supabase/migrations/20261223_0028_ecpay.sql。";

export type EcpayMode = "test" | "prod";

export type EcpayConfig = {
  mode: EcpayMode;
  isTest: boolean;
  merchantId: string;
  hashKey: string;
  hashIv: string;
  actionUrl: string;
};

export type EcpayModePublic = {
  merchantId: string;
  keyMask: string;
  ivMask: string;
  hasKey: boolean;
  hasIv: boolean;
  merchantIdIsTestDefault: boolean;
};

export type EcpaySettingsPublic = {
  enabled: boolean;
  mode: EcpayMode;
  test: EcpayModePublic;
  prod: EcpayModePublic;
};

export type EcpayShopRow = {
  id: string;
  ecpay_credit_enabled?: boolean | null;
  ecpay_mode?: string | null;
  ecpay_merchant_id?: string | null;
  ecpay_hash_key_enc?: string | null;
  ecpay_hash_iv_enc?: string | null;
  ecpay_test_merchant_id?: string | null;
  ecpay_test_hash_key_enc?: string | null;
  ecpay_test_hash_iv_enc?: string | null;
};

export function isEcpayMode(value: unknown): value is EcpayMode {
  return value === "test" || value === "prod";
}

export function isMissingEcpayError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205"
  ) {
    return true;
  }
  return /ecpay_transactions|ecpay_credit_enabled|ecpay_mode|ecpay_merchant_id|ecpay_hash_|ecpay_test_|column .* does not exist|relation .* does not exist|could not find the (table|column)/i.test(
    error.message ?? "",
  );
}

export const ECPAY_SHOP_COLUMNS =
  "id, ecpay_credit_enabled, ecpay_mode, ecpay_merchant_id, ecpay_hash_key_enc, ecpay_hash_iv_enc, ecpay_test_merchant_id, ecpay_test_hash_key_enc, ecpay_test_hash_iv_enc";

/**
 * 判斷預約的已付訂金是否只來自測試交易（is_test=true 且無正式交易）。
 * 測試交易不得在結帳時當成真錢抵用、退款或轉入儲值金。
 */
export async function isTestOnlyEcpayDeposit(
  supabase: SupabaseClient,
  shopId: string,
  appointmentId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("ecpay_transactions")
    .select("is_test")
    .eq("shop_id", shopId)
    .eq("appointment_id", appointmentId)
    .eq("order_type", "deposit")
    .eq("status", "paid");
  if (error || !data || data.length === 0) return false;
  return data.every(
    (row) => (row as { is_test?: boolean | null }).is_test === true,
  );
}

function modeFromRow(row: EcpayShopRow): EcpayMode {
  return isEcpayMode(row.ecpay_mode) ? row.ecpay_mode : "test";
}

export function toEcpaySettingsPublic(
  row: EcpayShopRow,
): EcpaySettingsPublic {
  const testMerchantStored = row.ecpay_test_merchant_id?.trim() ?? "";
  const testKey = decryptSecret(row.ecpay_test_hash_key_enc);
  const testIv = decryptSecret(row.ecpay_test_hash_iv_enc);
  const testFallbackKey = testKey ?? ECPAY_TEST_HASH_KEY;
  const testFallbackIv = testIv ?? ECPAY_TEST_HASH_IV;

  const prodMerchant = row.ecpay_merchant_id?.trim() ?? "";
  const prodKey = decryptSecret(row.ecpay_hash_key_enc);
  const prodIv = decryptSecret(row.ecpay_hash_iv_enc);

  return {
    enabled: Boolean(row.ecpay_credit_enabled),
    mode: modeFromRow(row),
    test: {
      merchantId: testMerchantStored || ECPAY_TEST_MERCHANT_ID,
      keyMask: maskSecret(testFallbackKey),
      ivMask: maskSecret(testFallbackIv),
      hasKey: Boolean(testKey),
      hasIv: Boolean(testIv),
      merchantIdIsTestDefault:
        !testMerchantStored || testMerchantStored === ECPAY_TEST_MERCHANT_ID,
    },
    prod: {
      merchantId: prodMerchant,
      keyMask: maskSecret(prodKey),
      ivMask: maskSecret(prodIv),
      hasKey: Boolean(prodKey),
      hasIv: Boolean(prodIv),
      merchantIdIsTestDefault: false,
    },
  };
}

export async function loadEcpayShopRow(
  supabase: SupabaseClient,
  shopId: string,
): Promise<
  | { ok: true; row: EcpayShopRow }
  | { ok: false; error: string; missingTable: boolean }
> {
  const { data, error } = await supabase
    .from("shops")
    .select(ECPAY_SHOP_COLUMNS)
    .eq("id", shopId)
    .maybeSingle();
  if (error) {
    if (isMissingEcpayError(error)) {
      return {
        ok: false,
        error: ECPAY_MIGRATION_HINT,
        missingTable: true,
      };
    }
    return { ok: false, error: "讀取綠界設定失敗，請稍後再試。", missingTable: false };
  }
  if (!data) {
    return { ok: false, error: "找不到店家資料。", missingTable: false };
  }
  return { ok: true, row: data as EcpayShopRow };
}

/** 解析實際付款設定（測試模式未填時使用官方公開測試值；正式模式只讀店家自己的設定） */
export async function loadEcpayConfig(
  supabase: SupabaseClient,
  shopId: string,
  options?: { mode?: EcpayMode },
): Promise<
  | { ok: true; config: EcpayConfig }
  | { ok: false; error: string }
> {
  const rowResult = await loadEcpayShopRow(supabase, shopId);
  if (!rowResult.ok) return { ok: false, error: rowResult.error };
  const row = rowResult.row;
  const mode = options?.mode ?? modeFromRow(row);

  if (mode === "test") {
    const merchantId =
      row.ecpay_test_merchant_id?.trim() || ECPAY_TEST_MERCHANT_ID;
    const storedKey = decryptSecret(row.ecpay_test_hash_key_enc);
    const storedIv = decryptSecret(row.ecpay_test_hash_iv_enc);
    if (
      (row.ecpay_test_hash_key_enc && storedKey === null) ||
      (row.ecpay_test_hash_iv_enc && storedIv === null)
    ) {
      return { ok: false, error: "測試模式金鑰無法解密，請重新儲存設定。" };
    }
    return {
      ok: true,
      config: {
        mode: "test",
        isTest: true,
        merchantId,
        hashKey: storedKey ?? ECPAY_TEST_HASH_KEY,
        hashIv: storedIv ?? ECPAY_TEST_HASH_IV,
        actionUrl: ECPAY_TEST_ACTION_URL,
      },
    };
  }

  const merchantId = row.ecpay_merchant_id?.trim() ?? "";
  const hashKey = decryptSecret(row.ecpay_hash_key_enc);
  const hashIv = decryptSecret(row.ecpay_hash_iv_enc);
  if (
    !merchantId ||
    merchantId === ECPAY_TEST_MERCHANT_ID ||
    !hashKey ||
    !hashIv
  ) {
    return {
      ok: false,
      error: "正式模式尚未填寫完整的綠界特店資料（MerchantID、HashKey、HashIV）。",
    };
  }
  return {
    ok: true,
    config: {
      mode: "prod",
      isTest: false,
      merchantId,
      hashKey,
      hashIv,
      actionUrl: ECPAY_PROD_ACTION_URL,
    },
  };
}

export function ecpayTestMerchantId(): string {
  return ECPAY_TEST_MERCHANT_ID;
}

/** 依建立當下的交易 is_test 解析驗證金鑰（測試交易用測試設定，正式交易用正式設定） */
export async function loadEcpayConfigForMode(
  supabase: SupabaseClient,
  shopId: string,
  isTest: boolean,
): Promise<
  | { ok: true; config: EcpayConfig }
  | { ok: false; error: string }
> {
  return loadEcpayConfig(supabase, shopId, {
    mode: isTest ? "test" : "prod",
  });
}

export type EcpayCheckoutAvailability = {
  enabled: boolean;
  mode: EcpayMode;
  missingMigration: boolean;
};

export async function loadEcpayCheckoutAvailability(
  supabase: SupabaseClient,
  shopId: string,
): Promise<EcpayCheckoutAvailability> {
  const rowResult = await loadEcpayShopRow(supabase, shopId);
  if (!rowResult.ok) {
    return {
      enabled: false,
      mode: "test",
      missingMigration: rowResult.missingTable,
    };
  }
  return {
    enabled: Boolean(rowResult.row.ecpay_credit_enabled),
    mode: modeFromRow(rowResult.row),
    missingMigration: false,
  };
}

/** 台北時間 yyyy/MM/dd HH:mm:ss */
export function formatMerchantTradeDate(date = new Date()): string {
  const taipei = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const y = taipei.getUTCFullYear();
  const m = String(taipei.getUTCMonth() + 1).padStart(2, "0");
  const d = String(taipei.getUTCDate()).padStart(2, "0");
  const hh = String(taipei.getUTCHours()).padStart(2, "0");
  const mm = String(taipei.getUTCMinutes()).padStart(2, "0");
  const ss = String(taipei.getUTCSeconds()).padStart(2, "0");
  return `${y}/${m}/${d} ${hh}:${mm}:${ss}`;
}

/** 全系統唯一、≤20 碼英數的 MerchantTradeNo */
export function generateMerchantTradeNo(date = new Date()): string {
  const timePart = date.getTime().toString(36).toUpperCase();
  const randomPart = randomBytes(3).toString("hex").toUpperCase();
  return `N${timePart}${randomPart}`.slice(0, 20);
}

/** 綠界 CheckMacValue 的 URL encode 規則（ASP.NET 風格：空格轉 +、十六進位小寫） */
export function ecpayUrlEncode(source: string): string {
  let encoded = encodeURIComponent(source)
    .replace(/%20/g, "+")
    .replace(/%2d/gi, "-")
    .replace(/%5f/gi, "_")
    .replace(/%2e/gi, ".")
    .replace(/%21/gi, "!")
    .replace(/%2a/gi, "*")
    .replace(/%28/gi, "(")
    .replace(/%29/gi, ")");
  encoded = encoded.toLowerCase();
  // encodeURIComponent 不會把 ~ 轉成 %7e，但綠界 ASP.NET URL encode 會轉小寫 %7e
  encoded = encoded.replace(/~/g, "%7e");
  return encoded;
}

export function createCheckMacValue(
  params: Record<string, string>,
  hashKey: string,
  hashIv: string,
): string {
  const sortedKeys = Object.keys(params)
    .filter((key) => key !== "CheckMacValue" && params[key] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const body = sortedKeys.map((key) => `${key}=${params[key]}`).join("&");
  const raw = `HashKey=${hashKey}&${body}&HashIV=${hashIv}`;
  const encoded = ecpayUrlEncode(raw);
  return createHash("sha256").update(encoded, "utf8").digest("hex").toUpperCase();
}

export function verifyCheckMacValue(
  params: Record<string, string>,
  hashKey: string,
  hashIv: string,
): boolean {
  const provided = params.CheckMacValue?.trim().toUpperCase() ?? "";
  if (!provided) return false;
  const expected = createCheckMacValue(params, hashKey, hashIv);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** 取得對外可回呼的站台網址（優先環境變數，其次反向代理標頭，最後 request origin） */
export function resolveEcpayBaseUrl(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const host = forwardedHost || request.headers.get("host")?.trim();
  if (host) {
    const forwardedProto = request.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim();
    const requestUrl = new URL(request.url);
    const proto =
      forwardedProto ||
      (requestUrl.protocol === "https:" ? "https" : "http");
    return `${proto}://${host}`;
  }
  return new URL(request.url).origin;
}

/** 整頁自動送出 form POST 到綠界（不用 iframe） */
export function buildEcpayAutoSubmitHtml(
  actionUrl: string,
  params: Record<string, string>,
): string {
  const inputs = Object.entries(params)
    .map(
      ([key, value]) =>
        `<input type="hidden" name="${escapeHtmlAttr(key)}" value="${escapeHtmlAttr(value)}" />`,
    )
    .join("\n      ");
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>前往綠界付款</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #F7F2EC; color: #4A3328; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans TC", sans-serif; }
    .box { padding: 24px; text-align: center; }
    .title { font-size: 17px; font-weight: 700; margin-bottom: 6px; }
    .hint { font-size: 13px; opacity: .75; }
  </style>
</head>
<body>
  <div class="box">
    <p class="title">正在前往綠界付款…</p>
    <p class="hint">請稍候，不要關閉頁面。</p>
  </div>
  <form id="ecpay-form" method="POST" action="${escapeHtmlAttr(actionUrl)}">
      ${inputs}
  </form>
  <script>document.getElementById("ecpay-form").submit();</script>
</body>
</html>`;
}

/** 產生 ECPay 付款參數（金額與名稱由後端傳入，禁止信任前端金額） */
export function buildEcpayPaymentParams(input: {
  config: EcpayConfig;
  merchantTradeNo: string;
  amount: number;
  itemName: string;
  tradeDesc?: string;
  returnUrl: string;
  orderResultUrl: string;
  clientBackUrl: string;
  date?: Date;
}): Record<string, string> {
  const params: Record<string, string> = {
    MerchantID: input.config.merchantId,
    MerchantTradeNo: input.merchantTradeNo,
    MerchantTradeDate: formatMerchantTradeDate(input.date ?? new Date()),
    PaymentType: "aio",
    TotalAmount: String(Math.max(1, Math.round(input.amount))),
    TradeDesc: input.tradeDesc ?? "線上訂金付款",
    ItemName: input.itemName,
    ReturnURL: input.returnUrl,
    ChoosePayment: "Credit",
    EncryptType: "1",
    OrderResultURL: input.orderResultUrl,
    ClientBackURL: input.clientBackUrl,
  };
  params.CheckMacValue = createCheckMacValue(
    params,
    input.config.hashKey,
    input.config.hashIv,
  );
  return params;
}
