"use client";

import { useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import { LineLogoutButton } from "@/components/line-auth-provider";
import {
  normalizeNotifyPrefs,
  type NotifyPrefKey,
  type NotifyPrefs,
} from "@/lib/notify-prefs";
import styles from "./me.module.css";

const PREF_ROWS: {
  key: NotifyPrefKey;
  label: string;
  desc: string;
}[] = [
  { key: "booking", label: "預約提醒", desc: "預約成立、改期與取消通知" },
  { key: "visit", label: "到店前提醒", desc: "預約前一天與當天提醒" },
  { key: "promo", label: "售後與優惠通知", desc: "售後照護、權益到期與回診提醒" },
];

type ProfilePatch = {
  phone?: string;
  email?: string | null;
  notifyPrefs?: NotifyPrefs;
};

export default function MeSettings({
  phone,
  email,
  notifyPrefs,
  onSaved,
}: {
  phone: string | null;
  email: string | null;
  notifyPrefs: NotifyPrefs;
  onSaved: (patch: ProfilePatch) => void;
}) {
  const [phoneInput, setPhoneInput] = useState(phone ?? "");
  const [emailInput, setEmailInput] = useState(email ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<NotifyPrefs>(() =>
    normalizeNotifyPrefs(notifyPrefs),
  );
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [prefsNotice, setPrefsNotice] = useState<string | null>(null);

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
            phone: string | null;
            email: string | null;
            notifyPrefs?: NotifyPrefs;
          }
        | { ok: false; error?: string }
        | null;
      if (!response.ok || !data || !data.ok) {
        setError(data && "error" in data && data.error ? data.error : "儲存失敗，請稍後再試。");
        return;
      }
      setPhoneInput(data.phone ?? "");
      setEmailInput(data.email ?? "");
      onSaved({
        phone: data.phone ?? "",
        email: data.email,
        ...(data.notifyPrefs
          ? { notifyPrefs: normalizeNotifyPrefs(data.notifyPrefs) }
          : {}),
      });
      setNotice("會員資料已儲存。");
    } catch {
      setError("儲存失敗，請檢查網路後再試。");
    } finally {
      setSaving(false);
    }
  };

  const togglePref = async (key: NotifyPrefKey) => {
    if (prefsSaving) return;
    const previous = prefs;
    const next: NotifyPrefs = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    setPrefsSaving(true);
    setPrefsError(null);
    setPrefsNotice(null);
    try {
      const response = await fetch("/api/me/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notifyPrefs: next }),
      });
      const data = (await response.json().catch(() => null)) as
        | { ok: true; notifyPrefs: NotifyPrefs }
        | { ok: false; error?: string }
        | null;
      if (!response.ok || !data || !data.ok) {
        setPrefs(previous);
        setPrefsError(
          data && "error" in data && data.error
            ? data.error
            : "通知偏好儲存失敗，請稍後再試。",
        );
        return;
      }
      const saved = normalizeNotifyPrefs(data.notifyPrefs);
      setPrefs(saved);
      onSaved({ notifyPrefs: saved });
      setPrefsNotice("通知偏好已儲存。");
    } catch {
      setPrefs(previous);
      setPrefsError("通知偏好儲存失敗，請檢查網路後再試。");
    } finally {
      setPrefsSaving(false);
    }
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
            通知偏好儲存在會員資料，之後可隨時調整；訂金、候補與付款等重要通知仍會照常寄送。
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
              disabled={prefsSaving}
              onClick={() => void togglePref(row.key)}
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
        {prefsError && (
          <p className={styles.inlineError} role="alert">
            {prefsError}
          </p>
        )}
        {prefsNotice && (
          <p className={styles.inlineSuccess} role="status">
            {prefsNotice}
          </p>
        )}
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
