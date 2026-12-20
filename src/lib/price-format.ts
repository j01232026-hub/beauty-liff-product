export type PriceFields = {
  price_type: string;
  price: number | null;
  price_male: number | null;
  price_max: number | null;
  trial_price: number | null;
};

const priceFormatter = new Intl.NumberFormat("zh-TW");

function formatAmount(value: number | null): string {
  if (value === null || value === undefined) return "—";
  return `NT$ ${priceFormatter.format(value)}`;
}

// 價格顯示格式（依後台 price_type 規則）
export function formatServicePrice(service: PriceFields): string {
  switch (service.price_type) {
    case "dual":
      return `${formatAmount(service.price)}（女）／${formatAmount(service.price_male)}（男）`;
    case "starting":
      return `${formatAmount(service.price)} 起`;
    case "range":
      return `${formatAmount(service.price)}–${formatAmount(service.price_max).replace("NT$ ", "")}`;
    case "trial":
      return `${formatAmount(service.price)}（體驗價 ${formatAmount(service.trial_price)}）`;
    case "quote":
      return "諮詢報價";
    case "fixed":
    default:
      return formatAmount(service.price);
  }
}
