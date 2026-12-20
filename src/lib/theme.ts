export type ThemeColors = {
  primary: string;
  secondary: string;
  background: string;
  categoryColors: string[];
};

export const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

// 預設主題＝帑娜目前配色
export const DEFAULT_THEME: ThemeColors = {
  primary: "#4a372f",
  secondary: "#c48f88",
  background: "#faf6f2",
  categoryColors: ["#e3c4bd", "#c9a26b", "#a8b99a", "#b3a0c0", "#cbb49a"],
};

export type ThemePreset = {
  id: string;
  label: string;
  colors: ThemeColors;
};

export const THEME_PRESETS: ThemePreset[] = [
  { id: "nuna", label: "奶茶可可", colors: DEFAULT_THEME },
  {
    id: "sage",
    label: "鼠尾草綠",
    colors: {
      primary: "#3f5646",
      secondary: "#86a58c",
      background: "#f5f8f4",
      categoryColors: ["#b9cdb4", "#d7c39a", "#a8c7b0", "#c9b8d6", "#d9c7b0"],
    },
  },
  {
    id: "rose",
    label: "乾燥玫瑰",
    colors: {
      primary: "#5c3640",
      secondary: "#c98c96",
      background: "#faf3f4",
      categoryColors: ["#e5b9bf", "#d8b98a", "#a9c2a2", "#c4afd0", "#d9c1b1"],
    },
  },
  {
    id: "mist",
    label: "霧藍灰",
    colors: {
      primary: "#3c4c5c",
      secondary: "#8fa6b8",
      background: "#f4f6f8",
      categoryColors: ["#b9c8d6", "#d6c29e", "#a9c0b2", "#c0b8d4", "#cfc5b8"],
    },
  },
];

export function normalizeHex(
  value: string | null | undefined,
  fallback: string,
): string {
  const trimmed = (value ?? "").trim();
  return HEX_COLOR_PATTERN.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

export function normalizeCategoryColors(
  value: string[] | null | undefined,
): string[] {
  const list = Array.isArray(value) ? value : [];
  return Array.from({ length: 5 }, (_, index) =>
    normalizeHex(list[index], DEFAULT_THEME.categoryColors[index]),
  );
}

// 產生注入到 <html> 的 CSS 主題變數；其餘語意變數（--ink-soft、--soft、--line 等）在 globals.css 由這些值推導
export function buildThemeCssVars(
  colors: Partial<ThemeColors> | null | undefined,
): Record<string, string> {
  const primary = normalizeHex(colors?.primary, DEFAULT_THEME.primary);
  const secondary = normalizeHex(colors?.secondary, DEFAULT_THEME.secondary);
  const background = normalizeHex(colors?.background, DEFAULT_THEME.background);
  const categoryColors = normalizeCategoryColors(colors?.categoryColors);

  return {
    "--brand": primary,
    "--brand-soft": secondary,
    "--bg": background,
    "--ink": primary,
    "--cat-1": categoryColors[0],
    "--cat-2": categoryColors[1],
    "--cat-3": categoryColors[2],
    "--cat-4": categoryColors[3],
    "--cat-5": categoryColors[4],
  };
}

// 分類色條改讀主題變數，不再寫死色碼
export function getCategoryColorVar(index: number): string {
  return `var(--cat-${(index % 5) + 1})`;
}
