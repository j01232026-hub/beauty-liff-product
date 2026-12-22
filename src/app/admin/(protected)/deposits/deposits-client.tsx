"use client";

import { useState } from "react";
import BusyButton from "@/components/busy-button";
import {
  DEPOSIT_STATUSES,
  DEPOSIT_STATUS_LABELS,
  formatTaipeiDateTime,
  normalizeDepositStatus,
  type DepositStatus,
} from "@/lib/deposit";
import {
  confirmDepositAction,
  markDepositRefundedAction,
  rejectDepositAction,
  updateDepositStatusAction,
  waiveDepositAction,
} from "./actions";
import styles from "./deposits.module.css";

export type DepositCardItem = {
  id: string;
  customerName: string;
  serviceName: string;
  startsAt: string;
  depositAmount: number;
  depositStatus: string;
  transferLast5: string | null;
  depositDueAt: string | null;
  depositRefundedAt: string | null;
  source: string;
  hasEmail: boolean;
};

type Notice = { type: "success" | "error"; text: string } | null;

const AVATAR_TONES = [
  styles.tonePeach,
  styles.toneSage,
  styles.toneRose,
  styles.toneSky,
  styles.toneCream,
];

function statusBadgeClass(status: DepositStatus): string {
  if (status === "submitted") return styles.badgeRed;
  if (status === "confirmed") return styles.badgeGreen;
  if (status === "pending") return styles.badgePink;
  return styles.badgeGray;
}

function formatDueCountdown(dueAt: string | null): string | null {
  if (!dueAt) return null;
  const diffMs = new Date(dueAt).getTime() - Date.now();
  if (Number.isNaN(diffMs)) return null;
  if (diffMs <= 0) return "已逾時";
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `剩餘 ${days} 天 ${hours} 小時`;
  if (hours > 0) return `剩餘 ${hours} 小時 ${minutes} 分`;
  return `剩餘 ${minutes} 分`;
}

export default function DepositsClient({
  initialItems,
  manualItems,
}: {
  initialItems: DepositCardItem[];
  manualItems: DepositCardItem[];
}) {
  const [items] = useState(initialItems);
  const [manual, setManual] = useState(manualItems);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const runAction = async (
    id: string,
    action: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>,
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
    setNotice({ type: "success", text: result.message ?? "已更新。" });
    window.setTimeout(() => window.location.reload(), 600);
  };

  const handleManualStatus = async (id: string, status: DepositStatus) => {
    setManual((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              depositStatus: status,
            }
          : item,
      ),
    );
    await runAction(id, () =>
      updateDepositStatusAction({ appointmentId: id, depositStatus: status }),
    );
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
          <p className={styles.emptyTitle}>目前沒有待處理的訂金</p>
          <p className={styles.emptyText}>
            旺季期間客人送出匯款末五碼後，會出現在這裡等待核對。
          </p>
        </div>
      ) : (
        <div className={styles.list}>
          {items.map((item, index) => {
            const status = normalizeDepositStatus(item.depositStatus);
            const pending = pendingId === item.id;
            const isMuted =
              status !== "submitted" && status !== "pending";
            const avatarTone = AVATAR_TONES[index % AVATAR_TONES.length];
            const initial = Array.from(item.customerName.trim())[0] ?? "客";
            const dueCountdown =
              status === "pending" ? formatDueCountdown(item.depositDueAt) : null;
            return (
              <article
                key={item.id}
                className={
                  isMuted ? `${styles.card} ${styles.cardMuted}` : styles.card
                }
              >
                <div className={styles.cardTop}>
                  <div className={styles.person}>
                    <span
                      className={`${styles.avatar} ${avatarTone}`}
                      aria-hidden="true"
                    >
                      {initial}
                    </span>
                    <div className={styles.personInfo}>
                      <h2 className={styles.customerName}>{item.customerName}</h2>
                      <p className={styles.cardMeta}>
                        {item.serviceName}・{formatTaipeiDateTime(item.startsAt)}
                      </p>
                    </div>
                  </div>
                  <span className={`${styles.badge} ${statusBadgeClass(status)}`}>
                    {status === "refunded" && !item.depositRefundedAt
                      ? "待退款"
                      : DEPOSIT_STATUS_LABELS[status]}
                  </span>
                </div>

                <dl className={styles.metaList}>
                  <div className={styles.metaRow}>
                    <dt>訂金</dt>
                    <dd className={styles.amountValue}>
                      NT$ {item.depositAmount.toLocaleString("zh-TW")}
                    </dd>
                  </div>
                  <div className={styles.metaRow}>
                    <dt>匯款末五碼</dt>
                    <dd className={styles.last5Value}>{item.transferLast5 || "—"}</dd>
                  </div>
                  {status === "pending" && (
                    <div className={styles.metaRow}>
                      <dt>匯款期限</dt>
                      <dd className={styles.dueBlock}>
                        <span>
                          {item.depositDueAt
                            ? formatTaipeiDateTime(item.depositDueAt)
                            : "—"}
                        </span>
                        {dueCountdown && (
                          <span className={styles.dueCountdown}>
                            {dueCountdown}
                          </span>
                        )}
                      </dd>
                    </div>
                  )}
                  {!item.hasEmail && (
                    <div className={styles.metaRow}>
                      <dt>Email</dt>
                      <dd className={styles.metaValue}>無 Email</dd>
                    </div>
                  )}
                </dl>

                {(status === "pending" || status === "submitted") && (
                  <div className={styles.actions}>
                    {status === "submitted" && (
                      <>
                        <BusyButton
                          type="button"
                          className={styles.primaryButton}
                          busy={pending}
                          onClick={() =>
                            runAction(item.id, () =>
                              confirmDepositAction({ appointmentId: item.id }),
                            )
                          }
                        >
                          確認收到
                        </BusyButton>
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          disabled={pending}
                          onClick={() =>
                            runAction(item.id, () =>
                              rejectDepositAction({ appointmentId: item.id }),
                            )
                          }
                        >
                          查無此款
                        </button>
                      </>
                    )}
                    <BusyButton
                      type="button"
                      className={styles.waiveButton}
                      busy={pending}
                      onClick={() =>
                        runAction(item.id, () =>
                          waiveDepositAction({ appointmentId: item.id }),
                        )
                      }
                    >
                      免收訂金
                    </BusyButton>
                  </div>
                )}

                {status === "confirmed" && (
                  <p className={styles.confirmedNote}>已確認收款</p>
                )}

                {status === "refunded" && !item.depositRefundedAt && (
                  <div className={styles.actions}>
                    <BusyButton
                      type="button"
                      className={styles.primaryButton}
                      busy={pending}
                      onClick={() =>
                        runAction(item.id, () =>
                          markDepositRefundedAction({ appointmentId: item.id }),
                        )
                      }
                    >
                      標記已退款
                    </BusyButton>
                  </div>
                )}
                {status === "refunded" && item.depositRefundedAt && (
                  <p className={styles.confirmedNote}>已退款</p>
                )}

                {status !== "submitted" && status !== "refunded" && (
                  <div className={styles.manualRow}>
                    <label className={styles.manualLabel}>
                      <span>手動改狀態</span>
                      <select
                        className={styles.select}
                        value={DEPOSIT_STATUSES.includes(status) ? status : "none"}
                        disabled={pending}
                        onChange={(event) =>
                          runAction(item.id, () =>
                            updateDepositStatusAction({
                              appointmentId: item.id,
                              depositStatus: event.target.value,
                            }),
                          )
                        }
                      >
                        {DEPOSIT_STATUSES.map((value) => (
                          <option key={value} value={value}>
                            {DEPOSIT_STATUS_LABELS[value]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {manual.length > 0 && (
        <section className={styles.manualSection}>
          <h2 className={styles.sectionTitle}>手動預約／其他預約調整</h2>
          <p className={styles.sectionHint}>
            手動建立的預約預設免付訂金（waived），可在此調整。
          </p>
          <div className={styles.list}>
            {manual.map((item, index) => {
              const status = normalizeDepositStatus(item.depositStatus);
              const pending = pendingId === item.id;
              const avatarTone = AVATAR_TONES[index % AVATAR_TONES.length];
              const initial = Array.from(item.customerName.trim())[0] ?? "客";
              return (
                <article
                  key={item.id}
                  className={`${styles.card} ${styles.cardMuted}`}
                >
                  <div className={styles.cardTop}>
                    <div className={styles.person}>
                      <span
                        className={`${styles.avatar} ${avatarTone}`}
                        aria-hidden="true"
                      >
                        {initial}
                      </span>
                      <div className={styles.personInfo}>
                        <h2 className={styles.customerName}>
                          {item.customerName}
                        </h2>
                        <p className={styles.cardMeta}>
                          {item.serviceName}・
                          {formatTaipeiDateTime(item.startsAt)}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`${styles.badge} ${statusBadgeClass(status)}`}
                    >
                      {DEPOSIT_STATUS_LABELS[status]}
                    </span>
                  </div>
                  <div className={styles.manualRow}>
                    <label className={styles.manualLabel}>
                      <span>訂金狀態</span>
                      <select
                        className={styles.select}
                        value={status}
                        disabled={pending}
                        onChange={(event) =>
                          handleManualStatus(
                            item.id,
                            event.target.value as DepositStatus,
                          )
                        }
                      >
                        {DEPOSIT_STATUSES.map((value) => (
                          <option key={value} value={value}>
                            {DEPOSIT_STATUS_LABELS[value]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
