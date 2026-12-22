"use client";

import { useRef, useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import {
  WALLET_ACCOUNTS,
  WALLET_ACCOUNT_LABELS,
  WALLET_LEDGER_KINDS,
  WALLET_LEDGER_KIND_LABELS,
  type WalletAccount,
  type WalletLedgerKind,
} from "@/lib/wallet";
import { adjustWalletAction, updateCustomerAction } from "../actions";
import styles from "../customers.module.css";

export type CustomerInfo = {
  id: string;
  name: string;
  phone: string;
  email: string;
  note: string;
  birthday: string;
};

export function CustomerInfoForm({ customer }: { customer: CustomerInfo }) {
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone);
  const [email, setEmail] = useState(customer.email);
  const [note, setNote] = useState(customer.note);
  const [birthday, setBirthday] = useState(customer.birthday);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setError(null);
    if (!name.trim()) {
      setError("請填寫客人姓名。");
      return;
    }
    setPending(true);
    let result;
    try {
      result = await updateCustomerAction({
        customerId: customer.id,
        name,
        phone,
        email,
        note,
        birthday,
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
    const query = new URLSearchParams({ notice: "已更新客人資料。" });
    // 整頁導覽：確保重新取得最新客人資料
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/admin/customers/${customer.id}?${query.toString()}`);
  };

  return (
    <form className={styles.editForm} onSubmit={handleSubmit}>
      <section className={styles.card} aria-label="基本資料">
        <h2 className={styles.sectionTitle}>基本資料</h2>
        <div className={styles.fieldRow}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>姓名</span>
            <input
              className={styles.input}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              required
              placeholder="客人姓名"
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>手機</span>
            <input
              className={styles.input}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              maxLength={30}
              inputMode="tel"
              placeholder="0912345678"
            />
          </label>
        </div>
        <div className={styles.fieldRow}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Email</span>
            <input
              className={styles.input}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              maxLength={120}
              type="email"
              placeholder="選填"
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>生日</span>
            <input
              className={styles.input}
              value={birthday}
              onChange={(event) => setBirthday(event.target.value)}
              type="date"
            />
          </label>
        </div>
      </section>

      <section className={styles.card} aria-label="備註">
        <h2 className={styles.sectionTitle}>備註</h2>
        <div className={styles.field}>
          <textarea
            className={styles.textarea}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={500}
            rows={3}
            placeholder="例如：偏好時段、膚況、注意事項"
            aria-label="備註"
          />
        </div>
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
            儲存資料
          </BusyButton>
        </div>
      </div>
    </form>
  );
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, "").slice(0, 8);
}

export function AdjustWalletForm({ customerId }: { customerId: string }) {
  const [account, setAccount] = useState<WalletAccount>("stored_value");
  const [direction, setDirection] = useState<"increase" | "decrease">(
    "increase",
  );
  const [kind, setKind] = useState<WalletLedgerKind>("adjust");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);

    const amountValue = Number(amount);
    if (!amount || !Number.isSafeInteger(amountValue) || amountValue <= 0) {
      setError(
        account === "course_sessions"
          ? "堂數需為大於 0 的整數。"
          : "金額需為大於 0 的整數。",
      );
      return;
    }
    if (!note.trim()) {
      setError("請填寫備註。");
      return;
    }
    if (kind === "opening" && direction === "decrease") {
      setError("期初餘額僅能為增加。");
      return;
    }

    submittingRef.current = true;
    setPending(true);
    let result;
    try {
      result = await adjustWalletAction({
        customerId,
        account,
        direction,
        amount: amountValue,
        kind,
        note,
      });
    } catch {
      submittingRef.current = false;
      setError("儲存失敗，請檢查網路後再試。");
      return;
    } finally {
      setPending(false);
    }
    if (!result.ok) {
      submittingRef.current = false;
      setError(result.error);
      return;
    }
    const query = new URLSearchParams({
      notice: `已更新${WALLET_ACCOUNT_LABELS[account]}餘額。`,
    });
    // 整頁導覽：確保重新取得最新餘額與流水
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/admin/customers/${customerId}?${query.toString()}`);
  };

  return (
    <form className={styles.card} onSubmit={handleSubmit}>
      <div>
        <h2 className={styles.sectionTitle}>手動調整</h2>
        <p className={styles.sectionHint}>
          增減會寫入流水並更新餘額；期初餘額請選擇「期初餘額」。
        </p>
      </div>

      <div className={styles.field}>
        <span className={styles.fieldLabel}>帳戶</span>
        <div className={styles.segmented} role="group" aria-label="選擇帳戶">
          {WALLET_ACCOUNTS.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={account === item}
              className={
                account === item ? styles.segmentActive : styles.segment
              }
              onClick={() => setAccount(item)}
            >
              {WALLET_ACCOUNT_LABELS[item]}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.field}>
        <span className={styles.fieldLabel}>增減</span>
        <div className={styles.segmented} role="group" aria-label="選擇增減">
          <button
            type="button"
            aria-pressed={direction === "increase"}
            className={
              direction === "increase" ? styles.segmentActive : styles.segment
            }
            onClick={() => setDirection("increase")}
          >
            增加
          </button>
          <button
            type="button"
            aria-pressed={direction === "decrease"}
            className={
              direction === "decrease" ? styles.segmentActive : styles.segment
            }
            onClick={() => setDirection("decrease")}
          >
            減少
          </button>
        </div>
      </div>

      <div className={styles.fieldRow}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>異動類型</span>
          <select
            className={styles.input}
            value={kind}
            onChange={(event) =>
              setKind(event.target.value as WalletLedgerKind)
            }
          >
            {WALLET_LEDGER_KINDS.map((item) => (
              <option key={item} value={item}>
                {WALLET_LEDGER_KIND_LABELS[item]}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>
            {account === "course_sessions" ? "堂數" : "金額（NT$）"}
          </span>
          <input
            className={`${styles.input} ${styles.inputRight}`}
            value={amount}
            onChange={(event) => setAmount(digitsOnly(event.target.value))}
            inputMode="numeric"
            pattern="[0-9]*"
            placeholder="0"
            aria-label={account === "course_sessions" ? "堂數" : "金額"}
          />
        </label>
      </div>

      <label className={styles.field}>
        <span className={styles.fieldLabel}>備註（必填）</span>
        <input
          className={styles.input}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={200}
          required
          placeholder="例如：開卡儲值、活動贈送、課程扣堂"
        />
      </label>

      {error && (
        <p className={styles.errorBox} role="alert">
          {error}
        </p>
      )}

      <div className={styles.formActions}>
        <BusyButton
          type="submit"
          className={styles.primaryButton}
          busy={pending}
        >
          儲存調整
        </BusyButton>
      </div>
    </form>
  );
}
