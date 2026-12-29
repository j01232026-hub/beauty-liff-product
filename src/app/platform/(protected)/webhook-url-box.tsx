"use client";

import { useEffect, useRef, useState } from "react";
import styles from "../platform.module.css";

export default function WebhookUrlBox({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const showCopied = () => {
    setCopied(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 2200);
  };

  const fallbackCopy = () => {
    const textarea = document.createElement("textarea");
    textarea.value = url;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(textarea);
    if (!ok) throw new Error("copy_failed");
  };

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        fallbackCopy();
      }
      showCopied();
    } catch {
      try {
        fallbackCopy();
        showCopied();
      } catch {
        setCopied(false);
      }
    }
  };

  return (
    <div className={styles.webhookBox}>
      <div className={styles.webhookHead}>
        <span className={styles.webhookLabel}>LINE Webhook URL</span>
        <button
          type="button"
          className={`${styles.copyButton} ${
            copied ? styles.copyButtonCopied : ""
          }`}
          onClick={() => void handleCopy()}
          aria-label="複製 Webhook URL"
        >
          {copied ? "已複製" : "複製 URL"}
        </button>
      </div>
      <code className={styles.webhookUrl}>{url}</code>
      <p className={styles.webhookHint}>
        請貼到 LINE Developers Console 該店 Messaging API channel 的 Webhook
        URL，並開啟「Use webhook」。
      </p>
    </div>
  );
}
