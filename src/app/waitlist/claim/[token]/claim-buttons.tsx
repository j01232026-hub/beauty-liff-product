"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  claimWaitlistEntryAction,
  declineWaitlistEntryAction,
} from "./actions";
import styles from "./claim.module.css";

export default function ClaimButtons({ token }: { token: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<"claim" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);

  const handleClaim = async () => {
    if (pending || closed) return;
    setPending("claim");
    setError(null);
    try {
      const result = await claimWaitlistEntryAction({ token });
      if (!result.ok) {
        setError(result.error);
        if (
          result.code === "slot_taken" ||
          result.code === "expired" ||
          result.code === "invalid"
        ) {
          setClosed(true);
        }
        return;
      }
      if (result.appointmentId) {
        router.push(`/book/success/${result.appointmentId}`);
      } else {
        router.refresh();
      }
    } catch {
      setError("認領失敗，請檢查網路後再試。");
    } finally {
      setPending(null);
    }
  };

  const handleDecline = async () => {
    if (pending) return;
    setPending("decline");
    setError(null);
    try {
      const result = await declineWaitlistEntryAction({ token });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    } catch {
      setError("操作失敗，請檢查網路後再試。");
    } finally {
      setPending(null);
    }
  };

  return (
    <div className={styles.actionsWrap}>
      {error && (
        <p className={styles.errorBox} role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className={styles.primaryButton}
        disabled={pending !== null || closed}
        onClick={handleClaim}
      >
        {pending === "claim" ? "處理中…" : "我要預約這個時段"}
      </button>
      <button
        type="button"
        className={styles.secondaryButton}
        disabled={pending !== null || closed}
        onClick={handleDecline}
      >
        {pending === "decline" ? "處理中…" : "放棄，給下一位"}
      </button>
    </div>
  );
}
