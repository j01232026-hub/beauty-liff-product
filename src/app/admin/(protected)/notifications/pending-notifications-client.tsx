"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import BusyButton from "@/components/busy-button";
import { isoToTaipeiParts } from "@/lib/calendar";
import {
  approvePendingNotificationAction,
  createTestQueueNotificationAction,
  skipPendingNotificationAction,
} from "./actions";
import type {
  AdminLineLogItem,
  AdminPendingNotificationItem,
  MonthlyUsageView,
} from "./types";
import styles from "./notifications.module.css";

type Notice = { type: "success" | "error"; text: string } | null;

const AVATAR_TONES = [
  styles.tonePeach,
  styles.toneSage,
  styles.toneRose,
  styles.toneSky,
  styles.toneCream,
];

function formatDateTime(iso: string): string {
  const parts = isoToTaipeiParts(iso);
  const dateParts = parts.date.split("-");
  if (dateParts.length !== 3) return `${parts.date} ${parts.time}`;
  return `${Number(dateParts[1])}/${Number(dateParts[2])} ${parts.time}`;
}

function operatorLabel(operator: string | null): string {
  if (!operator) return "—";
  if (operator === "auto") return "系統自動";
  if (operator === "admin") return "後台管理員";
  return operator;
}

export default function PendingNotificationsClient({
  items,
  recentLogs,
  usage,
  messagingEnabled,
  messagingDisabledText,
}: {
  items: AdminPendingNotificationItem[];
  recentLogs: AdminLineLogItem[];
  usage: MonthlyUsageView;
  messagingEnabled: boolean;
  messagingDisabledText: string;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<Notice>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [pendingKind, setPendingKind] = useState<"approve" | "skip" | null>(null);
  const [testPending, setTestPending] = useState(false);
  const quotaExhausted = usage.remaining <= 0;
  const approveBlocked = !messagingEnabled || quotaExhausted;

  const runAction = async (
    id: string,
    kind: "approve" | "skip",
    action: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>,
  ) => {
    if (pendingId) return;
    setPendingId(id);
    setPendingKind(kind);
    setNotice(null);
    let result;
    try {
      result = await action();
    } catch {
      setPendingId(null);
      setPendingKind(null);
      setNotice({ type: "error", text: "操作失敗，請檢查網路後再試。" });
      return;
    }
    if (!result.ok) {
      setNotice({ type: "error", text: result.error });
      setPendingId(null);
      setPendingKind(null);
      router.refresh();
      return;
    }
    setNotice({ type: "success", text: result.message });
    setPendingId(null);
    setPendingKind(null);
    router.refresh();
  };

  const handleTest = async () => {
    if (testPending) return;
    setTestPending(true);
    setNotice(null);
    let result;
    try {
      result = await createTestQueueNotificationAction();
    } catch {
      setTestPending(false);
      setNotice({ type: "error", text: "建立測試通知失敗，請檢查網路後再試。" });
      return;
    }
    setTestPending(false);
    if (!result.ok) {
      setNotice({ type: "error", text: result.error });
      return;
    }
    setNotice({ type: "success", text: result.message });
    router.refresh();
  };

  const percent =
    usage.limit > 0 ? Math.min(100, Math.round((usage.sent / usage.limit) * 100)) : 0;

  return (
    <div className={styles.wrap}>
      {notice && (
        <p
          className={
            notice.type === "success" ? styles.noticeSuccess : styles.noticeError
          }
          role={notice.type === "error" ? "alert" : "status"}
        >
          {notice.text}
        </p>
      )}

      <section className={styles.quotaCard}>
        <div className={styles.quotaHead}>
          <div>
            <p className={styles.quotaLabel}>本月 LINE 發送額度</p>
            <p className={styles.quotaValue}>
              已發送 {usage.sent} / {usage.limit} 則
              <span className={styles.quotaRemain}>
                ・剩餘 {usage.remaining} 則
              </span>
            </p>
          </div>
          <BusyButton
            type="button"
            className={styles.testButton}
            busy={testPending}
            busyText="建立中…"
            onClick={handleTest}
          >
            建立測試通知
          </BusyButton>
        </div>
        <div className={styles.quotaTrack} aria-hidden="true">
          <span
            className={styles.quotaFill}
            style={{ width: `${percent}%` }}
          />
        </div>
        {!usage.ok && usage.error && (
          <p className={styles.quotaError}>{usage.error}</p>
        )}
      </section>

      {!messagingEnabled && (
        <p className={styles.warningBox} role="status">
          {messagingDisabledText}
        </p>
      )}
      {messagingEnabled && quotaExhausted && (
        <p className={styles.warningBox} role="status">
          本月 LINE 發送額度已用完（{usage.sent} / {usage.limit}
          ），核准發送按鈕已停用；請等待下個月額度重置。
        </p>
      )}

      {items.length === 0 ? (
        <section className={styles.emptyCard}>
          <p className={styles.emptyTitle}>目前沒有待核准通知</p>
          <p className={styles.emptyText}>
            候補輪到認領、店家改期或取消、旺季出席確認、訂金到期前提醒等事件發生時，會自動建立待發送通知到這裡，核准後才透過 LINE 發送。
          </p>
        </section>
      ) : (
        <div className={styles.list}>
          {items.map((item, index) => {
            const working = pendingId === item.id;
            const bound = item.customerLineBound;
            const disabled =
              !bound || approveBlocked || pendingId !== null;
            const avatarTone = AVATAR_TONES[index % AVATAR_TONES.length];
            const initial = (item.customerName || "客").trim().charAt(0) || "客";
            return (
              <article key={item.id} className={styles.card}>
                <div className={styles.cardTop}>
                  <span className={`${styles.avatar} ${avatarTone}`}>
                    {initial}
                  </span>
                  <div className={styles.identity}>
                    <h2 className={styles.customerName}>
                      {item.customerName || "未命名客人"}
                    </h2>
                    <p className={styles.cardMeta}>
                      {item.customerPhone || "未填手機"}
                      {item.createdAt ? `・${formatDateTime(item.createdAt)}` : ""}
                    </p>
                  </div>
                  <div className={styles.badgeStack}>
                    <span className={styles.kindBadge}>{item.kindLabel}</span>
                    {!bound && (
                      <span className={styles.unboundBadge}>未綁 LINE</span>
                    )}
                  </div>
                </div>

                <p className={styles.contentBox}>{item.content}</p>

                {item.error && (
                  <p className={styles.errorReason} role="alert">
                    上次發送失敗：{item.error}
                    {item.sendAttempts > 0
                      ? `（已嘗試 ${item.sendAttempts} 次，可重試）`
                      : ""}
                  </p>
                )}

                <div className={styles.cardActions}>
                  <BusyButton
                    type="button"
                    className={styles.skipButton}
                    busy={working && pendingKind === "skip"}
                    busyText="略過中…"
                    disabled={pendingId !== null}
                    onClick={() =>
                      void runAction(item.id, "skip", () =>
                        skipPendingNotificationAction({ queueId: item.id }),
                      )
                    }
                  >
                    略過
                  </BusyButton>
                  <BusyButton
                    type="button"
                    className={styles.approveButton}
                    busy={working && pendingKind === "approve"}
                    busyText="發送中…"
                    disabled={disabled}
                    title={
                      !bound
                        ? "客人尚未綁定 LINE，無法發送"
                        : !messagingEnabled
                          ? "LINE 發送服務尚未設定"
                          : quotaExhausted
                            ? "本月 LINE 發送額度已用完"
                            : undefined
                    }
                    onClick={() =>
                      void runAction(item.id, "approve", () =>
                        approvePendingNotificationAction({ queueId: item.id }),
                      )
                    }
                  >
                    核准發送
                  </BusyButton>
                </div>
                {!bound && (
                  <p className={styles.inlineHint}>
                    客人尚未綁定 LINE，無法發送；可選擇略過或請客人先完成 LINE 登入綁定。
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}

      <section className={styles.logSection}>
        <h2 className={styles.sectionTitle}>最近發送紀錄</h2>
        {recentLogs.length === 0 ? (
          <p className={styles.logEmpty}>目前沒有 LINE 發送紀錄。</p>
        ) : (
          <div className={styles.logCard}>
            {recentLogs.map((log) => (
              <div key={log.id} className={styles.logRow}>
                <div className={styles.logMain}>
                  <div className={styles.logHead}>
                    <span
                      className={
                        log.status === "sent"
                          ? styles.logSent
                          : styles.logFailed
                      }
                    >
                      {log.status === "sent" ? "已發送" : "失敗"}
                    </span>
                    <span className={styles.logTitle}>
                      {log.customerName || "客人"}・{log.kindLabel}
                    </span>
                  </div>
                  <p className={styles.logContent}>{log.content}</p>
                  {log.error && (
                    <p className={styles.logError}>{log.error}</p>
                  )}
                </div>
                <div className={styles.logMeta}>
                  <span>{formatDateTime(log.createdAt)}</span>
                  <span>{operatorLabel(log.operator)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
