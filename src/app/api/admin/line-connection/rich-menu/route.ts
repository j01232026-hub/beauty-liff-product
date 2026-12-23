import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getLineLiffId } from "@/lib/line-config";
import { loadLineConnectionRow } from "@/lib/line-connection-server";
import { normalizeLineOaId } from "@/lib/line-consult";
import {
  createDefaultRichMenu,
  validateRichMenuImage,
} from "@/lib/line-rich-menu-server";
import { RICH_MENU_MAX_BYTES } from "@/lib/line-rich-menu";
import { decryptSecret } from "@/lib/secret-crypto";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json(
      { ok: false, error: "請先登入管理後台。" },
      { status: 401, headers: NO_STORE },
    );
  }

  const shop = await getCurrentShopSettings();
  const supabase = getSupabaseAdmin();
  if (!shop || !supabase) {
    return NextResponse.json(
      { ok: false, error: "找不到店家資料或系統尚未完成設定。" },
      { status: 500, headers: NO_STORE },
    );
  }

  const lineRow = await loadLineConnectionRow(supabase, shop.id);
  if (!lineRow.ok) {
    return NextResponse.json(
      { ok: false, error: lineRow.error },
      { status: lineRow.migrationMissing ? 503 : 400, headers: NO_STORE },
    );
  }

  const storedToken = decryptSecret(lineRow.row.line_messaging_token_enc);
  if (!lineRow.row.line_messaging_token_enc || !storedToken) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "尚未儲存可用的 Messaging API Access Token，請先輸入並儲存 LINE 連線設定，再上傳圖文選單。",
      },
      { status: 400, headers: NO_STORE },
    );
  }

  const oaId = normalizeLineOaId(lineRow.row.line_oa_id);
  if (!oaId) {
    return NextResponse.json(
      {
        ok: false,
        error: "尚未設定 LINE 官方帳號 ID（@開頭），請先儲存設定再上傳圖文選單。",
      },
      { status: 400, headers: NO_STORE },
    );
  }

  const liffId = getLineLiffId();
  if (!liffId) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "尚未設定環境變數 NEXT_PUBLIC_LIFF_ID，無法產生 LIFF 圖文選單連結。",
      },
      { status: 400, headers: NO_STORE },
    );
  }

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("image");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { ok: false, error: "請先選擇要上傳的圖文選單圖片。" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (file.size > RICH_MENU_MAX_BYTES) {
    return NextResponse.json(
      { ok: false, error: "圖片檔案超過 1MB 上限，請壓縮後再上傳。" },
      { status: 400, headers: NO_STORE },
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const imageCheck = validateRichMenuImage(buffer);
  if (!imageCheck.ok) {
    return NextResponse.json(
      { ok: false, error: imageCheck.error },
      { status: 400, headers: NO_STORE },
    );
  }

  const uploadResult = await createDefaultRichMenu({
    token: storedToken,
    shopName: shop.name,
    liffId,
    oaId,
    image: buffer,
    mime: imageCheck.mime,
  });
  if (!uploadResult.ok) {
    return NextResponse.json(
      { ok: false, error: uploadResult.error },
      { status: 400, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      richMenuId: uploadResult.richMenuId,
      uploadedAt: new Date().toISOString(),
    },
    { headers: NO_STORE },
  );
}
