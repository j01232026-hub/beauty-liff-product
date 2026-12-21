"use client";

import { useState } from "react";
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

function statusBadgeClass(status: DepositStatus): string {
  if (status === "confirmed") return styles.badgeGreen;
  if (status === "submitted") return styles.badgeRed;
  if (status === "pending" || status === "refunded") return styles.badgeAmber;
  if (status === "forfeited" || status === "expired") return styles.badgeGray;
  return styles.badgeGray;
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
    const result = await action();
    setPendingId(null);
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
          {items.map((item) => {
            const status = normalizeDepositStatus(item.depositStatus);
            const pending = pendingId === item.id;
            return (
              <article key={item.id} className={styles.card}>
                <div className={styles.cardTop}>
                  <div>
                    <h2 className={styles.customerName}>{item.customerName}</h2>
                    <p className={styles.cardMeta}>
                      {item.serviceName}・{formatTaipeiDateTime(item.startsAt)}
                    </p>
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
                    <dd>NT$ {item.depositAmount.toLocaleString("zh-TW")}</dd>
                  </div>
                  <div className={styles.metaRow}>
                    <dt>匯款末五碼</dt>
                    <dd>{item.transferLast5 || "—"}</dd>
                  </div>
                  {status === "pending" && (
                    <div className={styles.metaRow}>
                      <dt>匯款期限</dt>
                      <dd>
                        {item.depositDueAt
                          ? formatTaipeiDateTime(item.depositDueAt)
                          : "—"}
                      </dd>
                    </div>
                  )}
                  {!item.hasEmail && (
                    <div className={styles.metaRow}>
                      <dt>Email</dt>
                      <dd>無 Email</dd>
                    </div>
                  )}
                </dl>

                {(status === "pending" || status === "submitted") && (
                  <div className={styles.actions}>
                    {status === "submitted" && (
                      <>
                        <button
                          type="button"
                          className={styles.primaryButton}
                          disabled={pending}
                          onClick={() =>
                            runAction(item.id, () =>
                              confirmDepositAction({ appointmentId: item.id }),
                            )
                          }
                        >
                          {pending ? "處理中…" : "確認收到"}
                        </button>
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
                    <button
                      type="button"
                      className={styles.waiveButton}
                      disabled={pending}
                      onClick={() =>
                        runAction(item.id, () =>
                          waiveDepositAction({ appointmentId: item.id }),
                        )
                      }
                    >
                      {pending ? "處理中…" : "免收訂金"}
                    </button>
                  </div>
                )}

                {status === "confirmed" && (
                  <p className={styles.confirmedNote}>已確認收款</p>
                )}

                {status === "refunded" && !item.depositRefundedAt && (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      disabled={pending}
                      onClick={() =>
                        runAction(item.id, () =>
                          markDepositRefundedAction({ appointmentId: item.id }),
                        )
                      }
                    >
                      {pending ? "處理中…" : "標記已退款"}
                    </button>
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
            {manual.map((item) => {
              const status = normalizeDepositStatus(item.depositStatus);
              const pending = pendingId === item.id;
              return (
                <article key={item.id} className={styles.card}>
                  <div className={styles.cardTop}>
                    <div>
                      <h2 className={styles.customerName}>
                        {item.customerName}
                      </h2>
                      <p className={styles.cardMeta}>
                        {item.serviceName}・
                        {formatTaipeiDateTime(item.startsAt)}
                      </p>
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
