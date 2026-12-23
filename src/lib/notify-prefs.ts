export type NotifyPrefKey = "booking" | "visit" | "promo";

export type NotifyPrefs = Record<NotifyPrefKey, boolean>;

export const NOTIFY_PREF_KEYS: NotifyPrefKey[] = ["booking", "visit", "promo"];

export const DEFAULT_NOTIFY_PREFS: NotifyPrefs = {
  booking: true,
  visit: true,
  promo: true,
};

// 資料庫 jsonb 或缺漏欄位一律補齊成完整三個開關（預設開啟）
export function normalizeNotifyPrefs(raw: unknown): NotifyPrefs {
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    booking: source.booking !== false,
    visit: source.visit !== false,
    promo: source.promo !== false,
  };
}

// API 輸入只接受 boolean；非物件或欄位型別錯誤回 null 讓呼叫端回 400
export function parseNotifyPrefsInput(raw: unknown): NotifyPrefs | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const result: NotifyPrefs = { ...DEFAULT_NOTIFY_PREFS };
  for (const key of NOTIFY_PREF_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const value = source[key];
    if (typeof value !== "boolean") return null;
    result[key] = value;
  }
  return result;
}
