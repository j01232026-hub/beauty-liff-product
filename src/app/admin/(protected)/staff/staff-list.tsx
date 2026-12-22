"use client";

import { useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import { createStaffAction } from "./actions";
import styles from "./staff.module.css";

export type StaffListItem = {
  id: string;
  name: string;
  isServiceProvider: boolean;
  isActive: boolean;
  serviceCount: number;
};

const TONE_CLASSES = [
  "tonePeach",
  "toneSage",
  "toneRose",
  "toneSky",
  "toneCream",
] as const;

export default function StaffList({
  staff,
  shopName,
}: {
  staff: StaffListItem[];
  shopName: string;
}) {
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState("");
  const [isServiceProvider, setIsServiceProvider] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setPending(true);
    let result;
    try {
      result = await createStaffAction({ name, isServiceProvider });
    } catch {
      setError("新增失敗，請檢查網路後再試。");
      return;
    } finally {
      setPending(false);
    }
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const message = `已新增人員「${name.trim()}」`;
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(
      `/admin/staff?type=success&notice=${encodeURIComponent(message)}&t=${Date.now()}`,
    );
  };

  return (
    <>
      <header className={styles.listHeader}>
        <div className={styles.headerText}>
          <h1 className={styles.pageTitle}>人員與班表</h1>
          <p className={styles.pageSub}>{shopName}</p>
        </div>
        <button
          type="button"
          className={styles.addButton}
          onClick={() => {
            setShowAdd((value) => !value);
            setError(null);
          }}
          aria-expanded={showAdd}
        >
          ＋ 新增人員
        </button>
      </header>

      {showAdd && (
        <form className={styles.addPanel} onSubmit={handleSubmit}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>顯示名稱</span>
            <input
              className={styles.input}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              placeholder="例如：小美"
              required
            />
          </label>
          <div className={styles.switchRow}>
            <span className={styles.switchText}>
              <span className={styles.switchLabel}>是否接客</span>
              <span className={styles.switchHint}>
                關閉後不列入可預約人員
              </span>
            </span>
            <label className={styles.switch}>
              <input
                type="checkbox"
                checked={isServiceProvider}
                onChange={(event) => setIsServiceProvider(event.target.checked)}
                aria-label="是否接客"
              />
              <span className={styles.switchTrack} />
            </label>
          </div>
          {error && (
            <div className={styles.errorBox} role="alert">
              {error}
            </div>
          )}
          <div className={styles.formActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => {
                setShowAdd(false);
                setName("");
                setError(null);
              }}
            >
              取消
            </button>
            <BusyButton
              type="submit"
              className={styles.primaryButton}
              busy={pending}
              disabled={!name.trim()}
            >
              新增人員
            </BusyButton>
          </div>
        </form>
      )}

      {staff.length === 0 ? (
        <p className={styles.emptyState}>目前還沒有人員，請先新增。</p>
      ) : (
        <div className={styles.staffList}>
          {staff.map((member, index) => {
            const initial = Array.from(member.name.trim())[0] ?? "員";
            return (
              /* 原生連結：確保進入編輯頁時取得最新資料 */
              <a
                key={member.id}
                href={`/admin/staff/${member.id}`}
                className={
                  member.isActive
                    ? styles.staffRow
                    : `${styles.staffRow} ${styles.staffRowInactive}`
                }
              >
                <span
                  className={`${styles.avatar} ${
                    styles[TONE_CLASSES[index % TONE_CLASSES.length]]
                  }`}
                  aria-hidden="true"
                >
                  {initial}
                </span>
                <span className={styles.staffMain}>
                  <span className={styles.staffNameRow}>
                    <span className={styles.staffName}>{member.name}</span>
                    {!member.isActive && (
                      <span className={styles.inactiveTag}>已停用</span>
                    )}
                  </span>
                  <span className={styles.staffMeta}>
                    <span
                      className={
                        member.isServiceProvider
                          ? styles.providerTag
                          : styles.providerTagOff
                      }
                    >
                      {member.isServiceProvider ? "接客中" : "不接客"}
                    </span>
                  </span>
                </span>
                <span className={styles.staffRight}>
                  <span className={styles.staffCount}>
                    已指派 {member.serviceCount} 項服務
                  </span>
                  <span className={styles.chevron} aria-hidden="true">
                    ›
                  </span>
                </span>
              </a>
            );
          })}
        </div>
      )}
    </>
  );
}
