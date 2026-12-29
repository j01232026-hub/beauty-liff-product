"use client";

import { useActionState, useEffect } from "react";
import BusyButton from "@/components/busy-button";
import { completeShopSetupAction } from "./actions";
import type { ShopSetupState } from "@/lib/platform-types";
import styles from "./setup.module.css";

type SetupInitial = {
  name: string;
  nameEn: string;
  phone: string;
  address: string;
  openTime: string;
  closeTime: string;
  closedWeekdays: number[];
  contactEmail: string;
};

const INITIAL_STATE: ShopSetupState = { error: null };

const WEEKDAYS = [
  { value: 1, label: "週一" },
  { value: 2, label: "週二" },
  { value: 3, label: "週三" },
  { value: 4, label: "週四" },
  { value: 5, label: "週五" },
  { value: 6, label: "週六" },
  { value: 0, label: "週日" },
];

export default function SetupForm({
  initial,
  onboarding,
}: {
  initial: SetupInitial;
  onboarding: boolean;
}) {
  const [state, action, pending] = useActionState(
    completeShopSetupAction,
    INITIAL_STATE,
  );
  const redirectTarget = state.ok && state.redirectTo ? state.redirectTo : null;

  useEffect(() => {
    if (!redirectTarget) return;
    // 整頁導向，確保拿到最新版頁面與快取資料
    window.location.assign(redirectTarget);
  }, [redirectTarget]);

  return (
    <form action={action} className={styles.form} aria-busy={pending || undefined}>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="setup-name">
          店家名稱 <span className={styles.required}>*</span>
        </label>
        <input
          id="setup-name"
          name="name"
          type="text"
          required
          maxLength={80}
          defaultValue={initial.name}
          className={styles.input}
          placeholder="例如：帑娜美學"
        />
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="setup-name-en">
          英文名稱
        </label>
        <input
          id="setup-name-en"
          name="name_en"
          type="text"
          maxLength={80}
          defaultValue={initial.nameEn}
          className={styles.input}
          placeholder="例如：NUNA BEAUTY"
        />
      </div>

      <div className={styles.row}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="setup-phone">
            店家電話 <span className={styles.required}>*</span>
          </label>
          <input
            id="setup-phone"
            name="phone"
            type="tel"
            required
            maxLength={40}
            defaultValue={initial.phone}
            className={styles.input}
            placeholder="02-1234-5678"
          />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="setup-email">
            聯絡 Email
          </label>
          <input
            id="setup-email"
            name="contact_email"
            type="email"
            maxLength={200}
            defaultValue={initial.contactEmail}
            className={styles.input}
            placeholder="hello@example.com"
          />
        </div>
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="setup-address">
          店家地址 <span className={styles.required}>*</span>
        </label>
        <input
          id="setup-address"
          name="address"
          type="text"
          required
          maxLength={200}
          defaultValue={initial.address}
          className={styles.input}
          placeholder="門市完整地址"
        />
      </div>

      <div className={styles.row}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="setup-open">
            開始營業時間 <span className={styles.required}>*</span>
          </label>
          <input
            id="setup-open"
            name="open_time"
            type="time"
            required
            defaultValue={initial.openTime}
            className={styles.input}
          />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="setup-close">
            結束營業時間 <span className={styles.required}>*</span>
          </label>
          <input
            id="setup-close"
            name="close_time"
            type="time"
            required
            defaultValue={initial.closeTime}
            className={styles.input}
          />
        </div>
      </div>

      <fieldset className={styles.weekdayFieldset}>
        <legend className={styles.label}>公休日</legend>
        <div className={styles.weekdays}>
          {WEEKDAYS.map((day) => (
            <label key={day.value} className={styles.weekdayChip}>
              <input
                type="checkbox"
                name="closed_weekdays"
                value={day.value}
                defaultChecked={initial.closedWeekdays.includes(day.value)}
              />
              <span>{day.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {state.error && (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      )}

      <BusyButton
        type="submit"
        className={styles.submitButton}
        busy={pending || Boolean(redirectTarget)}
        busyText={redirectTarget ? "已儲存，正在重新整理…" : "處理中…"}
      >
        {onboarding ? "完成開通，進入後台" : "儲存開通資料"}
      </BusyButton>
    </form>
  );
}
