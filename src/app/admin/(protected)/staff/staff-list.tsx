"use client";

import { useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import {
  addStaffFromCustomerAction,
  searchBoundCustomersAction,
  type BoundCustomerSearchItem,
} from "./actions";
import styles from "./staff.module.css";

export type StaffListItem = {
  id: string;
  name: string;
  isServiceProvider: boolean;
  isActive: boolean;
  serviceCount: number;
  lineBound: boolean;
  adminAccess: boolean;
  avatarUrl: string | null;
  phone: string | null;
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
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<BoundCustomerSearchItem[] | null>(
    null,
  );
  const [addingId, setAddingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSearch = async (event?: FormEvent) => {
    event?.preventDefault();
    if (searching) return;
    setError(null);
    setSearching(true);
    let result;
    try {
      result = await searchBoundCustomersAction({ query });
    } catch {
      setSearching(false);
      setError("搜尋失敗，請檢查網路後再試。");
      return;
    }
    setSearching(false);
    if (!result.ok) {
      setError(result.error);
      setResults([]);
      return;
    }
    setResults(result.results);
  };

  const handleAdd = async (customer: BoundCustomerSearchItem) => {
    if (addingId) return;
    setError(null);
    setAddingId(customer.customerId);
    let result;
    try {
      result = await addStaffFromCustomerAction({
        customerId: customer.customerId,
      });
    } catch {
      setAddingId(null);
      setError("加入失敗，請檢查網路後再試。");
      return;
    }
    setAddingId(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const message = `已將「${customer.name}」加入美容師，請設定後台權限`;
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(
      `/admin/staff/${result.staffId}?type=success&notice=${encodeURIComponent(message)}`,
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
            setResults(null);
          }}
          aria-expanded={showAdd}
        >
          ＋ 加入美容師
        </button>
      </header>

      {showAdd && (
        <div className={styles.addPanel}>
          <div className={styles.addIntro}>
            <p className={styles.addIntroTitle}>搜尋本店已綁定 LINE 的客人</p>
            <p className={styles.addIntroHint}>
              請美容師先在客人端用 LINE 登入完成綁定，再從這裡輸入姓名或完整電話搜尋，確認是本人後加入；只會顯示本店已綁定的客人。
            </p>
          </div>
          <form className={styles.searchForm} onSubmit={handleSearch}>
            <input
              className={styles.input}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="輸入姓名、LINE 名稱或完整電話"
              aria-label="搜尋本店已綁定 LINE 的客人"
              maxLength={80}
            />
            <BusyButton
              type="submit"
              className={styles.primaryButton}
              busy={searching}
              busyText="搜尋中…"
            >
              搜尋
            </BusyButton>
          </form>

          {results !== null && (
            <div className={styles.searchResults}>
              {results.length === 0 ? (
                <p className={styles.emptyHint}>
                  找不到符合的本店已綁定 LINE 客人；請確認對方已在本店完成 LINE 登入綁定。
                </p>
              ) : (
                results.map((item) => {
                  const initial = Array.from(item.name.trim())[0] ?? "客";
                  const adding = addingId === item.customerId;
                  return (
                    <div
                      key={item.customerId}
                      className={styles.searchRow}
                      data-customer-id={item.customerId}
                      data-already-staff={item.alreadyStaff ? "true" : "false"}
                    >
                      <span className={styles.searchAvatar} aria-hidden="true">
                        {item.avatarUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.avatarUrl}
                            alt=""
                            className={styles.avatarImg}
                          />
                        ) : (
                          initial
                        )}
                      </span>
                      <span className={styles.searchMain}>
                        <span className={styles.searchName}>{item.name}</span>
                        <span className={styles.searchPhone}>
                          {item.phone || "未填手機"}
                        </span>
                      </span>
                      {item.alreadyStaff ? (
                        <span className={styles.alreadyTag}>已加入</span>
                      ) : (
                        <BusyButton
                          type="button"
                          className={styles.addCustomerButton}
                          busy={adding}
                          busyText="加入中…"
                          disabled={addingId !== null}
                          onClick={() => void handleAdd(item)}
                        >
                          加入美容師
                        </BusyButton>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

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
                setQuery("");
                setResults(null);
                setError(null);
              }}
            >
              收起
            </button>
          </div>
        </div>
      )}

      {staff.length === 0 ? (
        <p className={styles.emptyState}>
          目前還沒有人員，請先加入本店已綁定 LINE 的美容師。
        </p>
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
                  {member.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={member.avatarUrl}
                      alt=""
                      className={styles.avatarImg}
                    />
                  ) : (
                    initial
                  )}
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
                    {member.lineBound && (
                      <span className={styles.lineTag}>已綁 LINE</span>
                    )}
                    {member.adminAccess && (
                      <span className={styles.adminTag}>可進後台</span>
                    )}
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
