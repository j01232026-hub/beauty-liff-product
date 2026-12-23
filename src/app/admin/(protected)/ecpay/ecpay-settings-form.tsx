"use client";

import { useState, type FormEvent } from "react";
import type { EcpaySettingsPublic } from "@/lib/ecpay-server";
import {
  saveEcpaySettingsAction,
  type SaveEcpaySettingsResult,
} from "./actions";
import styles from "./ecpay.module.css";

type EcpaySettingsFormProps = {
  initial: EcpaySettingsPublic;
};

export default function EcpaySettingsForm({ initial }: EcpaySettingsFormProps) {
  const [masks, setMasks] = useState(initial);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [mode, setMode] = useState<"test" | "prod">(initial.mode);
  const [merchantId, setMerchantId] = useState(
    initial[initial.mode].merchantId,
  );
  const [hashKey, setHashKey] = useState("");
  const [hashIv, setHashIv] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const modeInfo = masks[mode];

  const switchMode = (next: "test" | "prod") => {
    if (next === mode || pending) return;
    setMode(next);
    setMerchantId(masks[next].merchantId);
    setHashKey("");
    setHashIv("");
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const result: SaveEcpaySettingsResult = await saveEcpaySettingsAction({
        enabled,
        mode,
        merchantId,
        hashKey,
        hashIv,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMasks(result.settings);
      setEnoughStateFromSaved(result);
      setHashKey("");
      setHashIv("");
      setNotice(result.notice);
    } catch {
      setError("儲存綠界設定失敗，請稍後再試。");
    } finally {
      setPending(false);
    }
  };

  const setEnoughStateFromSaved = (result: {
    settings: EcpaySettingsPublic;
  }) => {
    setEnabled(result.settings.enabled);
    setMode(result.settings.mode);
    setMerchantId(result.settings[result.settings.mode].merchantId);
  };

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      <section className={styles.sectionCard}>
        <div className={styles.switchRow}>
          <div className={styles.switchText}>
            <h2 className={styles.cardTitle}>信用卡收款（綠界）</h2>
            <p className={styles.cardDesc}>
              開啟後，客人付款頁才會出現信用卡選項
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="信用卡收款（綠界）"
            className={
              enabled ? styles.switchOn : styles.switchOff
            }
            onClick={() => {
              setEnabled((prev) => !prev);
              setError(null);
              setNotice(null);
            }}
          >
            <span className={styles.switchKnob} aria-hidden="true" />
          </button>
        </div>
        <p className={styles.cardHint}>預設關閉；關閉時客人看不到刷卡選項。</p>
      </section>

      <section className={styles.sectionCard}>
        <div className={styles.fieldBlock}>
          <span className={styles.fieldLabel}>模式</span>
          <div
            className={styles.segmented}
            role="radiogroup"
            aria-label="綠界模式"
          >
            <button
              type="button"
              role="radio"
              aria-checked={mode === "test"}
              className={
                mode === "test" ? styles.segmentActive : styles.segment
              }
              onClick={() => switchMode("test")}
            >
              測試模式
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === "prod"}
              className={
                mode === "prod" ? styles.segmentActive : styles.segment
              }
              onClick={() => switchMode("prod")}
            >
              正式模式
            </button>
          </div>
        </div>

        <label className={styles.fieldBlock}>
          <span className={styles.fieldLabel}>特店編號 MerchantID</span>
          <div className={styles.inputWrap}>
            <input
              className={styles.input}
              value={merchantId}
              onChange={(event) => {
                setMerchantId(event.target.value);
                setError(null);
                setNotice(null);
              }}
              placeholder={
                mode === "test"
                  ? "測試模式預設 2000132"
                  : "請輸入正式特店編號"
              }
              autoComplete="off"
              inputMode="text"
            />
            {mode === "test" &&
              merchantId === modeInfo.merchantId &&
              modeInfo.merchantIdIsTestDefault && (
                <span className={styles.inputSuffix}>（測試）</span>
              )}
          </div>
        </label>

        <label className={styles.fieldBlock}>
          <span className={styles.fieldLabelRow}>
            <span>HashKey</span>
            <span className={styles.keepHint}>
              {modeInfo.keyMask ? "留空表示不變更" : "尚未設定"}
            </span>
          </span>
          <input
            className={styles.input}
            type="password"
            value={hashKey}
            onChange={(event) => {
              setHashKey(event.target.value);
              setError(null);
              setNotice(null);
            }}
            placeholder={
              modeInfo.keyMask
                ? modeInfo.keyMask
                : "請輸入 HashKey"
            }
            autoComplete="new-password"
            spellCheck={false}
          />
        </label>

        <label className={styles.fieldBlock}>
          <span className={styles.fieldLabelRow}>
            <span>HashIV</span>
            <span className={styles.keepHint}>
              {modeInfo.ivMask ? "留空表示不變更" : "尚未設定"}
            </span>
          </span>
          <input
            className={styles.input}
            type="password"
            value={hashIv}
            onChange={(event) => {
              setHashIv(event.target.value);
              setError(null);
              setNotice(null);
            }}
            placeholder={
              modeInfo.ivMask ? modeInfo.ivMask : "請輸入 HashIV"
            }
            autoComplete="new-password"
            spellCheck={false}
          />
        </label>

        <p className={styles.secretNote}>
          金鑰只存後端加密，客人端永遠看不到。
        </p>
      </section>

      {error && (
        <p className={styles.errorBanner} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={styles.noticeBanner} role="status">
          {notice}
        </p>
      )}

      <div className={styles.saveBar}>
        <button
          type="submit"
          className={styles.saveButton}
          disabled={pending}
          aria-busy={pending}
        >
          {pending ? "儲存中…" : "儲存設定"}
        </button>
      </div>
    </form>
  );
}
