import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "帑娜美學 NUNA STUDIO",
  description: "帑娜美學 NUNA STUDIO 線上預約系統建置中",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-Hant">
      <body>{children}</body>
    </html>
  );
}
