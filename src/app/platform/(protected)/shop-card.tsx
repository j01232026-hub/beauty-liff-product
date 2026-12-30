"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import BusyButton from "@/components/busy-button";
import {
  deleteShopAction,
  rebindShopOwnerLineAction,
  regenerateShopKeyAction,
  setupShopWebhookAction,
  updateShopDetailsAction,
} from "../actions";
import type {
  OnboardingResult,
  PlatformShopWebhookStatus,
} from "@/lib/platform-types";
import styles from "../platform.module.css";

export type PlatformShopCardData = {
  id: string;
  name: string;
  liffId: string;
  canRebindOwner?: boolean;
  recipientEmail: string;
  createdAtLabel: string;
  pending: boolean;
  isActive: boolean;
  keyLabel: string | null;
  bound: boolean;
  boundInfo: string;
  lineOaId: string | null;
  webhookStatus: PlatformShopWebhookStatus;
};

type ModalKind = "edit" | "delete" | "regen" | "rebind" | null;

export default function PlatformShopCard({
  shop,
}: {
  shop: PlatformShopCardData;
}) {
  const router = useRouter();
  const [modal, setModal] = useState<ModalKind>(null);
  const [deleteStep, setDeleteStep] = useState<1 | 2>(1);
  const [pending, setPending] = useState<
    "edit" | "delete" | "regen" | "rebind" | null
  >(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [regenResult, setRegenResult] = useState<OnboardingResult | null>(null);
  const [rebindResult, setRebindResult] = useState<OnboardingResult | null>(
    null,
  );
  const [webhookPending, setWebhookPending] = useState(false);
  const [webhookError, setWebhookError] = useState<string | null>(null);
  const [webhookNotice, setWebhookNotice] = useState<string | null>(null);
  const [webhookWarning, setWebhookWarning] = useState<string | null>(null);
  const webhookActive = shop.webhookStatus.state === "active";
  const webhookInactive = shop.webhookStatus.state === "inactive";
  const webhookFailed = !webhookActive && !webhookInactive;
  const lineOaId = shop.lineOaId?.trim() || "";
  const oamAccountPath = lineOaId
    ? lineOaId.startsWith("@")
      ? lineOaId
      : `@${lineOaId}`
    : "";
  const oamResponseSettingsUrl = oamAccountPath
    ? `https://manager.line.biz/account/${oamAccountPath}/setting/response`
    : "https://manager.line.biz/";

  useEffect(() => {
    if (!modal) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pending) {
        setModal(null);
        setDeleteStep(1);
        setModalError(null);
        setRegenResult(null);
        setRebindResult(null);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [modal, pending]);

  function closeModal() {
    if (pending) return;
    setModal(null);
    setDeleteStep(1);
    setModalError(null);
    setRegenResult(null);
    setRebindResult(null);
  }

  function openModal(kind: Exclude<ModalKind, null>) {
    setNotice(null);
    setModalError(null);
    setDeleteStep(1);
    setRegenResult(null);
    setRebindResult(null);
    setModal(kind);
  }

  async function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const formData = new FormData(event.currentTarget);
    formData.set("shopId", shop.id);
    setPending("edit");
    setModalError(null);
    try {
      const result = await updateShopDetailsAction(formData);
      if (!result.ok) {
        setModalError(result.error || "更新商店資料失敗，請稍後再試。");
        return;
      }
      setModal(null);
      setNotice(result.message);
      router.refresh();
    } catch {
      setModalError("更新商店資料失敗，請稍後再試。");
    } finally {
      setPending(null);
    }
  }

  async function handleRegenerate() {
    if (pending) return;
    setPending("regen");
    setModalError(null);
    try {
      const formData = new FormData();
      formData.set("shopId", shop.id);
      const result = await regenerateShopKeyAction(formData);
      if (!result.ok || !result.result) {
        setModalError(result.error || "重新產生金鑰失敗，請稍後再試。");
        return;
      }
      setRegenResult(result.result);
      router.refresh();
    } catch {
      setModalError("重新產生金鑰失敗，請稍後再試。");
    } finally {
      setPending(null);
    }
  }

  async function handleRebindOwner() {
    if (pending) return;
    setPending("rebind");
    setModalError(null);
    try {
      const formData = new FormData();
      formData.set("shopId", shop.id);
      const result = await rebindShopOwnerLineAction(formData);
      if (!result.ok || !result.result) {
        setModalError(
          result.error || "重新綁定店主 LINE 失敗，請稍後再試。",
        );
        return;
      }
      setRebindResult(result.result);
      router.refresh();
    } catch {
      setModalError("重新綁定店主 LINE 失敗，請稍後再試。");
    } finally {
      setPending(null);
    }
  }

  async function handleSetupWebhook() {
    if (webhookPending) return;
    setWebhookPending(true);
    setWebhookError(null);
    setWebhookNotice(null);
    setWebhookWarning(null);
    try {
      const formData = new FormData();
      formData.set("shopId", shop.id);
      const result = await setupShopWebhookAction(formData);
      if (!result.ok) {
        if (result.status.state === "inactive") {
          setWebhookWarning(
            "差一步：請開 Use webhook 開關。Webhook URL 已設定為本店專屬網址，請依下方步驟手動開啟後，再按「重新檢查」。",
          );
        } else {
          setWebhookError(
            `Webhook 設定失敗：${result.error || "請稍後重試。"}`,
          );
        }
      } else {
        setWebhookNotice(
          result.message ||
            "Webhook 已完成：Webhook URL 已設定為本店專屬網址，且 Use webhook 已啟用。",
        );
      }
      router.refresh();
    } catch {
      setWebhookError("Webhook 設定失敗，請稍後再試。");
    } finally {
      setWebhookPending(false);
    }
  }

  async function handleDelete() {
    if (pending) return;
    setPending("delete");
    setModalError(null);
    try {
      const formData = new FormData();
      formData.set("shopId", shop.id);
      const result = await deleteShopAction(formData);
      if (!result.ok) {
        setModalError(result.error || "刪除商店失敗，請稍後再試。");
        return;
      }
      setModal(null);
      setDeleteStep(1);
      router.refresh();
    } catch {
      setModalError("刪除商店失敗，請稍後再試。");
    } finally {
      setPending(null);
    }
  }

  return (
    <article className={styles.shopCard}>
      <div className={styles.shopTop}>
        <h3 className={`${styles.shopName} ${styles.serif}`}>{shop.name}</h3>
        <div className={styles.badges}>
          <span
            className={`${styles.badge} ${
              shop.pending ? styles.badgePending : styles.badgeActive
            }`}
          >
            {shop.pending ? "待開通" : "已開通"}
          </span>
          {!shop.isActive && (
            <span className={`${styles.badge} ${styles.badgeDisabled}`}>
              已停用
            </span>
          )}
        </div>
      </div>

      <a
        href={`/platform/shops/${shop.id}/line`}
        className={styles.editLineButton}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
        編輯 LINE 資料
      </a>

      <dl className={styles.shopDetails}>
        <div className={styles.detailRow}>
          <dt>LIFF ID</dt>
          <dd>{shop.liffId || "—"}</dd>
        </div>
        <div className={styles.detailRow}>
          <dt>客戶 Email</dt>
          <dd>{shop.recipientEmail || "—"}</dd>
        </div>
        <div className={styles.detailRow}>
          <dt>建立時間</dt>
          <dd>{shop.createdAtLabel}</dd>
        </div>
        {shop.keyLabel && (
          <div className={styles.detailRow}>
            <dt>金鑰狀態</dt>
            <dd>{shop.keyLabel}</dd>
          </div>
        )}
      </dl>

      <div
        className={`${styles.webhookStatusBox} ${
          webhookActive
            ? styles.webhookStatusActive
            : webhookInactive
              ? styles.webhookStatusInactive
              : styles.webhookStatusFailed
        }`}
      >
        <div className={styles.webhookStatusHead}>
          <p className={styles.webhookStatusLabel}>
            {webhookActive
              ? "Webhook 已完成"
              : webhookInactive
                ? "差一步：請開 Use webhook 開關"
                : "Webhook 設定失敗"}
          </p>
          <span
            className={`${styles.badge} ${
              webhookActive
                ? styles.badgeActive
                : webhookInactive
                  ? styles.badgePending
                  : styles.badgeDisabled
            }`}
          >
            {webhookActive ? "已完成" : webhookInactive ? "待開開關" : "失敗"}
          </span>
        </div>
        <p className={styles.webhookStatusText}>
          {webhookActive
            ? "Webhook URL 已設定為本店專屬網址，且 LINE 的 Use webhook 已啟用。"
            : webhookInactive
              ? shop.webhookStatus.reason ||
                "Webhook URL 已設定為本店專屬網址，但 LINE 的 Use webhook 開關尚未開啟。"
              : `失敗原因：${shop.webhookStatus.reason || "尚未設定 Webhook。"}`}
        </p>
        {webhookInactive && (
          <div className={styles.webhookGuide}>
            <p className={styles.webhookGuideTitle}>
              請開啟 Use webhook 開關（LINE 官方 API 只能設定 URL，無法代開）：
            </p>
            <ol className={styles.webhookSteps}>
              <li>
                到{" "}
                <a
                  href="https://developers.line.biz/console/"
                  target="_blank"
                  rel="noreferrer"
                >
                  LINE Developers Console
                </a>{" "}
                選擇本店 Messaging API channel →「Messaging API」分頁 → 開啟「Use
                webhook」。
              </li>
              <li>
                到{" "}
                <a
                  href={oamResponseSettingsUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  LINE Official Account Manager 回應設定
                </a>{" "}
                → 開啟「Webhook」。
              </li>
              <li>回到本卡片按「重新檢查」，狀態就會更新為「Webhook 已完成」。</li>
            </ol>
          </div>
        )}
        {webhookFailed && (
          <p className={styles.webhookStatusHint}>
            按「重新設定」會自動用本店 Token 呼叫 LINE API 重新設定本店專屬 Webhook
            URL。
          </p>
        )}
        {!webhookActive &&
          shop.webhookStatus.endpoint &&
          shop.webhookStatus.endpoint !== shop.webhookStatus.expectedUrl && (
            <p className={styles.webhookStatusEndpoint}>
              目前 LINE 指向：{shop.webhookStatus.endpoint}
            </p>
          )}
        {webhookError && (
          <p className={styles.webhookError} role="alert">
            {webhookError}
          </p>
        )}
        {webhookWarning && (
          <p className={styles.webhookWarning} role="status">
            {webhookWarning}
          </p>
        )}
        {webhookNotice && (
          <p className={styles.webhookNotice} role="status">
            {webhookNotice}
          </p>
        )}
        <button
          type="button"
          className={styles.webhookSetupButton}
          disabled={webhookPending}
          onClick={() => void handleSetupWebhook()}
        >
          {webhookPending ? "設定中…" : webhookInactive ? "重新檢查" : "重新設定"}
        </button>
      </div>

      {notice && (
        <p className={styles.cardNotice} role="status">
          {notice}
        </p>
      )}

      <div
        className={`${styles.boundBox} ${
          shop.bound ? styles.boundBoxActive : styles.boundBoxPending
        }`}
      >
        <p className={styles.boundInfo}>{shop.boundInfo}</p>
        <form
          action="/api/platform/admin-view/enter"
          method="post"
          className={styles.enterForm}
        >
          <input type="hidden" name="shopId" value={shop.id} />
          <button type="submit" className={styles.enterButton}>
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12h14" />
              <path d="m13 6 6 6-6 6" />
            </svg>
            進入後台（預設唯讀）
          </button>
        </form>
        {shop.canRebindOwner && (
          <button
            type="button"
            className={`${styles.secondaryButton} ${styles.rebindButton}`}
            onClick={() => openModal("rebind")}
          >
            重新綁定店主 LINE
          </button>
        )}
      </div>

      <div className={styles.shopActions}>
        <button
          type="button"
          className={styles.secondaryButton}
          onClick={() => openModal("edit")}
        >
          編輯商店
        </button>
        <button
          type="button"
          className={styles.secondaryButton}
          onClick={() => openModal("regen")}
        >
          重新產生金鑰
        </button>
        <button
          type="button"
          className={`${styles.secondaryButton} ${styles.dangerOutlineButton}`}
          onClick={() => openModal("delete")}
        >
          刪除商店
        </button>
      </div>

      {modal && createPortal(
        <>
          {modal === "edit" && (
            <div className={styles.modalOverlay} onClick={closeModal}>
          <div
            className={styles.modalCard}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`edit-shop-${shop.id}`}
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id={`edit-shop-${shop.id}`} className={styles.modalTitle}>
              編輯商店
            </h3>
            <p className={styles.modalHint}>
              修改店名、一次性金鑰收件 Email 與商店啟用狀態。停用會保留所有資料，只關閉前台顯示與預約。
            </p>
            <form className={styles.modalForm} onSubmit={handleEditSubmit}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>店名</span>
                <input
                  name="shop_name"
                  type="text"
                  required
                  maxLength={80}
                  defaultValue={shop.name}
                  className={styles.fieldInput}
                />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  收件 Email（寄送一次性金鑰）
                </span>
                <input
                  name="owner_email"
                  type="email"
                  required
                  maxLength={200}
                  defaultValue={shop.recipientEmail}
                  className={styles.fieldInput}
                />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>狀態</span>
                <select
                  name="status"
                  defaultValue={shop.isActive ? "active" : "disabled"}
                  className={styles.fieldSelect}
                >
                  <option value="active">啟用（前台可顯示與預約）</option>
                  <option value="disabled">停用（保留資料，前台不啟用）</option>
                </select>
              </label>
              {modalError && (
                <p className={styles.formError} role="alert">
                  {modalError}
                </p>
              )}
              <div className={styles.modalActions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={closeModal}
                  disabled={pending !== null}
                >
                  取消
                </button>
                <BusyButton
                  type="submit"
                  className={styles.enterButton}
                  busy={pending === "edit"}
                  busyText="儲存中…"
                >
                  儲存商店資料
                </BusyButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {modal === "regen" && (
        <div className={styles.modalOverlay} onClick={closeModal}>
          <div
            className={styles.modalCard}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`regen-shop-${shop.id}`}
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id={`regen-shop-${shop.id}`} className={styles.modalTitle}>
              重新產生金鑰
            </h3>
            {!regenResult ? (
              <>
                <p className={styles.modalHint}>
                  將作廢「{shop.name}」目前所有未使用的一次性金鑰，產生新的一次性金鑰（7
                  天有效）並寄到 {shop.recipientEmail || "目前收件 Email"}；郵件只含金鑰與登入連結（點連結會自動帶入金鑰），不含
                  token。
                </p>
                {modalError && (
                  <p className={styles.formError} role="alert">
                    {modalError}
                  </p>
                )}
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={closeModal}
                    disabled={pending !== null}
                  >
                    取消
                  </button>
                  <BusyButton
                    type="button"
                    className={styles.enterButton}
                    busy={pending === "regen"}
                    busyText="產生中…"
                    onClick={() => void handleRegenerate()}
                  >
                    確認重新產生
                  </BusyButton>
                </div>
              </>
            ) : (
              <>
                <div className={styles.keyCard} role="status">
                  <p className={styles.keyLabel}>
                    新的一次性開通金鑰（只顯示此次，僅寄金鑰與登入連結；點連結會自動帶入金鑰）
                  </p>
                  <p className={styles.keyValue}>{regenResult.key}</p>
                  <p className={styles.keyMeta}>
                    登入連結（已自動帶入金鑰）：
                    <a
                      href={regenResult.loginUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {regenResult.loginUrl}
                    </a>
                  </p>
                  <p
                    className={
                      regenResult.emailStatus === "sent"
                        ? styles.success
                        : styles.error
                    }
                  >
                    {regenResult.emailStatus === "sent"
                      ? `已寄出至 ${regenResult.recipientEmail}（僅含金鑰與登入連結，未寄送 token）。`
                      : regenResult.emailStatus === "skipped"
                        ? `寄信服務未設定（${regenResult.emailDetail}），請自行提供上方金鑰與連結給店家；郵件內容不含 token。`
                        : `寄信失敗（${regenResult.emailDetail}），請自行提供上方金鑰與連結給店家；郵件內容不含 token。`}
                  </p>
                </div>
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.enterButton}
                    onClick={closeModal}
                  >
                    關閉
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {modal === "rebind" && (
        <div className={styles.modalOverlay} onClick={closeModal}>
          <div
            className={styles.modalCard}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`rebind-shop-${shop.id}`}
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id={`rebind-shop-${shop.id}`} className={styles.modalTitle}>
              重新綁定店主 LINE
            </h3>
            {!rebindResult ? (
              <>
                <p className={styles.modalHint}>
                  將作廢「{shop.name}」目前未使用的一次性金鑰，產生新的重新綁定金鑰（7
                  天有效）並寄到 {shop.recipientEmail || "目前收件 Email"}。店主需用與本店客人端相同的
                  LINE 帳號登入本店 LIFF，並在官方帳號聊天室完成好友驗證後輸入金鑰；重新綁定只會更新「{shop.name}」的店主
                  LINE 綁定，不會影響其他店家，也不需要刪店重開。
                </p>
                {modalError && (
                  <p className={styles.formError} role="alert">
                    {modalError}
                  </p>
                )}
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={closeModal}
                    disabled={pending !== null}
                  >
                    取消
                  </button>
                  <BusyButton
                    type="button"
                    className={styles.enterButton}
                    busy={pending === "rebind"}
                    busyText="產生中…"
                    onClick={() => void handleRebindOwner()}
                  >
                    確認產生重新綁定金鑰
                  </BusyButton>
                </div>
              </>
            ) : (
              <>
                <div className={styles.keyCard} role="status">
                  <p className={styles.keyLabel}>
                    一次性店主 LINE 重新綁定金鑰（只顯示此次，點連結會自動帶入金鑰）
                  </p>
                  <p className={styles.keyValue}>{rebindResult.key}</p>
                  <p className={styles.keyMeta}>
                    重新綁定連結（已自動帶入金鑰）：
                    <a
                      href={rebindResult.loginUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {rebindResult.loginUrl}
                    </a>
                  </p>
                  <p
                    className={
                      rebindResult.emailStatus === "sent"
                        ? styles.success
                        : styles.error
                    }
                  >
                    {rebindResult.emailStatus === "sent"
                      ? `已寄出至 ${rebindResult.recipientEmail}（僅含金鑰與連結，未寄送 token）。`
                      : rebindResult.emailStatus === "skipped"
                        ? `寄信服務未設定（${rebindResult.emailDetail}），請自行提供上方金鑰與連結給店主；郵件內容不含 token。`
                        : `寄信失敗（${rebindResult.emailDetail}），請自行提供上方金鑰與連結給店主；郵件內容不含 token。`}
                  </p>
                  <p className={styles.keyMeta}>
                    請店主開啟上方連結（系統會載入「{shop.name}」自己的 LIFF 頻道），用本店客人端同一個
                    LINE 帳號登入並驗證金鑰，即完成重新綁定。
                  </p>
                </div>
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.enterButton}
                    onClick={closeModal}
                  >
                    關閉
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {modal === "delete" && (
        <div className={styles.modalOverlay} onClick={closeModal}>
          <div
            className={styles.modalCard}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`delete-shop-${shop.id}`}
            onClick={(event) => event.stopPropagation()}
          >
            {deleteStep === 1 ? (
              <>
                <h3 id={`delete-shop-${shop.id}`} className={styles.modalTitle}>
                  刪除商店「{shop.name}」？
                </h3>
                <p className={styles.modalHint}>
                  這是不可復原的操作，請先確認資料處理方式：
                </p>
                <ul className={styles.modalList}>
                  <li>永久刪除：商店本身、所有一次性開通金鑰、所有管理員綁定。</li>
                  <li>
                    不刪除：服務、分類、人員、商品、預約、客人、錢包、通知、作品等營業資料。
                  </li>
                  <li>
                    若此商店已有營業資料，系統會拒絕刪除以保護資料；請改用「停用」，停用會保留全部資料，只關閉前台顯示與預約。
                  </li>
                </ul>
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={closeModal}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className={styles.dangerButton}
                    onClick={() => {
                      setModalError(null);
                      setDeleteStep(2);
                    }}
                  >
                    下一步：二次確認
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 id={`delete-shop-${shop.id}`} className={styles.modalTitle}>
                  二次確認：永久刪除「{shop.name}」？
                </h3>
                <p className={styles.modalDangerText}>
                  按下「確認永久刪除」後，商店本身、所有一次性金鑰與管理員綁定將立即永久移除，且無法復原。
                </p>
                {modalError && (
                  <p className={styles.formError} role="alert">
                    {modalError}
                  </p>
                )}
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => {
                      setModalError(null);
                      setDeleteStep(1);
                    }}
                    disabled={pending !== null}
                  >
                    上一步
                  </button>
                  <BusyButton
                    type="button"
                    className={styles.dangerButton}
                    busy={pending === "delete"}
                    busyText="刪除中…"
                    onClick={() => void handleDelete()}
                  >
                    確認永久刪除
                  </BusyButton>
                </div>
              </>
            )}
          </div>
        </div>
          )}
        </>,
        document.body,
      )}
    </article>
  );
}
