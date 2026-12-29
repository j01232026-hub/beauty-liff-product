import { NextResponse } from "next/server";
import { isPlatformAuthenticated } from "@/lib/platform-auth";
import { loadLineConnectionRow } from "@/lib/line-connection-server";
import {
  resolveShopRichMenuLiffId,
  saveShopCustomRichMenu,
} from "@/lib/shop-rich-menu";
import { normalizeLineOaId } from "@/lib/line-consult";
import {
  createDefaultRichMenu,
  validateRichMenuImage,
} from "@/lib/line-rich-menu-server";
import { RICH_MENU_MAX_BYTES } from "@/lib/line-rich-menu";
import { decryptSecret } from "@/lib/secret-crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  if (!(await isPlatformAuthenticated())) {
    return NextResponse.json(
      { ok: false, error: "請先登入平台最高管理員。" },
      { status: 401, headers: NO_STORE },
    );
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json(
      { ok: false, error: "系統尚未完成設定。" },
      { status: 500, headers: NO_STORE },
    );
  }

  const formData = await request.formData().catch(() => null);
  const shopIdRaw = formData?.get("shopId");
  const shopId = typeof shopIdRaw === "string" ? shopIdRaw.trim() : "";
  if (!shopId) {
    return NextResponse.json(
      { ok: false, error: "找不到要上傳圖文選單的店家。" },
      { status: 400, headers: NO_STORE },
    );
  }

  const { data: shop, error: shopError } = await supabase
    .from("shops")
    .select("id, name")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shop) {
    return NextResponse.json(
      { ok: false, error: "找不到店家資料。" },
      { status: 404, headers: NO_STORE },
    );
  }

  const lineRow = await loadLineConnectionRow(supabase, shopId);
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

  const liffId = await resolveShopRichMenuLiffId(supabase, shopId);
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
    shopName: String(shop.name),
    liffId,
    oaId,
    shopId,
    image: buffer,
    mime: imageCheck.mime,
  });
  if (!uploadResult.ok) {
    return NextResponse.json(
      { ok: false, error: uploadResult.error },
      { status: 400, headers: NO_STORE },
    );
  }

  // 平台手動上傳也存成店家自訂圖，讓店家後台「目前圖文選單」預覽一致、可恢復內建圖
  const saved = await saveShopCustomRichMenu(
    supabase,
    shopId,
    buffer,
    imageCheck.mime,
  );
  if (!saved.ok) {
    console.warn(
      "[rich-menu-auto]",
      JSON.stringify({
        event: "preview_save_failed",
        reason: "platform_manual_upload",
        shopId,
        richMenuId: uploadResult.richMenuId,
        error: saved.error,
      }),
    );
  } else {
    console.info(
      "[rich-menu-auto]",
      JSON.stringify({
        event: "custom_applied",
        reason: "platform_manual_upload",
        shopId,
        source: "custom",
        richMenuId: uploadResult.richMenuId,
        image: "平台手動上傳",
      }),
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
