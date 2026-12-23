"use client";

import { useEffect, useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import { LineLogoutButton } from "@/components/line-auth-provider";
import styles from "./me.module.css";

type NotificationPrefs = {
  booking: boolean;
  visit: boolean;
  promo: boolean;
};

const DEFAULT_PREFS: NotificationPrefs = {
  booking: true,
  visit: true,
  promo: true,
};
const PREFS_STORAGE_KEY = "nuna_me_notify_prefs_v1";

const PREF_ROWS: {
  key: keyof NotificationPrefs;
  label: string;
  desc: string;
}[] = [
  { key: "booking", label: "預約提醒", desc: "預約成立、改期與取消通知" },
  { key: "visit", label: "到店前提醒", desc: "預約前一天與當天提醒" },
  { key: "promo", label: "售後與優惠通知", desc: "售後權益到期與活動資訊" },
];

export default function MeSettings({
  phone,
  email,
  onSaved,
}: {
  phone: string | null;
  email: string | null;
  onSaved: (patch: { phone: string; email: string | null }) => void;
}) {
  const [phoneInput, setPhoneInput] = useState(phone ?? "");
  const [emailInput, setEmailInput] = useState(email ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
        setPrefs({
          booking: parsed.booking !== false,
          visit: parsed.visit !== false,
          promo: parsed.promo !== false,
        });
      } catch {
        // 忽略無法讀取的裝置設定
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/me/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phoneInput, email: emailInput }),
      });
      const data = (await response.json().catch(() => null)) as
        | {
            ok: true;
            phone: string;
            email: string | null;
          }
        | { ok: false; error?: string }
        | null;
      if (!response.ok || !data || !data.ok) {
        setError(data && "error" in data && data.error ? data.error : "儲存失敗，請稍後再試。");
        return;
      }
      setPhoneInput(data.phone);
      setEmailInput(data.email ?? "");
      onSaved({ phone: data.phone, email: data.email });
      setNotice("會員資料已儲存。");
    } catch {
      setError("儲存失敗，請檢查網路後再試。");
    } finally {
      setSaving(false);
    }
  };

  const togglePref = (key: keyof NotificationPrefs) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // 忽略無法寫入的裝置設定
      }
      return next;
    });
  };

  return (
    <div className={styles.settingsPanel}>
      <section className={styles.settingsCard}>
        <div className={styles.settingsHead}>
          <h2 className={styles.sectionTitle}>會員資料</h2>
          <p className={styles.settingsHint}>
            手機號碼用於預約查詢，Email 用於接收店家通知。
          </p>
        </div>
        <form className={styles.settingsForm} onSubmit={handleSave}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>手機號碼</span>
            <input
              className={styles.fieldInput}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phoneInput}
              onChange={(event) => setPhoneInput(event.target.value)}
              placeholder="0912345678"
              maxLength={20}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Email</span>
            <input
              className={styles.fieldInput}
              type="email"
              inputMode="email"
              autoComplete="email"
              value={emailInput}
              onChange={(event) => setEmailInput(event.target.value)}
              placeholder="name@example.com"
              maxLength={120}
            />
          </label>
          {error && (
            <p className={styles.inlineError} role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className={styles.inlineSuccess} role="status">
              {notice}
            </p>
          )}
          <BusyButton
            type="submit"
            className={styles.saveButton}
            busy={saving}
          >
            儲存會員資料
          </BusyButton>
        </form>
      </section>

      <section className={styles.settingsCard}>
        <div className={styles.settingsHead}>
          <h2 className={styles.sectionTitle}>通知偏好</h2>
          <p className={styles.settingsHint}>
            通知偏好儲存在此裝置，之後可隨時調整。
          </p>
        </div>
        <div className={styles.prefList}>
          {PREF_ROWS.map((row) => (
            <button
              key={row.key}
              type="button"
              role="switch"
              aria-checked={prefs[row.key]}
              aria-label={row.label}
              className={styles.prefRow}
              onClick={() => togglePref(row.key)}
            >
              <span className={styles.prefText}>
                <span className={styles.prefLabel}>{row.label}</span>
                <span className={styles.prefDesc}>{row.desc}</span>
              </span>
              <span
                className={`${styles.switchTrack} ${
                  prefs[row.key] ? styles.switchTrackOn : ""
                }`}
                aria-hidden="true"
              >
                <span className={styles.switchThumb} />
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className={styles.settingsCard}>
        <div className={styles.settingsHead}>
          <h2 className={styles.sectionTitle}>帳號</h2>
          <p className={styles.settingsHint}>
            登出後收藏與預約資料仍會保留，下次登入即可查看。
          </p>
        </div>
        <LineLogoutButton className={styles.logoutButton}>
          登出 LINE 帳號
        </LineLogoutButton>
      </section>
    </div>
  );
}
