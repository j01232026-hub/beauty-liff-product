import type { PriceFields } from "./price-format";

const amountFormatter = new Intl.NumberFormat("zh-TW");

function formatAmount(value: number): string {
  return `NT$ ${amountFormatter.format(value)}`;
}

// 顯示價格覆寫格式：只填數字或「300 起」時自動補 NT$ 前綴與千分位；
// 已含 NT$ 或 $ 時不重複加前綴。
export function formatPriceOverride(
  priceOverride?: string | null,
): string | null {
  const text = typeof priceOverride === "string" ? priceOverride.trim() : "";
  if (!text) return null;
  if (/NT\s*\$|NT＄|[$＄]/i.test(text)) return text;
  if (!/\d/.test(text)) return text;
  const normalized = text.replace(/(\d)(?=起)/g, "$1 ");
  const formatted = normalized.replace(/\d+(?:\.\d+)?/g, (match) => {
    const value = Number(match);
    if (!Number.isFinite(value)) return match;
    return amountFormatter.format(value);
  });
  return `NT$ ${formatted}`;
}

// 客人端作品卡與作品詳情使用的價格顯示：
// 有填「顯示價格覆寫」時優先顯示覆寫文字；否則依對應服務的價格型態顯示。
// 沒有對應服務且沒有覆寫時回傳 null（不顯示價格）。
export function formatPortfolioPrice(
  service: PriceFields | null,
  priceOverride?: string | null,
): string | null {
  const override = formatPriceOverride(priceOverride);
  if (override) return override;
  if (!service) return null;

  const price = service.price;
  switch (service.price_type) {
    case "starting":
      return price !== null && price !== undefined
        ? `${formatAmount(price)} 起`
        : null;
    case "range":
      if (price !== null && price !== undefined) {
        return service.price_max !== null && service.price_max !== undefined
          ? `${formatAmount(price)}–${amountFormatter.format(service.price_max)}`
          : `${formatAmount(price)} 起`;
      }
      return null;
    case "dual":
      if (price !== null && price !== undefined) {
        return `${formatAmount(price)} 起`;
      }
      return service.price_male !== null && service.price_male !== undefined
        ? `${formatAmount(service.price_male)} 起`
        : null;
    case "trial": {
      const trialPrice = service.trial_price;
      if (trialPrice !== null && trialPrice !== undefined) {
        return formatAmount(trialPrice);
      }
      return price !== null && price !== undefined ? formatAmount(price) : null;
    }
    case "quote":
      return "現場報價";
    case "fixed":
      return price !== null && price !== undefined ? formatAmount(price) : null;
    default:
      return price !== null && price !== undefined ? formatAmount(price) : null;
  }
}

export function buildPortfolioBookingNote(
  title: string | null | undefined,
  imageUrl: string | null | undefined,
): string {
  const lines = [`想預約款式：${title?.trim() || "作品欣賞"}`];
  const trimmedImageUrl = imageUrl?.trim();
  if (trimmedImageUrl) {
    lines.push(`作品代表圖：${trimmedImageUrl}`);
  }
  return lines.join("\n").slice(0, 500);
}
