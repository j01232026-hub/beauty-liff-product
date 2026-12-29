import {
  buildRichMenuBody,
  RICH_MENU_HEIGHT,
  RICH_MENU_MAX_BYTES,
  RICH_MENU_WIDTH,
} from "./line-rich-menu";
import { getLineApiBaseUrl, getLineDataApiBaseUrl } from "./line-config";

type DetectedImage = {
  mime: "image/jpeg" | "image/png";
  width: number;
  height: number;
};

function detectPng(buffer: Buffer): DetectedImage | null {
  if (buffer.length < 24) return null;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < signature.length; i += 1) {
    if (buffer[i] !== signature[i]) return null;
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height) return null;
  return { mime: "image/png", width, height };
}

function detectJpeg(buffer: Buffer): DetectedImage | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 3 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    offset += 2;
    if (marker === 0xff) {
      offset -= 1;
      continue;
    }
    if (
      marker === 0xd8 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break;
    if (offset + 2 > buffer.length) break;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length) break;
    const isStartOfFrame =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isStartOfFrame) {
      if (offset + 7 > buffer.length) break;
      const height = buffer.readUInt16BE(offset + 3);
      const width = buffer.readUInt16BE(offset + 5);
      if (!width || !height) return null;
      return { mime: "image/jpeg", width, height };
    }
    offset += length;
  }
  return null;
}

export function validateRichMenuImage(
  buffer: Buffer,
):
  | { ok: true; mime: "image/jpeg" | "image/png"; width: number; height: number }
  | { ok: false; error: string } {
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: "圖片檔案是空的，請重新選擇。" };
  }
  if (buffer.length > RICH_MENU_MAX_BYTES) {
    return {
      ok: false,
      error: "圖片檔案超過 1MB 上限，請壓縮後再上傳。",
    };
  }
  const image = detectPng(buffer) ?? detectJpeg(buffer);
  if (!image) {
    return { ok: false, error: "圖片格式僅支援 JPG 或 PNG。" };
  }
  if (image.width !== RICH_MENU_WIDTH || image.height !== RICH_MENU_HEIGHT) {
    return {
      ok: false,
      error: `圖片尺寸需為 ${RICH_MENU_WIDTH}×${RICH_MENU_HEIGHT}（目前 ${image.width}×${image.height}）。`,
    };
  }
  return {
    ok: true,
    mime: image.mime,
    width: image.width,
    height: image.height,
  };
}

type LineApiResult = {
  ok: boolean;
  status: number;
  data: Record<string, unknown> | null;
  error?: string;
};

function lineErrorMessage(status: number, data: Record<string, unknown> | null) {
  const message =
    typeof data?.message === "string" && data.message.trim()
      ? data.message.trim().slice(0, 200)
      : "";
  if (status === 401) {
    return "LINE API 錯誤（HTTP 401）：Access Token 無效或已失效。";
  }
  if (status === 403) {
    return "LINE API 錯誤（HTTP 403）：Access Token 權限不足。";
  }
  return message
    ? `LINE API 錯誤（HTTP ${status}）：${message}`
    : `LINE API 錯誤（HTTP ${status}）。`;
}

async function requestLineApi(
  token: string,
  url: string,
  init: {
    method: string;
    headers?: Record<string, string>;
    body?: BodyInit;
  },
): Promise<LineApiResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.headers ?? {}),
      },
      body: init.body,
      cache: "no-store",
      signal: controller.signal,
    });
    const text = await response.text().catch(() => "");
    let data: Record<string, unknown> | null = null;
    if (text) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>;
        }
      } catch {
        data = null;
      }
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        data,
        error: lineErrorMessage(response.status, data),
      };
    }
    return { ok: true, status: response.status, data };
  } catch (caught) {
    if (caught instanceof Error && caught.name === "AbortError") {
      return {
        ok: false,
        status: 0,
        data: null,
        error: "連線 LINE API 逾時，請稍後再試。",
      };
    }
    return {
      ok: false,
      status: 0,
      data: null,
      error: "無法連線到 LINE API，請檢查網路後再試。",
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function createDefaultRichMenu(params: {
  token: string;
  shopName: string;
  liffId: string;
  oaId: string;
  shopId?: string;
  image: Buffer;
  mime: "image/jpeg" | "image/png";
}): Promise<
  | { ok: true; richMenuId: string }
  | { ok: false; error: string }
> {
  const { token, shopName, liffId, oaId, shopId, image, mime } = params;
  const apiBase = getLineApiBaseUrl();
  const dataApiBase = getLineDataApiBaseUrl();

  // 先取消預設並刪除既有選單，避免累積舊圖文選單
  const unsetDefault = await requestLineApi(
    token,
    `${apiBase}/v2/bot/user/all/richmenu`,
    { method: "DELETE" },
  );
  // 尚無預設選單時 LINE 可能回 400／404，不視為失敗；權限／伺服器錯誤才中止
  if (
    !unsetDefault.ok &&
    unsetDefault.status !== 404 &&
    unsetDefault.status !== 400
  ) {
    return {
      ok: false,
      error: `取消舊預設圖文選單失敗：${unsetDefault.error}`,
    };
  }

  const listResult = await requestLineApi(
    token,
    `${apiBase}/v2/bot/richmenu/list`,
    { method: "GET" },
  );
  if (!listResult.ok) {
    return {
      ok: false,
      error: `讀取舊圖文選單失敗：${listResult.error}`,
    };
  }
  const richmenus = Array.isArray(listResult.data?.richmenus)
    ? (listResult.data?.richmenus as unknown[])
    : [];
  for (const menu of richmenus) {
    const menuId =
      menu && typeof menu === "object" && "richMenuId" in menu
        ? String((menu as { richMenuId?: unknown }).richMenuId ?? "").trim()
        : "";
    if (!menuId) continue;
    const deleteResult = await requestLineApi(
      token,
      `${apiBase}/v2/bot/richmenu/${encodeURIComponent(menuId)}`,
      { method: "DELETE" },
    );
    if (!deleteResult.ok && deleteResult.status !== 404) {
      return {
        ok: false,
        error: `刪除舊圖文選單失敗：${deleteResult.error}`,
      };
    }
  }

  const body = buildRichMenuBody(shopName, liffId, oaId, shopId);
  const createResult = await requestLineApi(
    token,
    `${apiBase}/v2/bot/richmenu`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (!createResult.ok) {
    return { ok: false, error: `建立圖文選單失敗：${createResult.error}` };
  }
  const richMenuId =
    typeof createResult.data?.richMenuId === "string"
      ? createResult.data.richMenuId.trim()
      : "";
  if (!richMenuId) {
    return { ok: false, error: "LINE API 建立圖文選單後未回傳 richMenuId。" };
  }

  const cleanupCreated = async () => {
    await requestLineApi(
      token,
      `${apiBase}/v2/bot/richmenu/${encodeURIComponent(richMenuId)}`,
      { method: "DELETE" },
    );
  };

  const uploadResult = await requestLineApi(
    token,
    `${dataApiBase}/v2/bot/richmenu/${encodeURIComponent(richMenuId)}/content`,
    {
      method: "POST",
      headers: { "Content-Type": mime },
      body: new Uint8Array(image),
    },
  );
  if (!uploadResult.ok) {
    await cleanupCreated();
    return {
      ok: false,
      error: `上傳圖文選單圖片失敗：${uploadResult.error}`,
    };
  }

  const setDefaultResult = await requestLineApi(
    token,
    `${apiBase}/v2/bot/user/all/richmenu/${encodeURIComponent(richMenuId)}`,
    { method: "POST" },
  );
  if (!setDefaultResult.ok) {
    await cleanupCreated();
    return {
      ok: false,
      error: `設定預設圖文選單失敗：${setDefaultResult.error}`,
    };
  }

  return { ok: true, richMenuId };
}
