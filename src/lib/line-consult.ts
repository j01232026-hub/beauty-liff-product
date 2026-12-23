export const LINE_CONSULT_MISSING_MESSAGE =
  "店家尚未設定 LINE 官方帳號，請直接來電或稍後再試。";

export const LINE_CONSULT_BLOCKED_MESSAGE =
  "無法開啟 LINE，請確認瀏覽器允許開啟新視窗後再試。";

export function normalizeLineOaId(raw: string | null | undefined): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
}

export function isValidLineOaIdInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return /^@[^\s/?#]+$/.test(trimmed);
}

export function buildLineConsultUrl(
  oaId: string,
  topic: string,
): string | null {
  const id = normalizeLineOaId(oaId);
  if (!id) return null;
  const label = topic.trim();
  const prefix = label ? `你好，我想諮詢：${label}` : "你好，我想諮詢";
  return `https://line.me/R/oaMessage/${id}/?${encodeURIComponent(prefix)}`;
}

export type LineConsultOpenResult = "opened" | "missing" | "blocked";

type LiffLike = {
  isInClient?: () => boolean;
  openWindow?: (options: { url: string; external: boolean }) => void;
};

// LIFF 內以外部瀏覽器開啟；非 LIFF 用新視窗開啟
export function openLineConsult(
  oaId: string,
  topic: string,
): LineConsultOpenResult {
  const url = buildLineConsultUrl(oaId, topic);
  if (!url) return "missing";

  const liff = (window as typeof window & { liff?: LiffLike }).liff;
  try {
    if (
      liff &&
      typeof liff.isInClient === "function" &&
      liff.isInClient() &&
      typeof liff.openWindow === "function"
    ) {
      liff.openWindow({ url, external: true });
      return "opened";
    }
  } catch {
    // LIFF 尚未初始化完成時退回一般新視窗開啟
  }

  const opened = window.open(url, "_blank");
  if (!opened) return "blocked";
  try {
    opened.opener = null;
  } catch {
    // 忽略跨網域 opener 設定失敗
  }
  return "opened";
}
