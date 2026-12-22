"use client";

import { useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import { submitTransferLast5Action } from "./actions";
import styles from "../../[serviceId]/booking.module.css";

export function CopyAccountButton({ account }: { account: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(account);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = account;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // 忽略複製失敗
    }
  };

  return (
    <button type="button" className={styles.copyButton} onClick={handleCopy}>
      {copied ? "已複製" : "複製帳號"}
    </button>
  );
}

export default function DepositPayPanel({
  appointmentId,
  initialStatus,
  initialLast5,
  duePassed,
}: {
  appointmentId: string;
  initialStatus: "pending" | "submitted";
  initialLast5: string;
  duePassed: boolean;
}) {
  const [status, setStatus] = useState<"pending" | "submitted">(initialStatus);
  const [last5, setLast5] = useState("");
  const [savedLast5, setSavedLast5] = useState(initialLast5);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!/^\d{5}$/.test(last5)) {
      setError("請輸入 5 位數字的匯款帳號末五碼。");
      return;
    }
    setPending(true);
    try {
      const result = await submitTransferLast5Action({
        appointmentId,
        last5,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSavedLast5(last5);
      setStatus("submitted");
    } catch {
      setError("送出失敗，請檢查網路後再試。");
    } finally {
      setPending(false);
    }
  };

  if (status === "submitted") {
    return (
      <section className={styles.depositPanel} aria-label="訂金末五碼狀態">
        <p className={styles.depositSubmittedTitle}>已送出，店家核對中</p>
        <p className={styles.depositSubmittedText}>
          已收到您填寫的末五碼：{savedLast5 || "—"}
          <br />
          店家確認款項後會寄信通知您，請耐心等候。
        </p>
      </section>
    );
  }

  return (
    <section className={styles.depositPanel} aria-label="填寫匯款末五碼">
      <h2 className={styles.depositPanelTitle}>填寫匯款帳號末五碼</h2>
      {duePassed ? (
        <p className={styles.errorBox} role="alert">
          已超過匯款期限，預約將自動取消，請重新預約。
        </p>
      ) : (
        <form className={styles.depositForm} onSubmit={handleSubmit}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>匯款帳號末五碼</span>
            <input
              className={styles.input}
              value={last5}
              onChange={(event) =>
                setLast5(event.target.value.replace(/\D/g, "").slice(0, 5))
              }
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={5}
              placeholder="例如 48213"
              aria-label="匯款帳號末五碼"
            />
          </label>
          {error && (
            <p className={styles.errorBox} role="alert">
              {error}
            </p>
          )}
          <BusyButton
            type="submit"
            className={styles.depositSubmitButton}
            busy={pending}
          >
            送出核對
          </BusyButton>
        </form>
      )}
    </section>
  );
}
