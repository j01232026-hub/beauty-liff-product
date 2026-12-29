import {
  resolveHeaderBannerId,
  type HeaderBannerId,
} from "./header-background";
import type { ThemeColors } from "./theme";

export type RichMenuBuiltinId = HeaderBannerId;

export type RichMenuBuiltinDefinition = {
  id: RichMenuBuiltinId;
  presetId: string;
  presetLabel: string;
  label: string;
  fileName: string;
  src: string;
};

// 四張內建圖文選單（2500×1686、≤1MB），檔名一律英文避免中文路徑問題
export const RICH_MENU_BUILTINS: RichMenuBuiltinDefinition[] = [
  {
    id: "milk-tea",
    presetId: "nuna",
    presetLabel: "奶茶可可",
    label: "奶茶可可",
    fileName: "rich-menu-milk-tea.jpg",
    src: "/rich-menu/rich-menu-milk-tea.jpg",
  },
  {
    id: "sage",
    presetId: "sage",
    presetLabel: "鼠尾草綠",
    label: "鼠尾草綠",
    fileName: "rich-menu-sage.jpg",
    src: "/rich-menu/rich-menu-sage.jpg",
  },
  {
    id: "rose",
    presetId: "rose",
    presetLabel: "乾燥玫瑰",
    label: "乾燥玫瑰",
    fileName: "rich-menu-rose.jpg",
    src: "/rich-menu/rich-menu-rose.jpg",
  },
  {
    id: "mist",
    presetId: "mist",
    presetLabel: "霧藍灰",
    label: "霧藍灰",
    fileName: "rich-menu-mist.jpg",
    src: "/rich-menu/rich-menu-mist.jpg",
  },
];

export function getRichMenuBuiltin(
  id: RichMenuBuiltinId,
): RichMenuBuiltinDefinition {
  return (
    RICH_MENU_BUILTINS.find((item) => item.id === id) ?? RICH_MENU_BUILTINS[0]
  );
}

// 與表頭背景、內建 Logo 共用同一套主題配色對應（自訂配色取最接近的預設色系）
export function resolveRichMenuBuiltinId(
  colors: ThemeColors,
): RichMenuBuiltinId {
  return resolveHeaderBannerId(colors);
}

export function getRichMenuBuiltinByColors(
  colors: ThemeColors,
): RichMenuBuiltinDefinition {
  return getRichMenuBuiltin(resolveRichMenuBuiltinId(colors));
}
