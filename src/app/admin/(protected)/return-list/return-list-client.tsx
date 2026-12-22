"use client";

import { useMemo, useState } from "react";
import BusyButton from "@/components/busy-button";
import type { ReturnReason } from "@/lib/return-list";
import {
  recordReturnContactAction,
  sendReturnReminderAction,
} from "./actions";
import styles from "./return-list.module.css";

export type ReturnListCard = {
  customerId: string;
  name: string;
  avatarInitial: string;
  email: string;
  hasEmail: boolean;
  phone: string;
  primaryReason: ReturnReason;
  reasons: ReturnReason[];
  tagText: string;
  tagUrgent: boolean;
  summaryText: string;
  metaText: string;
  lineMessage: string;
  emailPreview: { subject: string; text: string } | null;
};

type FilterKey = "all" | ReturnReason;

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "entitlement", label: "權益到期" },
  { key: "lapsed", label: "久未回店" },
  { key: "wallet", label: "錢包餘額" },
  { key: "birthday", label: "生日" },
];

type Notice = { type: "success" | "error"; text: string };

export default function ReturnListClient({
  initialCards,
}: {
  initialCards: ReturnListCard[];
}) {
  const [cards, setCards] = useState(initialCards);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [emailCard, setEmailCard] = useState<ReturnListCard | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [sendingEmail, setSendingEmail] = useState(false);

  const filtered = useMemo(
    () =>
      filter === "all"
        ? cards
        : cards.filter((card) => card.reasons.includes(filter)),
    [cards, filter],
  );

  const removeCard = (customerId: string) => {
    setCards((prev) => prev.filter((card) => card.customerId !== customerId));
  };

  const handleCopyLine = async (card: ReturnListCard) => {
    setNotice(null);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(card.lineMessage);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = card.lineMessage;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      // 只複製文字與顯示提示，不寫入 return_contacts，卡片保留可重複複製
      setCopiedId(card.customerId);
      setNotice({ type: "success", text: "已複製 LINE 訊息。" });
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === card.customerId ? null : prev));
      }, 1600);
    } catch {
      setNotice({
        type: "error",
        text: "複製失敗，請確認瀏覽器已允許存取剪貼簿。",
      });
    }
  };

  const handleSkip = async (card: ReturnListCard) => {
    if (pendingId) return;
    setPendingId(card.customerId);
    setNotice(null);
    let result;
    try {
      result = await recordReturnContactAction({
        customerId: card.customerId,
        reason: card.primaryReason,
        action: "skip",
      });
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
    removeCard(card.customerId);
    setNotice({ type: "success", text: "已略過，30 天內不再出現。" });
  };

  const openEmailModal = (card: ReturnListCard) => {
    if (!card.hasEmail) return;
    setEmailError(null);
    setEmailCard(card);
  };

  const closeEmailModal = () => {
    if (sendingEmail) return;
    setEmailCard(null);
    setEmailError(null);
  };

  const handleConfirmEmail = async () => {
    if (!emailCard || sendingEmail) return;
    setSendingEmail(true);
    setEmailError(null);
    let result;
    try {
      result = await sendReturnReminderAction({
        customerId: emailCard.customerId,
        reason: emailCard.primaryReason,
      });
    } catch {
      setEmailError("寄送失敗，請檢查網路後再試。");
      return;
    } finally {
      setSendingEmail(false);
    }
    if (!result.ok) {
      setEmailError(result.error);
      return;
    }
    removeCard(emailCard.customerId);
    setEmailCard(null);
    setNotice({ type: "success", text: result.message });
  };

  return (
    <>
      <header className={styles.header}>
        <h1 className={styles.title}>回客清單</h1>
        <p className={styles.subtitle}>
          今天有 {cards.length} 位值得聯絡
        </p>
      </header>

      <div className={styles.filters} role="tablist" aria-label="回客原因篩選">
        {FILTERS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={filter === item.key}
            className={
              filter === item.key ? styles.filterActive : styles.filter
            }
            onClick={() => setFilter(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {notice && (
        <p
          className={
            notice.type === "success"
              ? styles.noticeSuccess
              : styles.noticeError
          }
          role="status"
        >
          {notice.text}
        </p>
      )}

      {filtered.length === 0 ? (
        <div className={styles.emptyCard}>
          <p className={styles.emptyTitle}>
            {cards.length === 0
              ? "今天沒有要聯絡的客人"
              : "這個分類目前沒有客人"}
          </p>
          <p className={styles.emptyText}>
            {cards.length === 0
              ? "沒有人要聯絡時，先休息一下，有新回客需求或權益即將到期時，會自動出現在這裡。"
              : "切換其他篩選，看看有沒有其他需要聯絡的客人。"}
          </p>
        </div>
      ) : (
        <div className={styles.list}>
          {filtered.map((card, index) => {
            const toneClass = [
              styles.tonePeach,
              styles.toneSage,
              styles.toneRose,
              styles.toneSky,
              styles.toneCream,
            ][index % 5];
            return (
              <article key={card.customerId} className={styles.card}>
                <div className={styles.cardTop}>
                  <span
                    className={`${styles.avatar} ${toneClass}`}
                    aria-hidden="true"
                  >
                    {card.avatarInitial}
                  </span>
                  <div className={styles.cardBody}>
                    <div className={styles.nameRow}>
                      <h2 className={styles.name}>{card.name}</h2>
                      <span
                        className={
                          card.tagUrgent ? styles.tagUrgent : styles.tag
                        }
                      >
                        {card.tagText}
                      </span>
                    </div>
                    <p className={styles.description}>
                      {card.summaryText || card.tagText}
                    </p>
                    <p className={styles.description}>{card.metaText}</p>
                  </div>
                </div>

                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    disabled={!card.hasEmail || pendingId === card.customerId}
                    onClick={() => openEmailModal(card)}
                  >
                    {card.hasEmail ? "寄提醒信" : "無 Email"}
                  </button>
                  <button
                    type="button"
                    className={`${styles.secondaryButton} ${styles.copyButton}`}
                    disabled={pendingId === card.customerId}
                    onClick={() => handleCopyLine(card)}
                  >
                    {copiedId === card.customerId
                      ? "已複製"
                      : "複製 LINE 訊息"}
                  </button>
                  <BusyButton
                    type="button"
                    className={`${styles.secondaryButton} ${styles.skipButton}`}
                    busy={pendingId === card.customerId}
                    onClick={() => handleSkip(card)}
                  >
                    略過
                  </BusyButton>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {emailCard && (
        <div
          className={styles.overlay}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeEmailModal();
          }}
        >
          <div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="return-email-title"
          >
            <h2 id="return-email-title" className={styles.modalTitle}>
              確認寄出提醒信
            </h2>
            <p className={styles.modalHint}>
              收件人：{emailCard.name}（{emailCard.email}）
            </p>

            <div className={styles.previewBlock}>
              <span className={styles.previewLabel}>主旨</span>
              <p className={styles.previewSubject}>
                {emailCard.emailPreview?.subject ?? ""}
              </p>
            </div>
            <div className={styles.previewBlock}>
              <span className={styles.previewLabel}>內文預覽</span>
              <pre className={styles.previewText}>
                {emailCard.emailPreview?.text ?? ""}
              </pre>
            </div>

            {emailError && (
              <p className={styles.modalError} role="alert">
                {emailError}
              </p>
            )}

            <div className={styles.modalActions}>
              <BusyButton
                type="button"
                className={styles.primaryButton}
                busy={sendingEmail}
                onClick={handleConfirmEmail}
              >
                確認寄出
              </BusyButton>
              <button
                type="button"
                className={styles.secondaryButton}
                disabled={sendingEmail}
                onClick={closeEmailModal}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
