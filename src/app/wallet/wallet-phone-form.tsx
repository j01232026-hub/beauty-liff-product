"use client";

import { useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import styles from "./wallet.module.css";

export default function WalletPhoneForm({
  initialPhone,
}: {
  initialPhone: string | null;
}) {
  const [phone, setPhone] = useState(initialPhone ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      const response = await fetch("/api/auth/line/phone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error ?? "更新手機失敗，請稍後再試。");
        return;
      }
      setNotice("已更新手機號碼。");
      window.setTimeout(() => window.location.reload(), 600);
    } catch {
      setError("更新手機失敗，請檢查網路後再試。");
    } finally {
      setPending(false);
    }
  };

  return (
    <form className={styles.phoneForm} onSubmit={handleSubmit}>
      <label className={styles.phoneField}>
        <span className={styles.fieldLabel}>
          手機號碼{initialPhone ? "" : "（尚未填寫，預約時需要）"}
        </span>
        <input
          className={styles.input}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="0912345678"
          maxLength={20}
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          disabled={pending}
        />
      </label>
      <BusyButton
        type="submit"
        className={styles.phoneButton}
        busy={pending}
        busyText="儲存中…"
      >
        {initialPhone ? "更新手機" : "補填手機"}
      </BusyButton>
      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={styles.formSuccess} role="status">
          {notice}
        </p>
      )}
    </form>
  );
}
