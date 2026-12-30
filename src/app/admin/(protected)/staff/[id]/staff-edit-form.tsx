"use client";

import { useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import {
  ADMIN_FEATURES,
  type AdminFeatureKey,
} from "@/lib/admin-permissions";
import { deactivateStaffAction, saveStaffAction } from "../actions";
import styles from "./../staff.module.css";

export type ServiceGroupOption = {
  id: string;
  name: string;
  colorIndex: number;
  services: { id: string; name: string; defaultDuration: number }[];
};

export type StaffEditInitial = {
  id: string;
  name: string;
  isServiceProvider: boolean;
  isActive: boolean;
  hours: {
    weekday: number;
    isWorking: boolean;
    start: string;
    end: string;
  }[];
  serviceDurations: Record<string, number | null>;
  lineBound: boolean;
  lineBoundName: string;
  phone: string | null;
  avatarUrl: string | null;
  canAccessAdmin: boolean;
  features: AdminFeatureKey[];
};

type HourState = {
  isWorking: boolean;
  start: string;
  end: string;
};

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEKDAY_LABELS: Record<number, string> = {
  1: "週一",
  2: "週二",
  3: "週三",
  4: "週四",
  5: "週五",
  6: "週六",
  0: "週日",
};

const TIME_OPTIONS = Array.from({ length: (22 - 8) * 2 + 1 }, (_, index) => {
  const minutes = 8 * 60 + index * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
});

const CATEGORY_DOT_CLASSES = [
  "categoryDot0",
  "categoryDot1",
  "categoryDot2",
  "categoryDot3",
  "categoryDot4",
] as const;

export default function StaffEditForm({
  initial,
  serviceGroups,
}: {
  initial: StaffEditInitial;
  serviceGroups: ServiceGroupOption[];
}) {
  const [name, setName] = useState(initial.name);
  const [isServiceProvider, setIsServiceProvider] = useState(
    initial.isServiceProvider,
  );
  const [isActive, setIsActive] = useState(initial.isActive);
  const [canAccessAdmin, setCanAccessAdmin] = useState(
    initial.lineBound && initial.canAccessAdmin,
  );
  const [features, setFeatures] = useState<AdminFeatureKey[]>(
    initial.features,
  );
  const [hours, setHours] = useState<Record<number, HourState>>(() => {
    const next: Record<number, HourState> = {};
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const found = initial.hours.find((row) => row.weekday === weekday);
      next[weekday] = {
        isWorking: found?.isWorking ?? false,
        start: found?.start ?? "10:00",
        end: found?.end ?? "19:00",
      };
    }
    return next;
  });
  const [selections, setSelections] = useState<Record<string, boolean>>(() => {
    const next: Record<string, boolean> = {};
    for (const serviceId of Object.keys(initial.serviceDurations)) {
      next[serviceId] = true;
    }
    return next;
  });
  const [durations, setDurations] = useState<Record<string, string>>(() => {
    const next: Record<string, string> = {};
    for (const [serviceId, value] of Object.entries(
      initial.serviceDurations,
    )) {
      next[serviceId] = value !== null && value !== undefined ? String(value) : "";
    }
    return next;
  });
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(
    {},
  );

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDeactivate, setConfirmingDeactivate] = useState(false);
  const [deactivating, setDeactivating] = useState(false);

  const allServiceIds = serviceGroups.flatMap((group) =>
    group.services.map((service) => service.id),
  );
  const selectedCount = allServiceIds.filter((id) => selections[id]).length;

  const updateHour = (weekday: number, patch: Partial<HourState>) => {
    setHours((prev) => ({
      ...prev,
      [weekday]: { ...prev[weekday], ...patch },
    }));
  };

  const applyToEveryDay = () => {
    const source = hours[1];
    setHours((prev) => {
      const next = { ...prev };
      for (let weekday = 0; weekday < 7; weekday += 1) {
        next[weekday] = { ...source };
      }
      return next;
    });
  };

  const copyToWeekdays = () => {
    const source = hours[1];
    setHours((prev) => {
      const next = { ...prev };
      for (const weekday of [1, 2, 3, 4, 5]) {
        next[weekday] = { ...source };
      }
      return next;
    });
  };

  const setAllServices = (checked: boolean) => {
    setSelections((prev) => {
      const next: Record<string, boolean> = { ...prev };
      for (const id of allServiceIds) {
        next[id] = checked;
      }
      return next;
    });
  };

  const setGroupServices = (group: ServiceGroupOption, checked: boolean) => {
    setSelections((prev) => {
      const next: Record<string, boolean> = { ...prev };
      for (const service of group.services) {
        next[service.id] = checked;
      }
      return next;
    });
  };

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("請輸入顯示名稱。");
      return;
    }

    const hoursPayload = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      isWorking: hours[weekday].isWorking,
      start: hours[weekday].start,
      end: hours[weekday].end,
    }));

    const servicesPayload: {
      serviceId: string;
      durationMinutes: number | null;
    }[] = [];

    for (const group of serviceGroups) {
      for (const service of group.services) {
        if (!selections[service.id]) continue;
        const raw = (durations[service.id] ?? "").trim();
        let durationMinutes: number | null = null;
        if (raw) {
          const parsed = Number(raw);
          if (
            !Number.isInteger(parsed) ||
            parsed <= 0 ||
            parsed % 30 !== 0
          ) {
            setError(
              `「${service.name}」的個人時長需為大於 0 的 30 分鐘倍數，或留空使用預設。`,
            );
            return;
          }
          durationMinutes = parsed;
        }
        servicesPayload.push({
          serviceId: service.id,
          durationMinutes,
        });
      }
    }

    setPending(true);
    let result;
    try {
      result = await saveStaffAction({
        staffId: initial.id,
        name: trimmedName,
        isServiceProvider,
        isActive,
        canAccessAdmin: initial.lineBound && canAccessAdmin,
        features: canAccessAdmin ? features : [],
        hours: hoursPayload,
        services: servicesPayload,
      });
    } catch {
      setError("儲存失敗，請檢查網路後再試。");
      return;
    } finally {
      setPending(false);
    }
    if (!result.ok) {
      setError(result.error);
      return;
    }
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(
      `/admin/staff/${initial.id}?type=success&notice=${encodeURIComponent("已儲存人員設定")}&t=${Date.now()}`,
    );
  };

  const handleDeactivate = async () => {
    if (deactivating) return;
    setDeactivating(true);
    setError(null);
    let result;
    try {
      result = await deactivateStaffAction({ staffId: initial.id });
    } catch {
      setError("停用失敗，請檢查網路後再試。");
      return;
    } finally {
      setDeactivating(false);
    }
    if (!result.ok) {
      setError(result.error);
      return;
    }
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(
      `/admin/staff?type=success&notice=${encodeURIComponent(`已停用人員「${initial.name}」`)}&t=${Date.now()}`,
    );
  };

  return (
    <form className={styles.editForm} onSubmit={handleSubmit}>
      <section className={styles.sectionCard}>
        <h2 className={styles.sectionTitle}>基本資料</h2>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>顯示名稱</span>
          <input
            className={styles.input}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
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

        <div className={styles.switchRow}>
          <span className={styles.switchText}>
            <span className={styles.switchLabel}>啟用</span>
            <span className={styles.switchHint}>
              停用後不出現在行事曆與可預約名單
            </span>
          </span>
          <label className={styles.switch}>
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => setIsActive(event.target.checked)}
              aria-label="啟用"
            />
            <span className={styles.switchTrack} />
          </label>
        </div>

        {isActive ? (
          confirmingDeactivate ? (
            <div className={styles.confirmBox}>
              <p className={styles.confirmText}>
                停用後此人不會出現在行事曆與可預約名單，但資料會保留，不會刪除。確定要停用嗎？
              </p>
              <div className={styles.formActions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setConfirmingDeactivate(false)}
                  disabled={deactivating}
                >
                  取消
                </button>
                <BusyButton
                  type="button"
                  className={styles.dangerButton}
                  busy={deactivating}
                  onClick={handleDeactivate}
                >
                  確認停用
                </BusyButton>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className={styles.dangerOutlineButton}
              onClick={() => setConfirmingDeactivate(true)}
            >
              停用人員
            </button>
          )
        ) : (
          <p className={styles.inactiveHint}>
            此人員目前已停用；可開啟上方「啟用」開關後儲存以恢復。
          </p>
        )}
      </section>

      <section className={styles.sectionCard}>
        <h2 className={styles.sectionTitle}>後台權限</h2>
        {initial.lineBound ? (
          <div className={styles.boundCard}>
            <span className={`${styles.avatar} ${styles.toneRose}`} aria-hidden="true">
              {initial.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={initial.avatarUrl}
                  alt=""
                  className={styles.avatarImg}
                />
              ) : (
                Array.from((initial.lineBoundName || initial.name).trim())[0] ??
                "員"
              )}
            </span>
            <span className={styles.boundMain}>
              <span className={styles.boundName}>
                {initial.lineBoundName || initial.name}
              </span>
              <span className={styles.boundMeta}>
                已綁定 LINE
                {initial.phone ? `・${initial.phone}` : "・未填手機"}
              </span>
            </span>
          </div>
        ) : (
          <p className={styles.emptyHint}>
            此人員尚未綁定 LINE。請美容師先在客人端用 LINE 登入完成綁定，再由人員管理搜尋加入，才能開後台權限。
          </p>
        )}

        <div className={styles.switchRow}>
          <span className={styles.switchText}>
            <span className={styles.switchLabel}>可進後台</span>
            <span className={styles.switchHint}>
              勾選後，客人端表頭會出現齒輪，可直接進本店後台；取消勾選立即失效。
            </span>
          </span>
          <label className={styles.switch}>
            <input
              type="checkbox"
              checked={initial.lineBound && canAccessAdmin}
              disabled={!initial.lineBound}
              onChange={(event) => setCanAccessAdmin(event.target.checked)}
              aria-label="可進後台"
            />
            <span className={styles.switchTrack} />
          </label>
        </div>

        {initial.lineBound && canAccessAdmin ? (
          <div className={styles.permissionGrid}>
            {ADMIN_FEATURES.map((feature) => (
              <label key={feature.key} className={styles.permissionItem}>
                <input
                  type="checkbox"
                  className={styles.permissionCheckbox}
                  checked={features.includes(feature.key)}
                  onChange={(event) =>
                    setFeatures((prev) =>
                      event.target.checked
                        ? Array.from(new Set([...prev, feature.key]))
                        : prev.filter((key) => key !== feature.key),
                    )
                  }
                />
                <span className={styles.permissionText}>
                  <span className={styles.permissionLabel}>
                    {feature.label}
                  </span>
                  <span className={styles.permissionDesc}>
                    {feature.description}
                  </span>
                </span>
              </label>
            ))}
          </div>
        ) : initial.lineBound ? (
          <p className={styles.emptyHint}>
            開啟「可進後台」後，即可勾選要開放的功能權限。
          </p>
        ) : null}
      </section>

      <section className={styles.sectionCard}>
        <div className={styles.sectionHeaderRow}>
          <div>
            <h2 className={styles.sectionTitle}>班表</h2>
            <p className={styles.sectionHint}>時間刻度為 30 分鐘</p>
          </div>
          <div className={styles.quickButtons}>
            <button
              type="button"
              className={styles.quickButton}
              onClick={applyToEveryDay}
            >
              套用到每天
            </button>
            <button
              type="button"
              className={styles.quickButton}
              onClick={copyToWeekdays}
            >
              複製到平日
            </button>
          </div>
        </div>

        <div className={styles.scheduleList}>
          {WEEKDAY_ORDER.map((weekday) => (
            <div key={weekday} className={styles.scheduleRow}>
              <div className={styles.scheduleDayCell}>
                <span className={styles.scheduleDay}>
                  {WEEKDAY_LABELS[weekday]}
                </span>
                <label className={styles.switch}>
                  <input
                    type="checkbox"
                    checked={hours[weekday].isWorking}
                    onChange={(event) =>
                      updateHour(weekday, { isWorking: event.target.checked })
                    }
                    aria-label={`${WEEKDAY_LABELS[weekday]} 上班`}
                  />
                  <span className={styles.switchTrack} />
                </label>
              </div>
              <div className={styles.scheduleTimes}>
                <select
                  className={styles.timeSelect}
                  value={hours[weekday].start}
                  disabled={!hours[weekday].isWorking}
                  onChange={(event) =>
                    updateHour(weekday, { start: event.target.value })
                  }
                  aria-label={`${WEEKDAY_LABELS[weekday]} 開始時間`}
                >
                  {TIME_OPTIONS.map((time) => (
                    <option key={time} value={time}>
                      {time}
                    </option>
                  ))}
                </select>
                <span className={styles.timeDash} aria-hidden="true">
                  –
                </span>
                <select
                  className={styles.timeSelect}
                  value={hours[weekday].end}
                  disabled={!hours[weekday].isWorking}
                  onChange={(event) =>
                    updateHour(weekday, { end: event.target.value })
                  }
                  aria-label={`${WEEKDAY_LABELS[weekday]} 結束時間`}
                >
                  {TIME_OPTIONS.map((time) => (
                    <option key={time} value={time}>
                      {time}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.sectionCard}>
        <div className={styles.sectionHeaderRow}>
          <div>
            <h2 className={styles.sectionTitle}>可做服務</h2>
            <p className={styles.sectionHint}>已勾選 {selectedCount} 項</p>
          </div>
          <div className={styles.quickButtons}>
            <button
              type="button"
              className={styles.quickButton}
              onClick={() => setAllServices(true)}
            >
              全選
            </button>
            <button
              type="button"
              className={styles.quickButton}
              onClick={() => setAllServices(false)}
            >
              全取消
            </button>
          </div>
        </div>

        {serviceGroups.length === 0 ? (
          <p className={styles.emptyHint}>目前沒有啟用中的服務項目。</p>
        ) : (
          <div className={styles.serviceGroups}>
            {serviceGroups.map((group) => {
              const groupSelected = group.services.filter(
                (service) => selections[service.id],
              ).length;
              const allGroupSelected =
                group.services.length > 0 &&
                groupSelected === group.services.length;
              const expanded = Boolean(expandedGroups[group.id]);
              return (
                <div
                  key={group.id}
                  className={`${styles.serviceGroup} ${
                    expanded ? styles.serviceGroupOpen : ""
                  }`}
                >
                  <div className={styles.serviceGroupHeader}>
                    <button
                      type="button"
                      className={styles.serviceGroupToggle}
                      onClick={() => toggleGroup(group.id)}
                      aria-expanded={expanded}
                      aria-controls={`staff-service-group-${group.id}`}
                    >
                      <span
                        className={`${styles.categoryDot} ${
                          styles[
                            CATEGORY_DOT_CLASSES[group.colorIndex % 5]
                          ]
                        }`}
                        aria-hidden="true"
                      />
                      <span className={styles.serviceGroupName}>
                        {group.name}
                      </span>
                      <span className={styles.groupCount}>
                        {groupSelected} / {group.services.length}
                      </span>
                      <span className={styles.groupChevron} aria-hidden="true">
                        ›
                      </span>
                    </button>
                    <button
                      type="button"
                      className={styles.groupSelectButton}
                      onClick={() =>
                        setGroupServices(group, !allGroupSelected)
                      }
                      aria-label={`${group.name} ${
                        allGroupSelected ? "取消全選" : "全選"
                      }`}
                    >
                      {allGroupSelected ? "取消" : "全選"}
                    </button>
                  </div>
                  {expanded && (
                    <div
                      className={styles.serviceRows}
                      id={`staff-service-group-${group.id}`}
                    >
                      {group.services.map((service) => {
                        const checked = Boolean(selections[service.id]);
                        return (
                          <div key={service.id} className={styles.serviceRow}>
                            <label className={styles.serviceCheckLabel}>
                              <input
                                type="checkbox"
                                className={styles.serviceCheckbox}
                                checked={checked}
                                onChange={(event) =>
                                  setSelections((prev) => ({
                                    ...prev,
                                    [service.id]: event.target.checked,
                                  }))
                                }
                              />
                              <span className={styles.serviceName}>
                                {service.name}
                              </span>
                            </label>
                            <input
                              type="number"
                              className={styles.durationInput}
                              value={durations[service.id] ?? ""}
                              onChange={(event) =>
                                setDurations((prev) => ({
                                  ...prev,
                                  [service.id]: event.target.value,
                                }))
                              }
                              min={30}
                              step={30}
                              disabled={!checked}
                              placeholder={`預設 ${service.defaultDuration}`}
                              aria-label={`${service.name} 個人時長（分鐘）`}
                            />
                            <span className={styles.durationUnit}>分</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className={styles.saveBar}>
        <div className={styles.saveBarInner}>
          {error && (
            <p className={styles.formError} role="alert">
              {error}
            </p>
          )}
          <BusyButton
            type="submit"
            className={styles.saveButton}
            busy={pending}
          >
            儲存設定
          </BusyButton>
        </div>
      </div>
    </form>
  );
}
