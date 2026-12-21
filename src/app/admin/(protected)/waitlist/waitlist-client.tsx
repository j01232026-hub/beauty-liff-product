"use client";

import { useState } from "react";
import { formatTaipeiDateTime } from "@/lib/deposit";
import {
  cancelAdminWaitlistEntryAction,
  manualNotifyWaitlistEntryAction,
  releaseWaitlistOfferAction,
} from "./actions";
import styles from "./waitlist.module.css";

export type AdminWaitlistItem = {
  id: string;
  customerName: string;
  avatarInitial: string;
  phone: string;
  serviceName: string;
  date: string;
  desiredStart: string;
  desiredEnd: string;
  durationMinutes: number;
  status: "waiting" | "offered";
  rank: number | null;
  claimDeadline: string | null;
  claimToken: string | null;
  offeredStart: string | null;
  staffName: string | null;
  canManualOffer: boolean;
};

type Notice = { type: "success" | "error"; text: string } | null;

export default function WaitlistClient({
  initialItems,
}: {
  initialItems: AdminWaitlistItem[];
}) {
  const [items] = useState(initialItems);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const runAction = async (
    id: string,
    action: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>,
  ) => {
    if (pendingId) return;
    setPendingId(id);
    setNotice(null);
    const result = await action();
    setPendingId(null);
    if (!result.ok) {
      setNotice({ type: "error", text: result.error });
      return;
    }
    setNotice({ type: "success", text: result.message });
    window.setTimeout(() => window.location.reload(), 600);
  };

  const copyClaimLink = async (item: AdminWaitlistItem) => {
    if (!item.claimToken) return;
    const url = `${window.location.origin}/waitlist/claim/${item.claimToken}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = url;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      setNotice({ type: "success", text: "已複製認領連結。" });
    } catch {
      setNotice({ type: "error", text: "複製失敗，請確認瀏覽器已允許存取剪貼簿。" });
    }
  };

  return (
    <div className={styles.wrap}>
      {notice && (
        <p
          className={
            notice.type === "success" ? styles.noticeSuccess : styles.noticeError
          }
          role="status"
        >
          {notice.text}
        </p>
      )}

      {items.length === 0 ? (
        <div className={styles.emptyCard}>
          <p className={styles.emptyTitle}>目前沒有候補名單</p>
          <p className={styles.emptyText}>
            額滿時段有客人登記候補，或空位釋出時，會出現在這裡。
          </p>
        </div>
      ) : (
        <div className={styles.list}>
          {items.map((item) => {
            const pending = pendingId === item.id;
            return (
              <article key={item.id} className={styles.card}>
                <div className={styles.cardTop}>
                  <span className={styles.avatar}>{item.avatarInitial}</span>
                  <div className={styles.identity}>
                    <h2 className={styles.name}>{item.customerName}</h2>
                    <p className={styles.phone}>{item.phone || "—"}</p>
                  </div>
                  <span
                    className={
                      item.status === "offered"
                        ? styles.badgeOffered
                        : styles.badgeWaiting
                    }
                  >
                    {item.status === "offered" ? "認領中" : "候補中"}
                  </span>
                </div>

                <p className={styles.line}>
                  {item.serviceName}・{item.date}
                </p>
                <p className={styles.line}>
                  固定時段 {item.desiredStart}–{item.desiredEnd}（
                  {item.durationMinutes}分鐘）
                </p>
                {item.status === "offered" ? (
                  <p className={styles.highlight}>
                    認領期限：
                    {item.claimDeadline
                      ? formatTaipeiDateTime(item.claimDeadline)
                      : "—"}
                    {item.staffName ? `・${item.staffName}` : ""}
                  </p>
                ) : (
                  <p className={styles.rank}>
                    候補第 {item.rank ?? 1} 位
                  </p>
                )}

                {item.status === "offered" ? (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      onClick={() => copyClaimLink(item)}
                    >
                      複製認領連結
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      disabled={pending}
                      onClick={() =>
                        runAction(item.id, () =>
                          releaseWaitlistOfferAction({ entryId: item.id }),
                        )
                      }
                    >
                      {pending ? "處理中…" : "釋出給下一位"}
                    </button>
                  </div>
                ) : (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      disabled={pending || !item.canManualOffer}
                      title={
                        item.canManualOffer
                          ? undefined
                          : "目前沒有符合的空位"
                      }
                      onClick={() =>
                        runAction(item.id, () =>
                          manualNotifyWaitlistEntryAction({
                            entryId: item.id,
                          }),
                        )
                      }
                    >
                      {pending ? "處理中…" : "手動通知"}
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      disabled={pending}
                      onClick={() =>
                        runAction(item.id, () =>
                          cancelAdminWaitlistEntryAction({
                            entryId: item.id,
                          }),
                        )
                      }
                    >
                      取消候補
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
