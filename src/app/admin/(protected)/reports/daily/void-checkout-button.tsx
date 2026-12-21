"use client";

import { useState } from "react";
import { voidCheckoutAction } from "../../checkout/actions";
import styles from "./reports.module.css";

export default function VoidCheckoutButton({
  checkoutId,
}: {
  checkoutId: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleVoid = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await voidCheckoutAction({ checkoutId });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    window.location.reload();
  };

  if (!confirming) {
    return (
      <button
        type="button"
        className={styles.voidButton}
        onClick={() => setConfirming(true)}
      >
        作廢
      </button>
    );
  }

  return (
    <div className={styles.confirmBox}>
      <p className={styles.confirmText}>
        作廢後不計入營收，預約會回到已確認。
      </p>
      <div className={styles.confirmActions}>
        <button
          type="button"
          className={styles.confirmCancelButton}
          onClick={() => setConfirming(false)}
          disabled={pending}
        >
          取消
        </button>
        <button
          type="button"
          className={styles.confirmVoidButton}
          onClick={handleVoid}
          disabled={pending}
        >
          {pending ? "處理中…" : "確認作廢"}
        </button>
      </div>
      {error && (
        <p className={styles.errorText} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
