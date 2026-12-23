"use client";

import Link from "next/link";
import { useState } from "react";
import BusyButton from "@/components/busy-button";
import bookingStyles from "../book/[serviceId]/booking.module.css";
import modalStyles from "../my-bookings/my-bookings.module.css";
import {
  WEEKDAY_LABELS,
  addDays,
  formatMinutes,
  isoToTaipeiParts,
  parseDateString,
  timeToMinutes,
} from "@/lib/calendar";
import {
  getSlotMinutes,
  isDateClosedForStaff,
  isSlotAvailableForStaff,
  toBusyRanges,
} from "@/lib/availability";
import {
  formatTaipeiDateTime,
  normalizeDepositStatus,
} from "@/lib/deposit";
import {
  cancelMyBookingAction,
  getRescheduleOptionsAction,
  rescheduleMyBookingAction,
  type MyBookingItem,
  type RescheduleOptions,
} from "../my-bookings/actions";
import styles from "./me.module.css";

const STATUS_LABELS: Record<string, string> = {
  confirmed: "已確認",
  cancelled: "已取消",
  completed: "已完成",
  no_show: "未到",
};

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

function statusClass(status: string): string {
  if (status === "confirmed") return styles.bookingStatusConfirmed;
  if (status === "cancelled") return styles.bookingStatusMuted;
  if (status === "completed") return styles.bookingStatusDone;
  return styles.bookingStatusMuted;
}

function depositStatusText(booking: MyBookingItem): string | null {
  if (!booking.depositAmount || booking.depositAmount <= 0) return null;
  const status = normalizeDepositStatus(booking.depositStatus);
  if (status === "none") return null;
  if (status === "pending") {
    return booking.depositDueAt
      ? `待付款（期限 ${formatTaipeiDateTime(booking.depositDueAt)}）`
      : "待付款";
  }
  if (status === "submitted") return "已送出，店家核對中";
  if (status === "confirmed") return "已確認（到店折抵）";
  if (status === "waived") return "免付訂金";
  if (status === "refunded") return "已退款";
  if (status === "forfeited") return "已沒收";
  if (status === "expired") return "已逾期取消";
  return null;
}

function formatBookingDateTime(startsAt: string, endsAt: string): string {
  const start = isoToTaipeiParts(startsAt);
  const end = isoToTaipeiParts(endsAt);
  const parsed = parseDateString(start.date);
  const dateLabel = parsed
    ? `${parsed.year}年${parsed.month}月${parsed.day}日（${WEEKDAY_LABELS[parsed.weekday]}）`
    : start.date;
  return `${dateLabel} ${start.time}–${end.time}`;
}

function formatPrice(price: number | null): string {
  return price !== null ? `NT$ ${Number(price).toLocaleString("zh-TW")}` : "—";
}

export default function MeBookings({
  bookings,
  phone,
  onChanged,
  notify,
}: {
  bookings: MyBookingItem[];
  phone: string | null;
  onChanged: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const [nowMs] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<MyBookingItem | null>(
    null,
  );
  const [cancelPending, setCancelPending] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelDepositMode, setCancelDepositMode] = useState<
    "refund" | "forfeit" | null
  >(null);

  const [rescheduleBooking, setRescheduleBooking] =
    useState<MyBookingItem | null>(null);
  const [rescheduleData, setRescheduleData] =
    useState<RescheduleOptions | null>(null);
  const [rescheduleLoading, setRescheduleLoading] = useState(false);
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);
  const [reschedulePending, setReschedulePending] = useState(false);
  const [selectedDate, setSelectedDate] = useState("");
  const [selectedTime, setSelectedTime] = useState<number | null>(null);

  const activePhone = phone ?? "";

  const handleConfirmCancel = async () => {
    if (!confirmCancel || cancelPending) return;
    setCancelPending(true);
    setCancelError(null);
    let result;
    try {
      result = await cancelMyBookingAction({
        phone: activePhone,
        appointmentId: confirmCancel.id,
      });
    } catch {
      setCancelError("取消失敗，請檢查網路後再試。");
      return;
    } finally {
      setCancelPending(false);
    }
    if (!result.ok) {
      setCancelError(result.error);
      return;
    }
    setConfirmCancel(null);
    setError(null);
    notify("已取消預約。");
    await onChanged();
  };

  const findInitialDate = (data: RescheduleOptions): string => {
    const dates = Array.from({ length: 30 }, (_, index) =>
      addDays(data.today, index),
    );
    const busyRanges = toBusyRanges(data.busy);
    const slots = getSlotMinutes(data.shop.openTime, data.shop.closeTime);
    const closeMinutes = timeToMinutes(data.shop.closeTime) ?? 19 * 60;
    for (const date of dates) {
      const parsed = parseDateString(date);
      if (!parsed) continue;
      const closed = isDateClosedForStaff({
        dateStr: date,
        weekday: parsed.weekday,
        staffId: data.staffId,
        hours: data.hours,
        busyRanges,
        closedWeekdays: data.shop.closedWeekdays,
      });
      if (closed) continue;
      const hasSlots = slots.some((minutes) =>
        isSlotAvailableForStaff({
          dateStr: date,
          weekday: parsed.weekday,
          startMinutes: minutes,
          durationMinutes: data.durationMinutes,
          staffId: data.staffId,
          hours: data.hours,
          busyRanges,
          closedWeekdays: data.shop.closedWeekdays,
          shopCloseMinutes: closeMinutes,
          nowMs: Date.now(),
        }),
      );
      if (hasSlots) return date;
    }
    return dates[0] ?? data.today;
  };

  const openReschedule = async (booking: MyBookingItem) => {
    setRescheduleBooking(booking);
    setRescheduleData(null);
    setRescheduleError(null);
    setSelectedDate("");
    setSelectedTime(null);
    setRescheduleLoading(true);
    try {
      const result = await getRescheduleOptionsAction({
        phone: activePhone,
        appointmentId: booking.id,
      });
      if (!result.ok) {
        setRescheduleError(result.error);
        return;
      }
      setRescheduleData(result.data);
      setSelectedDate(findInitialDate(result.data));
    } catch {
      setRescheduleError("載入可預約時段失敗，請稍後再試。");
    } finally {
      setRescheduleLoading(false);
    }
  };

  const handleConfirmReschedule = async () => {
    if (!rescheduleBooking || reschedulePending) return;
    if (!selectedDate || selectedTime === null) {
      setRescheduleError("請選擇新的日期與時間。");
      return;
    }
    setReschedulePending(true);
    setRescheduleError(null);
    let result;
    try {
      result = await rescheduleMyBookingAction({
        phone: activePhone,
        appointmentId: rescheduleBooking.id,
        date: selectedDate,
        startTime: formatMinutes(selectedTime),
      });
    } catch {
      setRescheduleError("改期失敗，請檢查網路後再試。");
      return;
    } finally {
      setReschedulePending(false);
    }
    if (!result.ok) {
      setRescheduleError(result.error);
      return;
    }
    setRescheduleBooking(null);
    setRescheduleData(null);
    setError(null);
    notify("已改期，新的預約時間已更新。");
    await onChanged();
  };

  const sortedBookings = [...bookings].sort(
    (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
  );
  const upcomingBookings = sortedBookings.filter(
    (booking) => new Date(booking.startsAt).getTime() >= nowMs,
  );
  const pastBookings = sortedBookings
    .filter((booking) => new Date(booking.startsAt).getTime() < nowMs)
    .reverse();

  const rescheduleDates = rescheduleData
    ? Array.from({ length: 30 }, (_, index) =>
        addDays(rescheduleData.today, index),
      )
    : [];
  const rescheduleSlots = rescheduleData
    ? getSlotMinutes(
        rescheduleData.shop.openTime,
        rescheduleData.shop.closeTime,
      )
    : [];
  const rescheduleBusyRanges = rescheduleData
    ? toBusyRanges(rescheduleData.busy)
    : [];
  const rescheduleCloseMinutes = rescheduleData
    ? (timeToMinutes(rescheduleData.shop.closeTime) ?? 19 * 60)
    : 19 * 60;

  const isRescheduleDateClosed = (dateStr: string): boolean => {
    if (!rescheduleData) return true;
    const parsed = parseDateString(dateStr);
    if (!parsed) return true;
    return isDateClosedForStaff({
      dateStr,
      weekday: parsed.weekday,
      staffId: rescheduleData.staffId,
      hours: rescheduleData.hours,
      busyRanges: rescheduleBusyRanges,
      closedWeekdays: rescheduleData.shop.closedWeekdays,
    });
  };

  const isRescheduleSlotAvailable = (
    dateStr: string,
    minutes: number,
  ): boolean => {
    if (!rescheduleData) return false;
    const parsed = parseDateString(dateStr);
    if (!parsed) return false;
    return isSlotAvailableForStaff({
      dateStr,
      weekday: parsed.weekday,
      startMinutes: minutes,
      durationMinutes: rescheduleData.durationMinutes,
      staffId: rescheduleData.staffId,
      hours: rescheduleData.hours,
      busyRanges: rescheduleBusyRanges,
      closedWeekdays: rescheduleData.shop.closedWeekdays,
      shopCloseMinutes: rescheduleCloseMinutes,
      nowMs,
    });
  };

  const renderBookingCard = (booking: MyBookingItem) => {
    const depositStatus = normalizeDepositStatus(booking.depositStatus);
    return (
      <article key={booking.id} className={styles.bookingCard}>
        <div className={styles.bookingHead}>
          <h3 className={styles.bookingService}>{booking.serviceName}</h3>
          <span
            className={`${styles.bookingStatus} ${statusClass(booking.status)}`}
          >
            {statusLabel(booking.status)}
          </span>
        </div>
        <p className={styles.bookingWhen}>
          {formatBookingDateTime(booking.startsAt, booking.endsAt)}
        </p>
        <div className={styles.bookingMetaGrid}>
          <span>美容師 {booking.staffName || "—"}</span>
          <span>{formatPrice(booking.priceSnapshot)}</span>
        </div>
        {depositStatusText(booking) && (
          <p className={styles.bookingDeposit}>
            訂金 NT$ {booking.depositAmount.toLocaleString("zh-TW")}・
            {depositStatusText(booking)}
          </p>
        )}
        {depositStatus === "pending" && booking.canModify && (
          <div className={styles.bookingLinks}>
            <a
              href={`/pay/${booking.id}`}
              className={styles.bookingPayLink}
            >
              前往線上付款（信用卡）
            </a>
            <a
              href={`/book/success/${booking.id}`}
              className={styles.bookingSecondaryLink}
            >
              填寫匯款末五碼
            </a>
          </div>
        )}
        {booking.canModify && (
          <div className={styles.bookingActions}>
            <button
              type="button"
              className={styles.bookingRescheduleButton}
              onClick={() => void openReschedule(booking)}
            >
              改期
            </button>
            <button
              type="button"
              className={styles.bookingCancelButton}
              onClick={() => {
                setConfirmCancel(booking);
                setCancelError(null);
                const activeDeposit =
                  booking.depositAmount > 0 &&
                  ["pending", "submitted", "confirmed"].includes(depositStatus);
                if (!activeDeposit) {
                  setCancelDepositMode(null);
                } else {
                  const hoursBefore =
                    (new Date(booking.startsAt).getTime() - Date.now()) /
                    3_600_000;
                  setCancelDepositMode(
                    hoursBefore >= 48 ? "refund" : "forfeit",
                  );
                }
              }}
            >
              取消預約
            </button>
          </div>
        )}
      </article>
    );
  };

  if (bookings.length === 0) {
    return (
      <div className={styles.emptyCard}>
        <span className={styles.emptyIcon} aria-hidden="true">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="18" height="16" rx="3" />
            <path d="M3 10h18M8 3v4M16 3v4" />
          </svg>
        </span>
        <p className={styles.emptyTitle}>還沒有預約紀錄</p>
        <p className={styles.emptyText}>
          完成第一筆預約後，即將到來與歷史紀錄都會顯示在這裡。
        </p>
        <Link href="/" className={styles.emptyAction}>
          去看看服務
        </Link>
      </div>
    );
  }

  return (
    <div className={styles.bookingsPanel}>
      {error && (
        <p className={styles.inlineError} role="alert">
          {error}
        </p>
      )}

      <section className={styles.bookingSection}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>即將到來</h2>
          <span className={styles.sectionCount}>{upcomingBookings.length}</span>
        </div>
        {upcomingBookings.length === 0 ? (
          <div className={styles.emptyInline}>
            <p>目前沒有即將到來的預約。</p>
            <Link href="/">前往預約</Link>
          </div>
        ) : (
          <div className={styles.bookingList}>
            {upcomingBookings.map(renderBookingCard)}
          </div>
        )}
      </section>

      <section className={styles.bookingSection}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>歷史預約</h2>
          <span className={styles.sectionCount}>{pastBookings.length}</span>
        </div>
        {pastBookings.length === 0 ? (
          <div className={styles.emptyInline}>
            <p>目前沒有歷史預約。</p>
          </div>
        ) : (
          <div className={styles.bookingList}>
            {pastBookings.map(renderBookingCard)}
          </div>
        )}
      </section>

      {confirmCancel && (
        <div
          className={modalStyles.overlay}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget && !cancelPending) {
              setConfirmCancel(null);
            }
          }}
        >
          <div
            className={modalStyles.modalCard}
            role="dialog"
            aria-modal="true"
            aria-labelledby="me-cancel-booking-title"
          >
            <h2 id="me-cancel-booking-title" className={modalStyles.modalTitle}>
              取消預約
            </h2>
            <p className={modalStyles.modalText}>
              確定要取消「{confirmCancel.serviceName}」
              {formatBookingDateTime(
                confirmCancel.startsAt,
                confirmCancel.endsAt,
              )}{" "}
              的預約嗎？取消後時段將立即釋放。
            </p>
            {cancelDepositMode === "refund" && (
              <p className={modalStyles.modalDepositNote}>
                此預約訂金 NT${" "}
                {confirmCancel.depositAmount.toLocaleString("zh-TW")}
                ：距離預約 48 小時以上，取消後全額退還（儲值圈存自動退回，匯款由店家處理退款）。
              </p>
            )}
            {cancelDepositMode === "forfeit" && (
              <p className={modalStyles.modalDepositWarning}>
                距離預約未滿 48 小時，取消後訂金 NT${" "}
                {confirmCancel.depositAmount.toLocaleString("zh-TW")}
                將不退還。
              </p>
            )}
            {cancelError && (
              <p className={modalStyles.modalError} role="alert">
                {cancelError}
              </p>
            )}
            <div className={modalStyles.modalActions}>
              <button
                type="button"
                className={modalStyles.secondaryButton}
                onClick={() => setConfirmCancel(null)}
                disabled={cancelPending}
              >
                再想想
              </button>
              <BusyButton
                type="button"
                className={modalStyles.dangerButton}
                busy={cancelPending}
                onClick={handleConfirmCancel}
              >
                確認取消
              </BusyButton>
            </div>
          </div>
        </div>
      )}

      {rescheduleBooking && (
        <div
          className={modalStyles.overlay}
          role="presentation"
          onClick={(event) => {
            if (
              event.target === event.currentTarget &&
              !reschedulePending
            ) {
              setRescheduleBooking(null);
            }
          }}
        >
          <div
            className={`${modalStyles.modalCard} ${modalStyles.modalCardWide}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="me-reschedule-booking-title"
          >
            <div className={modalStyles.modalHead}>
              <h2
                id="me-reschedule-booking-title"
                className={modalStyles.modalTitle}
              >
                改期預約
              </h2>
              <button
                type="button"
                className={modalStyles.closeButton}
                onClick={() => setRescheduleBooking(null)}
                disabled={reschedulePending}
                aria-label="關閉"
              >
                ×
              </button>
            </div>
            <p className={modalStyles.modalSub}>
              {rescheduleData?.serviceName ?? rescheduleBooking.serviceName}
              {rescheduleData ? `・美容師 ${rescheduleData.staffName}` : ""}
            </p>
            <p className={modalStyles.modalHint}>
              目前時間：
              {formatBookingDateTime(
                rescheduleBooking.startsAt,
                rescheduleBooking.endsAt,
              )}
            </p>

            {rescheduleLoading && (
              <p className={modalStyles.loadingText}>載入可預約時段…</p>
            )}
            {rescheduleError && (
              <p className={modalStyles.modalError} role="alert">
                {rescheduleError}
              </p>
            )}

            {rescheduleData && (
              <>
                <h3 className={modalStyles.groupLabel}>選擇日期</h3>
                <div className={bookingStyles.dateStrip}>
                  {rescheduleDates.map((date) => {
                    const parsed = parseDateString(date);
                    if (!parsed) return null;
                    const closed = isRescheduleDateClosed(date);
                    const selected = date === selectedDate;
                    const classes = [
                      bookingStyles.dateCell,
                      selected ? bookingStyles.dateCellSelected : "",
                      date === rescheduleData.today && !selected
                        ? bookingStyles.dateCellToday
                        : "",
                      closed ? bookingStyles.dateCellClosed : "",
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
                          setRescheduleError(null);
                        }}
                      >
                        <span className={bookingStyles.dateWeek}>
                          {closed
                            ? "休"
                            : WEEKDAY_LABELS[parsed.weekday]}
                        </span>
                        <span className={bookingStyles.dateNum}>
                          {parsed.month}/{parsed.day}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <h3 className={modalStyles.groupLabel}>開始時間</h3>
                <div className={bookingStyles.timeGrid}>
                  {rescheduleSlots.map((minutes) => {
                    const available = isRescheduleSlotAvailable(
                      selectedDate,
                      minutes,
                    );
                    const selected = selectedTime === minutes;
                    const classes = [
                      bookingStyles.timeSlot,
                      selected
                        ? bookingStyles.timeSlotSelected
                        : available
                          ? ""
                          : bookingStyles.timeSlotDisabled,
                    ]
                      .filter(Boolean)
                      .join(" ");
                    return (
                      <button
                        key={minutes}
                        type="button"
                        className={classes}
                        disabled={!available}
                        aria-pressed={selected}
                        onClick={() => {
                          setSelectedTime(minutes);
                          setRescheduleError(null);
                        }}
                      >
                        {formatMinutes(minutes)}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <div className={modalStyles.modalActions}>
              <button
                type="button"
                className={modalStyles.secondaryButton}
                onClick={() => setRescheduleBooking(null)}
                disabled={reschedulePending}
              >
                關閉
              </button>
              <BusyButton
                type="button"
                className={modalStyles.primaryButton}
                busy={reschedulePending}
                disabled={
                  rescheduleLoading ||
                  !rescheduleData ||
                  selectedTime === null
                }
                onClick={handleConfirmReschedule}
              >
                確認改期
              </BusyButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
