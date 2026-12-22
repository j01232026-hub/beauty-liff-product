"use client";

import { useState } from "react";
import BusyButton from "@/components/busy-button";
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

const AVATAR_TONES = [
  styles.tonePeach,
  styles.toneSage,
  styles.toneRose,
  styles.toneSky,
  styles.toneCream,
];

function formatDeadlineCountdown(value: string | null): string | null {
  if (!value) return null;
  const diffMs = new Date(value).getTime() - Date.now();
  if (Number.isNaN(diffMs)) return null;
  if (diffMs <= 0) return "已截止";
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `剩餘 ${days} 天 ${hours} 小時`;
  if (hours > 0) return `剩餘 ${hours} 小時 ${minutes} 分`;
  return `剩餘 ${minutes} 分`;
}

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
    let result;
    try {
      result = await action();
    } catch {
      setNotice({ type: "error", text: "操作失敗，請檢查網路後再試。" });
      return;
    } finally {
      setPendingId(null);
    }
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
          <p className={styles.emptyTitle}>目前沒有候補</p>
          <p className={styles.emptyText}>
            額滿時段有客人登記候補，或空位釋出時，會出現在這裡。
          </p>
        </div>
      ) : (
        <div className={styles.list}>
          {items.map((item, index) => {
            const pending = pendingId === item.id;
            const avatarTone = AVATAR_TONES[index % AVATAR_TONES.length];
            const initial = item.avatarInitial || "客";
            const countdown =
              item.status === "offered"
                ? formatDeadlineCountdown(item.claimDeadline)
                : null;
            return (
              <article key={item.id} className={styles.card}>
                <div className={styles.cardTop}>
                  <span className={`${styles.avatar} ${avatarTone}`}>
                    {initial}
                  </span>
                  <div className={styles.identity}>
                    <h2 className={styles.name}>{item.customerName}</h2>
                    <p className={styles.subline}>
                      {item.serviceName}・{item.date}
                    </p>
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

                <div className={styles.slotBox}>
                  <p className={styles.slotLabel}>鎖定時段</p>
                  <p className={styles.slotTime}>
                    {item.date} {item.desiredStart}–{item.desiredEnd}
                  </p>
                  <p className={styles.slotMeta}>
                    {item.durationMinutes} 分鐘
                    {item.phone ? `・${item.phone}` : ""}
                  </p>
                </div>

                {item.status === "offered" ? (
                  <div className={styles.statusRow}>
                    <p className={styles.highlight}>
                      認領期限：
                      {item.claimDeadline
                        ? formatTaipeiDateTime(item.claimDeadline)
                        : "—"}
                      {item.staffName ? `・${item.staffName}` : ""}
                    </p>
                    {countdown && (
                      <span className={styles.countdown}>{countdown}</span>
                    )}
                  </div>
                ) : (
                  <p className={styles.rank}>候補第 {item.rank ?? 1} 位</p>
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
                    <BusyButton
                      type="button"
                      className={styles.secondaryButton}
                      busy={pending}
                      onClick={() =>
                        runAction(item.id, () =>
                          releaseWaitlistOfferAction({ entryId: item.id }),
                        )
                      }
                    >
                      釋出給下一位
                    </BusyButton>
                  </div>
                ) : (
                  <div className={styles.actions}>
                    <BusyButton
                      type="button"
                      className={styles.primaryButton}
                      busy={pending}
                      disabled={!item.canManualOffer}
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
                      手動通知
                    </BusyButton>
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
