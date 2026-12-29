"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import {
  WEEKDAY_LABELS,
  addDays,
  findWorkingHour,
  formatMinutes,
  isPastSlot,
  parseDateString,
  taipeiLocalToIso,
  taipeiNowParts,
  timeToMinutes,
} from "@/lib/calendar";
import { isPeakDate, peakDepositNotice } from "@/lib/deposit";
import { createBookingAction } from "./actions";
import styles from "./booking.module.css";

export type BookingStaffOption = {
  id: string;
  name: string;
  durationMinutes: number;
};

export type BookingWorkingHour = {
  staffId: string;
  weekday: number;
  start: string;
  end: string;
  isWorking: boolean;
};

export type BookingBusyItem = {
  staffId: string | null;
  startsAt: string;
  endsAt: string;
};

const WAITLIST_RETURN_KEY = "booking-selection-after-waitlist";

export type BookingFlowProps = {
  shop: {
    id: string;
    name: string;
    address: string;
    phone: string;
    openTime: string;
    closeTime: string;
    closedWeekdays: number[];
    peakMode: boolean;
    peakStartDate: string;
    peakEndDate: string;
    peakDepositAmount: number;
    peakDepositDueHours: number;
  };
  service: {
    id: string;
    name: string;
    priceLabel: string;
    priceSnapshot: number | null;
    durationMinutes: number;
  };
  staff: BookingStaffOption[];
  hours: BookingWorkingHour[];
  busy: BookingBusyItem[];
  today: string;
  initialNote?: string;
};

export default function BookingFlow(props: BookingFlowProps) {
  const dates = Array.from({ length: 30 }, (_, index) =>
    addDays(props.today, index),
  );
  const shopOpenMinutes = timeToMinutes(props.shop.openTime) ?? 10 * 60;
  const shopCloseMinutes = timeToMinutes(props.shop.closeTime) ?? 19 * 60;
  const slotMinutesList: number[] = [];
  for (
    let minutes = shopOpenMinutes;
    minutes < shopCloseMinutes;
    minutes += 30
  ) {
    slotMinutesList.push(minutes);
  }

  const busyRanges = props.busy.map((item) => ({
    staffId: item.staffId,
    start: new Date(item.startsAt).getTime(),
    end: new Date(item.endsAt).getTime(),
  }));

  const shiftRangeForStaff = (
    staffId: string,
    dateStr: string,
    weekday: number,
  ): { startMs: number; endMs: number } | null => {
    const row = findWorkingHour(props.hours, staffId, weekday);
    if (!row || !row.isWorking) return null;
    const startMin = timeToMinutes(row.start);
    const endMin = timeToMinutes(row.end);
    if (startMin === null || endMin === null || endMin <= startMin) {
      return null;
    }
    return {
      startMs: new Date(taipeiLocalToIso(dateStr, row.start)).getTime(),
      endMs: new Date(taipeiLocalToIso(dateStr, row.end)).getTime(),
    };
  };

  const staffListFor = (key: string): BookingStaffOption[] =>
    key === "any"
      ? props.staff
      : props.staff.filter((member) => member.id === key);

  const dateClosedForList = (
    dateStr: string,
    list: BookingStaffOption[],
  ): boolean => {
    const parsed = parseDateString(dateStr);
    if (!parsed) return true;
    if (props.shop.closedWeekdays.includes(parsed.weekday)) return true;
    if (list.length === 0) return true;
    return list.every((member) => {
      const shift = shiftRangeForStaff(member.id, dateStr, parsed.weekday);
      if (!shift) return true;
      return busyRanges.some(
        (busy) =>
          busy.staffId === null &&
          busy.start <= shift.startMs &&
          busy.end >= shift.endMs,
      );
    });
  };

  const slotAvailableForStaff = (
    member: BookingStaffOption,
    dateStr: string,
    weekday: number,
    startMinutes: number,
  ): boolean => {
    if (props.shop.closedWeekdays.includes(weekday)) return false;
    const shift = shiftRangeForStaff(member.id, dateStr, weekday);
    if (!shift) return false;
    const startMs = new Date(
      taipeiLocalToIso(dateStr, formatMinutes(startMinutes)),
    ).getTime();
    const endMs = startMs + member.durationMinutes * 60_000;
    if (isPastSlot(dateStr, startMinutes, renderNowParts)) return false;
    if (startMs < shift.startMs || endMs > shift.endMs) return false;
    const shopCloseMs = new Date(
      taipeiLocalToIso(dateStr, formatMinutes(shopCloseMinutes)),
    ).getTime();
    if (endMs > shopCloseMs) return false;

    return !busyRanges.some(
      (busy) =>
        (busy.staffId === member.id || busy.staffId === null) &&
        busy.start < endMs &&
        busy.end > startMs,
    );
  };

  const slotAvailableForList = (
    dateStr: string,
    startMinutes: number,
    list: BookingStaffOption[],
  ): boolean => {
    const parsed = parseDateString(dateStr);
    if (!parsed) return false;
    return list.some((member) =>
      slotAvailableForStaff(member, dateStr, parsed.weekday, startMinutes),
    );
  };

  const dateHasSlotsForList = (
    dateStr: string,
    list: BookingStaffOption[],
  ): boolean =>
    slotMinutesList.some((minutes) =>
      slotAvailableForList(dateStr, minutes, list),
    );

  const [renderNowMs] = useState<number>(() => Date.now());
  const renderNowParts = taipeiNowParts(new Date(renderNowMs));
  const [staffKey, setStaffKey] = useState("any");
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    for (const date of dates) {
      if (
        !dateClosedForList(date, props.staff) &&
        dateHasSlotsForList(date, props.staff)
      ) {
        return date;
      }
    }
    for (const date of dates) {
      if (!dateClosedForList(date, props.staff)) return date;
    }
    return dates[0];
  });
  const [selectedTime, setSelectedTime] = useState<number | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState(props.initialNote ?? "");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submittingRef = useRef(false);

  const currentStaffList = staffListFor(staffKey);
  const selectedStaff =
    staffKey === "any"
      ? null
      : (props.staff.find((member) => member.id === staffKey) ?? null);
  const displayDuration = selectedStaff
    ? selectedStaff.durationMinutes
    : props.service.durationMinutes;

  // 目前選取必須在現有日期／美容師條件下仍可預約，避免留下假選取
  const effectiveSelectedTime =
    selectedTime !== null &&
    slotAvailableForList(selectedDate, selectedTime, currentStaffList)
      ? selectedTime
      : null;
  const coveredSlotMinutes = new Set<number>();
  if (effectiveSelectedTime !== null) {
    for (let offset = 0; offset < displayDuration; offset += 30) {
      const covered = effectiveSelectedTime + offset;
      if (slotMinutesList.includes(covered)) {
        coveredSlotMinutes.add(covered);
      }
    }
  }
  const selectedDateParts =
    effectiveSelectedTime !== null
      ? parseDateString(selectedDate)
      : null;
  const selectionSummary =
    effectiveSelectedTime !== null && selectedDateParts
      ? `已選 ${selectedDateParts.month}/${selectedDateParts.day}（${WEEKDAY_LABELS[selectedDateParts.weekday]}）${formatMinutes(effectiveSelectedTime)}–${formatMinutes(effectiveSelectedTime + displayDuration)} · 共 ${displayDuration} 分鐘`
      : null;

  // 從候補登記頁返回時，還原原本選取（只在首次載入執行）
  useEffect(() => {
    let restored: {
      staffKey: string;
      date: string;
      time: number;
    } | null = null;
    try {
      const raw = window.sessionStorage.getItem(WAITLIST_RETURN_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        serviceId?: string;
        date?: string;
        staffKey?: string;
        time?: number | null;
      };
      if (saved.serviceId !== props.service.id) return;
      if (typeof saved.time !== "number") return;
      const restoredStaffKey =
        saved.staffKey &&
        (saved.staffKey === "any" ||
          props.staff.some((member) => member.id === saved.staffKey))
          ? saved.staffKey
          : "any";
      const restoredDate =
        saved.date && dates.includes(saved.date) ? saved.date : null;
      if (!restoredDate) return;
      const restoredList = staffListFor(restoredStaffKey);
      if (
        dateClosedForList(restoredDate, restoredList) ||
        !slotAvailableForList(restoredDate, saved.time, restoredList)
      ) {
        return;
      }
      restored = {
        staffKey: restoredStaffKey,
        date: restoredDate,
        time: saved.time,
      };
    } catch {
      restored = null;
    }
    if (!restored) {
      window.sessionStorage.removeItem(WAITLIST_RETURN_KEY);
      return;
    }
    const timer = window.setTimeout(() => {
      window.sessionStorage.removeItem(WAITLIST_RETURN_KEY);
      setStaffKey(restored.staffKey);
      setSelectedDate(restored.date);
      setSelectedTime(restored.time);
      setError(null);
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rememberSelectionForWaitlist = () => {
    try {
      window.sessionStorage.setItem(
        WAITLIST_RETURN_KEY,
        JSON.stringify({
          serviceId: props.service.id,
          staffKey,
          date: selectedDate,
          time: effectiveSelectedTime,
        }),
      );
    } catch {
      // ignore
    }
  };

  const slotIsPast = (dateStr: string, minutes: number): boolean =>
    isPastSlot(dateStr, minutes, renderNowParts);
  const peakApplies = isPeakDate(
    {
      peakMode: props.shop.peakMode,
      peakStartDate: props.shop.peakStartDate,
      peakEndDate: props.shop.peakEndDate,
    },
    selectedDate,
  );

  const handleStaffChange = (key: string) => {
    setStaffKey(key);
    setSelectedTime(null);
    setError(null);
    const list = staffListFor(key);
    if (
      dateClosedForList(selectedDate, list) ||
      !dateHasSlotsForList(selectedDate, list)
    ) {
      const nextDate = dates.find(
        (date) =>
          !dateClosedForList(date, list) && dateHasSlotsForList(date, list),
      );
      if (nextDate) setSelectedDate(nextDate);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);

    if (!selectedDate) {
      setError("請選擇日期。");
      return;
    }
    if (selectedTime === null) {
      setError("請選擇開始時間。");
      return;
    }
    if (!customerName.trim()) {
      setError("請填寫姓名。");
      return;
    }
    const normalizedPhone = phone.replace(/[\s-]/g, "");
    if (!/^09\d{8}$/.test(normalizedPhone)) {
      setError("手機格式不正確，請輸入例如 0912345678。");
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Email 格式不正確。");
      return;
    }

    submittingRef.current = true;
    setPending(true);
    try {
      const result = await createBookingAction({
        serviceId: props.service.id,
        staffId: staffKey === "any" ? null : staffKey,
        date: selectedDate,
        startTime: formatMinutes(selectedTime),
        customerName,
        phone,
        email,
        note,
      });
      if (!result.ok) {
        setError(result.error);
        setPending(false);
        submittingRef.current = false;
        return;
      }
      router.push(`/book/success/${result.appointmentId}`);
    } catch {
      setError("預約送出失敗，請檢查網路後再試。");
      setPending(false);
      submittingRef.current = false;
    }
  };

  return (
    <form className={styles.flow} onSubmit={handleSubmit}>
      <section className={styles.summaryCard}>
        <h1 className={`${styles.serviceTitle} ${styles.serif}`}>
          {props.service.name}
        </h1>
        <div className={styles.summaryMeta}>
          <span className={styles.summaryPrice}>{props.service.priceLabel}</span>
          <span className={styles.summaryDuration}>
            時長 {displayDuration} 分鐘
          </span>
        </div>
        <p className={styles.shopLine}>
          {props.shop.name}
          {props.shop.address ? `・${props.shop.address}` : ""}
        </p>
      </section>

      <section className={styles.sectionBlock}>
        <h2 className={styles.sectionTitle}>選擇美容師</h2>
        <div className={styles.staffPills} role="group" aria-label="選擇美容師">
          <button
            type="button"
            aria-pressed={staffKey === "any"}
            className={
              staffKey === "any" ? styles.staffPillActive : styles.staffPill
            }
            onClick={() => handleStaffChange("any")}
          >
            不指定
          </button>
          {props.staff.map((member) => (
            <button
              key={member.id}
              type="button"
              aria-pressed={staffKey === member.id}
              className={
                staffKey === member.id
                  ? styles.staffPillActive
                  : styles.staffPill
              }
              onClick={() => handleStaffChange(member.id)}
            >
              {member.name}
            </button>
          ))}
        </div>
      </section>

      <section className={styles.sectionBlock}>
        <h2 className={styles.sectionTitle}>選擇日期</h2>
        <div className={styles.dateStrip} role="group" aria-label="選擇日期">
          {dates.map((date) => {
            const parsed = parseDateString(date);
            if (!parsed) return null;
            const closed = dateClosedForList(date, currentStaffList);
            const selected = date === selectedDate;
            const isToday = date === props.today;
            const classes = [
              styles.dateCell,
              selected ? styles.dateCellSelected : "",
              isToday && !selected ? styles.dateCellToday : "",
              closed ? styles.dateCellClosed : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <button
                key={date}
                type="button"
                className={classes}
                disabled={closed}
                aria-pressed={selected}
                onClick={() => {
                  setSelectedDate(date);
                  setSelectedTime(null);
                  setError(null);
                }}
              >
                <span className={styles.dateWeek}>
                  {closed ? "休" : WEEKDAY_LABELS[parsed.weekday]}
                </span>
                <span className={styles.dateNum}>
                  {parsed.month}/{parsed.day}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className={styles.sectionBlock}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>開始時間</h2>
          <span className={styles.sectionDuration}>{displayDuration} 分鐘</span>
        </div>
        {slotMinutesList.length === 0 ? (
          <p className={styles.emptyText}>目前沒有可預約的時段。</p>
        ) : (
          <>
            <div
              className={styles.timeGrid}
              role="group"
              aria-label="選擇開始時間"
            >
              {slotMinutesList.map((minutes) => {
                const available = slotAvailableForList(
                  selectedDate,
                  minutes,
                  currentStaffList,
                );
                const isStart = effectiveSelectedTime === minutes;
                const isConnected =
                  !isStart && coveredSlotMinutes.has(minutes) && available;
                const dateClosed = dateClosedForList(
                  selectedDate,
                  currentStaffList,
                );
                const slotPast = slotIsPast(selectedDate, minutes);
                if (!available && !dateClosed && !slotPast) {
                  const waitlistHref = `/book/${props.service.id}/waitlist?date=${encodeURIComponent(selectedDate)}&start=${encodeURIComponent(formatMinutes(minutes))}${staffKey !== "any" ? `&staff=${encodeURIComponent(staffKey)}` : ""}`;
                  return (
                    <a
                      key={minutes}
                      href={waitlistHref}
                      className={styles.waitlistSlot}
                      aria-label={`${formatMinutes(minutes)} 額滿，登記候補`}
                      onClick={rememberSelectionForWaitlist}
                    >
                      <span>{formatMinutes(minutes)}</span>
                      <span className={styles.waitlistBadge}>候補</span>
                    </a>
                  );
                }
                const classes = [
                  styles.timeSlot,
                  isStart
                    ? styles.timeSlotSelected
                    : isConnected
                      ? styles.timeSlotConnected
                      : "",
                  !available ? styles.timeSlotDisabled : "",
                  slotPast ? styles.timeSlotPast : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <button
                    key={minutes}
                    type="button"
                    className={classes}
                    disabled={!available}
                    aria-pressed={isStart}
                    aria-label={
                      slotPast
                        ? `${formatMinutes(minutes)} 已過，不可預約`
                        : isConnected
                          ? `${formatMinutes(minutes)}（連帶時段，點此改從此時段開始）`
                          : undefined
                    }
                    onClick={() => {
                      // 再點已選開始格：維持選取，不取消
                      if (effectiveSelectedTime === minutes) return;
                      setSelectedTime(minutes);
                      setError(null);
                    }}
                  >
                    <span>{formatMinutes(minutes)}</span>
                    {isStart ? (
                      <span className={styles.startBadge}>開始</span>
                    ) : slotPast ? (
                      <span className={styles.pastBadge}>已過</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            {!dateHasSlotsForList(selectedDate, currentStaffList) && (
              <p className={styles.emptyText}>
                {selectedDate <= props.today
                  ? "今日已無可預約時段，請選擇其他日期。"
                  : "這天已無可用時段，請選擇其他日期。"}
              </p>
            )}
          </>
        )}
      </section>

      <section className={styles.sectionBlock}>
        <h2 className={styles.sectionTitle}>聯絡資料</h2>
        <div className={styles.formFields}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>姓名</span>
            <input
              className={styles.input}
              value={customerName}
              onChange={(event) => setCustomerName(event.target.value)}
              maxLength={80}
              autoComplete="name"
              required
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>手機</span>
            <input
              className={styles.input}
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              maxLength={20}
              placeholder="0912345678"
              autoComplete="tel"
              required
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Email（選填）</span>
            <input
              className={styles.input}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              maxLength={120}
              autoComplete="email"
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>備註（選填）</span>
            <textarea
              className={styles.textarea}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
              maxLength={500}
            />
          </label>
        </div>
      </section>

      {peakApplies && (
        <p className={styles.depositNotice} role="note">
          {peakDepositNotice(
            props.shop.peakDepositAmount,
            props.shop.peakDepositDueHours,
          )}
        </p>
      )}

      {error && (
        <p className={styles.errorBox} role="alert">
          {error}
        </p>
      )}

      <div className={styles.submitBar}>
        <div className={styles.submitBarInner}>
          {selectionSummary && (
            <p className={styles.selectionSummary}>{selectionSummary}</p>
          )}
          <BusyButton
            type="submit"
            className={styles.submitButton}
            busy={pending}
            disabled={!dateHasSlotsForList(selectedDate, currentStaffList)}
          >
            送出預約
          </BusyButton>
        </div>
      </div>
    </form>
  );
}
