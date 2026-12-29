"use client";

import Link from "next/link";
import { useEffect, type CSSProperties } from "react";
import {
  autoReloadForStaleError,
  readErrorDiagnostic,
} from "@/lib/error-recovery";

const glassCardStyle: CSSProperties = {
  width: "100%",
  maxWidth: 460,
  padding: "28px 22px 24px",
  textAlign: "center",
  background: "rgba(255, 252, 249, 0.86)",
  WebkitBackdropFilter: "blur(12px) saturate(145%)",
  backdropFilter: "blur(12px) saturate(145%)",
  border: "1px solid rgba(255, 255, 255, 0.55)",
  borderRadius: 24,
  boxShadow:
    "inset 0 1px 0 rgba(255, 255, 255, 0.68), 0 10px 28px rgba(74, 55, 47, 0.1)",
};

const primaryButtonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minHeight: 44,
  padding: "0 20px",
  borderRadius: 999,
  fontSize: 14,
  fontFamily: "inherit",
  color: "#ffffff",
  background: "rgba(74, 55, 47, 0.88)",
  border: "1px solid rgba(255, 255, 255, 0.26)",
  cursor: "pointer",
};

const secondaryButtonStyle: CSSProperties = {
  ...primaryButtonStyle,
  color: "#4a372f",
  background: "rgba(255, 252, 249, 0.56)",
  border: "1px solid rgba(255, 255, 255, 0.55)",
  textDecoration: "none",
};

export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error("[global-error-boundary]", error);
    autoReloadForStaleError(error, "global");
  }, [error]);

  const diagnostic = readErrorDiagnostic(error);

  return (
    <html lang="zh-Hant">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 16,
          boxSizing: "border-box",
          background: "#faf6f2",
          color: "#4a372f",
          fontFamily:
            "'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei', system-ui, sans-serif",
        }}
      >
        <main style={glassCardStyle} role="alert">
          <p
            style={{
              margin: "0 0 8px",
              fontSize: 12,
              letterSpacing: "0.26em",
              color: "#b98b7a",
              fontFamily:
                "'Noto Serif TC', 'Songti TC', 'STSong', Georgia, serif",
            }}
          >
            NUNA BEAUTY
          </p>
          <h1
            style={{
              margin: 0,
              fontSize: 22,
              fontWeight: 600,
              lineHeight: 1.4,
              letterSpacing: "0.05em",
              fontFamily:
                "'Noto Serif TC', 'Songti TC', 'STSong', Georgia, serif",
            }}
          >
            頁面暫時無法載入
          </h1>
          <p style={{ margin: "10px 0 0", fontSize: 14, lineHeight: 1.7, color: "#7a6459" }}>
            可能是網路不穩，或系統剛剛更新版本。請重新載入頁面，或回到首頁再試一次。
          </p>
          {diagnostic.digest && (
            <p style={{ margin: "12px 0 0", fontSize: 12, color: "#7a6459" }}>
              錯誤代碼：{diagnostic.digest}
            </p>
          )}
          <div
            style={{
              marginTop: 20,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexWrap: "wrap",
              gap: 10,
            }}
          >
            <button
              type="button"
              style={primaryButtonStyle}
              onClick={() => window.location.reload()}
            >
              重新載入
            </button>
            <button
              type="button"
              style={secondaryButtonStyle}
              onClick={() => retry()}
            >
              再試一次
            </button>
            <Link href="/" style={secondaryButtonStyle}>
              回首頁
            </Link>
          </div>
        </main>
      </body>
    </html>
  );
}
