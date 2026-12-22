"use client";

import { useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import { formatMinutes, timeToMinutes } from "@/lib/calendar";
import {
  lookupWaitlistCustomerAction,
  registerWaitlistAction,
} from "./actions";
import styles from "../booking.module.css";

type StaffItem = { id: string; name: string; durationMinutes: number | null };

export default function WaitlistForm({
  service,
  staff,
  initialDate,
  initialStart,
  initialStaffId,
}: {
  service: {
    id: string;
    name: string;
    durationMinutes: number;
    priceLabel: string;
  };
  staff: StaffItem[];
  initialDate: string;
  initialStart: string;
  initialStaffId: string;
}) {
  const [staffId, setStaffId] = useState(initialStaffId || "any");
  const selectedStaff = staff.find((member) => member.id === staffId);
  const durationMinutes =
    selectedStaff?.durationMinutes && selectedStaff.durationMinutes > 0
      ? selectedStaff.durationMinutes
      : service.durationMinutes;
  const startMinutes = timeToMinutes(initialStart) ?? 600;
  const endMinutes = startMinutes + durationMinutes;
  const fixedRangeText = `${initialDate} ${initialStart}–${formatMinutes(endMinutes)}（${durationMinutes}分鐘）`;
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{
    alreadyInList: boolean;
  } | null>(null);

  const handlePhoneLookup = async () => {
    const digits = phone.replace(/\D/g, "");
    if (!/^09\d{8}$/.test(digits)) return;
    try {
      const result = await lookupWaitlistCustomerAction({ phone: digits });
      if (!result.ok || !result.found) return;
      if (result.name) setName((prev) => prev || result.name || "");
      if (result.email) setEmail((prev) => prev || result.email || "");
    } catch {
      // ignore
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("請填寫姓名。");
      return;
    }
    const digits = phone.replace(/\D/g, "");
    if (!/^09\d{8}$/.test(digits)) {
      setError("請填寫正確的 10 碼手機號碼。");
      return;
    }
    setPending(true);
    try {
      const result = await registerWaitlistAction({
        serviceId: service.id,
        staffId: staffId === "any" ? "" : staffId,
        date: initialDate,
        desiredStart: initialStart,
        customerName: name,
        phone: digits,
        email,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      try {
        window.localStorage.setItem(
          "waitlist_contact",
          JSON.stringify({ name, phone: digits, email }),
        );
      } catch {
        // ignore
      }
      setSuccess({ alreadyInList: Boolean(result.alreadyInList) });
    } catch {
      setError("登記失敗，請檢查網路後再試。");
    } finally {
      setPending(false);
    }
  };

  if (success) {
    return (
      <section className={styles.successCard}>
        <h1 className={`${styles.successTitle} ${styles.serif}`}>
          {success.alreadyInList ? "你已在候補名單" : "已登記候補"}
        </h1>
        <p className={styles.successSub}>
          {success.alreadyInList
            ? "同日期同服務已有候補紀錄，有客人取消時會依順位通知你。"
            : "有空位釋出時，會寄信通知你回來認領，請留意信箱。"}
        </p>
        <div className={styles.successActions}>
          <a href="/my-bookings" className={styles.primaryAction}>
            查看我的候補
          </a>
          <a href={`/book/${service.id}`} className={styles.secondaryAction}>
            回到預約頁
          </a>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.waitlistCard}>
      <div className={styles.waitlistSummary}>
        <h2 className={styles.waitlistServiceName}>{service.name}</h2>
        <p className={styles.waitlistSummaryText}>
          {initialDate}・{service.durationMinutes} 分鐘・{service.priceLabel}
        </p>
      </div>

      <form className={styles.waitlistForm} onSubmit={handleSubmit}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>美容師</span>
          <select
            className={styles.input}
            value={staffId}
            onChange={(event) => setStaffId(event.target.value)}
          >
            <option value="any">不指定</option>
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>

        <div className={styles.waitlistFixedSlot}>
          <span className={styles.fieldLabel}>候補時段（固定）</span>
          <p className={styles.waitlistFixedTime}>{fixedRangeText}</p>
          <p className={styles.waitlistFixedHint}>
            有空位完整涵蓋此時段時，會依登記順序通知你認領。
          </p>
        </div>

        <label className={styles.field}>
          <span className={styles.fieldLabel}>姓名</span>
          <input
            className={styles.input}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            autoComplete="name"
            placeholder="請填寫姓名"
          />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>手機</span>
          <input
            className={styles.input}
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            onBlur={handlePhoneLookup}
            inputMode="tel"
            autoComplete="tel"
            maxLength={14}
            placeholder="09xxxxxxxx"
          />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Email（選填，用於通知候補）</span>
          <input
            className={styles.input}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            type="email"
            autoComplete="email"
            maxLength={120}
            placeholder="name@example.com"
          />
        </label>

        {error && (
          <p className={styles.errorBox} role="alert">
            {error}
          </p>
        )}

        <BusyButton
          type="submit"
          className={styles.depositSubmitButton}
          busy={pending}
        >
          登記候補
        </BusyButton>
      </form>
    </section>
  );
}
