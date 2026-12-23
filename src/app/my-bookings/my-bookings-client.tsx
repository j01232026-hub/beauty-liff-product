"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import BusyButton from "@/components/busy-button";
import bookingStyles from "../book/[serviceId]/booking.module.css";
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
  CLIENT_CACHE_KEYS,
  fetchJsonWithCache,
  isCachedDataFresh,
  peekCachedData,
} from "@/lib/client-data-cache";
import {
  cancelMyBookingAction,
  cancelMyWaitlistEntryAction,
  getRescheduleOptionsAction,
  lookupMyBookingsAction,
  rescheduleMyBookingAction,
  type LookupBookingsResult,
  type MyBookingItem,
  type MyWaitlistItem,
  type RescheduleOptions,
} from "./actions";
import styles from "./my-bookings.module.css";

function depositStatusText(booking: MyBookingItem): string | null {
  if (!booking.depositAmount || booking.depositAmount <= 0) return null;
  const status = normalizeDepositStatus(booking.depositStatus);
  if (status === "none") return null;
  if (status === "pending") {
    return booking.depositDueAt
      ? `待匯款（期限 ${formatTaipeiDateTime(booking.depositDueAt)}）`
      : "待匯款";
  }
  if (status === "submitted") return "已送出，店家核對中";
  if (status === "confirmed") return "已確認（到店折抵）";
  if (status === "waived") return "免付訂金";
  if (status === "refunded") return "已退款";
  if (status === "forfeited") return "已沒收";
  if (status === "expired") return "已逾期取消";
  return null;
}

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
  if (status === "confirmed") return styles.statusConfirmed;
  if (status === "cancelled") return styles.statusCancelled;
  if (status === "completed") return styles.statusCompleted;
  return styles.statusNoShow;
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

function currentTimestamp() {
  return Date.now();
}

export type MyBookingsCustomer = {
  name: string;
  phone: string | null;
  avatarUrl: string | null;
};

export default function MyBookingsClient({
  customer = null,
}: {
  customer?: MyBookingsCustomer | null;
}) {
  const cachedSession = customer
    ? peekCachedData<LookupBookingsResult>(CLIENT_CACHE_KEYS.myBookings)
    : null;
  const cachedResult = cachedSession?.ok ? cachedSession : null;
  const [phone, setPhone] = useState(cachedResult?.phone ?? "");
  const [searchedPhone, setSearchedPhone] = useState<string | null>(
    cachedResult?.phone ?? null,
  );
  const [bookings, setBookings] = useState<MyBookingItem[] | null>(
    cachedResult?.bookings ?? null,
  );
  const [waitlist, setWaitlist] = useState<MyWaitlistItem[]>(
    cachedResult?.waitlist ?? [],
  );
  const [lookupPending, setLookupPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => (cachedResult ? Date.now() : 0));
  const hasResultRef = useRef(Boolean(cachedResult));

  const [confirmCancel, setConfirmCancel] = useState<MyBookingItem | null>(
    null,
  );
  const [cancelPending, setCancelPending] = useState(false);
  const [waitlistCancelId, setWaitlistCancelId] = useState<string | null>(null);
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

  const lookup = useCallback(
    async (
      queryPhone: string,
      options?: { force?: boolean; silent?: boolean },
    ): Promise<boolean> => {
      setError(null);
      const silent = Boolean(options?.silent && hasResultRef.current);
      if (!silent) setLookupPending(true);
      let result;
      try {
        result = customer
          ? await fetchJsonWithCache<LookupBookingsResult>(
              CLIENT_CACHE_KEYS.myBookings,
              "/api/my-bookings",
              { maxAgeMs: 15_000, force: options?.force },
            )
          : await lookupMyBookingsAction(queryPhone);
      } catch {
        if (!silent) setError("查詢失敗，請檢查網路後再試。");
        return false;
      } finally {
        if (!silent) setLookupPending(false);
      }
      if (!result.ok) {
        if (!silent) setError(result.error);
        return false;
      }
      hasResultRef.current = true;
      setSearchedPhone(result.phone);
      setPhone(result.phone);
      setBookings(result.bookings);
      setWaitlist(result.waitlist ?? []);
      setNowMs(currentTimestamp());
      return true;
    },
    [customer],
  );

  const autoLoadedRef = useRef(false);
  useEffect(() => {
    if (!customer || autoLoadedRef.current) return;
    autoLoadedRef.current = true;
    if (
      hasResultRef.current &&
      isCachedDataFresh(CLIENT_CACHE_KEYS.myBookings, 15_000)
    ) {
      return;
    }
    void lookup("", { silent: hasResultRef.current });
  }, [customer, lookup]);

  const handleSearch = async (event: FormEvent) => {
    event.preventDefault();
    setNotice(null);
    await lookup(phone);
  };

  const handleConfirmCancel = async () => {
    if (!confirmCancel || cancelPending) return;
    const activePhone = searchedPhone ?? phone;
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
    setNotice("已取消預約。");
    await lookup(activePhone, { force: true });
  };

  const handleCancelWaitlist = async (entryId: string) => {
    if (waitlistCancelId) return;
    const activePhone = searchedPhone ?? phone;
    setWaitlistCancelId(entryId);
    setError(null);
    let result;
    try {
      result = await cancelMyWaitlistEntryAction({
        phone: activePhone,
        entryId,
      });
    } catch {
      setError("取消失敗，請檢查網路後再試。");
      return;
    } finally {
      setWaitlistCancelId(null);
    }
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("已取消候補。");
    await lookup(activePhone, { force: true });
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
    const activePhone = searchedPhone ?? phone;
    setRescheduleBooking(booking);
    setRescheduleData(null);
    setRescheduleError(null);
    setSelectedDate("");
    setSelectedTime(null);
    setRescheduleLoading(true);
    const result = await getRescheduleOptionsAction({
      phone: activePhone,
      appointmentId: booking.id,
    });
    setRescheduleLoading(false);
    if (!result.ok) {
      setRescheduleError(result.error);
      return;
    }
    setRescheduleData(result.data);
    setSelectedDate(findInitialDate(result.data));
  };

  const handleConfirmReschedule = async () => {
    if (!rescheduleBooking || reschedulePending) return;
    if (!selectedDate || selectedTime === null) {
      setRescheduleError("請選擇新的日期與時間。");
      return;
    }
    const activePhone = searchedPhone ?? phone;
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
    setNotice("已改期，新的預約時間已更新。");
    await lookup(activePhone, { force: true });
  };

  const sortedBookings = [...(bookings ?? [])].sort(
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

  const renderBookingCard = (booking: MyBookingItem) => (
    <article key={booking.id} className={styles.bookingCard}>
      <div className={styles.cardHead}>
        <h3 className={styles.serviceName}>{booking.serviceName}</h3>
        <span
          className={`${styles.statusBadge} ${statusClass(booking.status)}`}
        >
          {statusLabel(booking.status)}
        </span>
      </div>
      <dl className={styles.metaList}>
        <div className={styles.metaRow}>
          <dt>美容師</dt>
          <dd>{booking.staffName}</dd>
        </div>
        <div className={styles.metaRow}>
          <dt>日期時間</dt>
          <dd>{formatBookingDateTime(booking.startsAt, booking.endsAt)}</dd>
        </div>
        <div className={styles.metaRow}>
          <dt>金額</dt>
          <dd>{formatPrice(booking.priceSnapshot)}</dd>
        </div>
        {depositStatusText(booking) && (
          <div className={styles.metaRow}>
            <dt>訂金</dt>
            <dd>
              NT$ {booking.depositAmount.toLocaleString("zh-TW")}・
              {depositStatusText(booking)}
            </dd>
          </div>
        )}
      </dl>
      {normalizeDepositStatus(booking.depositStatus) === "pending" &&
        booking.canModify && (
          <a
            href={`/book/success/${booking.id}`}
            className={styles.depositLink}
          >
            前往填寫匯款末五碼
          </a>
        )}
      {normalizeDepositStatus(booking.depositStatus) === "pending" && (
        <a href={`/pay/${booking.id}`} className={styles.depositLink}>
          前往線上付款（信用卡）
        </a>
      )}
      {booking.canModify && (
        <div className={styles.cardActions}>
          <button
            type="button"
            className={styles.rescheduleButton}
            onClick={() => openReschedule(booking)}
          >
            改期
          </button>
          <button
            type="button"
            className={styles.cancelButton}
            onClick={() => {
              setConfirmCancel(booking);
              setCancelError(null);
              const status = normalizeDepositStatus(booking.depositStatus);
              const activeDeposit =
                booking.depositAmount > 0 &&
                ["pending", "submitted", "confirmed"].includes(status);
              if (!activeDeposit) {
                setCancelDepositMode(null);
              } else {
                const hoursBefore =
                  (new Date(booking.startsAt).getTime() - Date.now()) /
                  3_600_000;
                setCancelDepositMode(hoursBefore >= 48 ? "refund" : "forfeit");
              }
            }}
          >
            取消預約
          </button>
        </div>
      )}
    </article>
  );

  return (
    <div className={styles.content}>
      {notice && (
        <p className={styles.noticeSuccess} role="status">
          {notice}
        </p>
      )}

      {!customer && (
        <>
          <form className={styles.searchForm} onSubmit={handleSearch}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>手機號碼</span>
              <input
                className={styles.searchInput}
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="0912345678"
                maxLength={20}
                autoComplete="tel"
              />
            </label>
            <BusyButton
              type="submit"
              className={styles.searchButton}
              busy={lookupPending}
            >
              查詢預約
            </BusyButton>
          </form>
          <p className={styles.searchHint}>
            請輸入預約時填寫的手機號碼；也可使用 LINE 登入自動帶出本人資料。
          </p>
        </>
      )}

      {customer && !customer.phone && (
        <p className={styles.phoneNotice}>
          尚未補填手機號碼，預約時仍需要手機。請至
          <a href="/me?tab=settings" className={styles.phoneNoticeLink}>
            會員中心設定
          </a>
          補填。
        </p>
      )}

      {customer && bookings === null && lookupPending && (
        <p className={styles.loadingText}>載入本人預約與候補資料…</p>
      )}

      {error && (
        <p className={styles.errorBox} role="alert">
          {error}
        </p>
      )}

      {bookings !== null && (
        <>
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>我的候補</h2>
            {waitlist.length === 0 ? (
              <p className={styles.emptySmall}>
                目前沒有候補紀錄。額滿時段可在預約頁點「候補」登記。
              </p>
            ) : (
              <div className={styles.bookingList}>
                {waitlist.map((item) => (
                  <article key={item.id} className={styles.waitlistCard}>
                    <div className={styles.waitlistHead}>
                      <h3 className={styles.waitlistService}>
                        {item.serviceName}
                      </h3>
                      <span
                        className={
                          item.status === "offered"
                            ? styles.waitlistOfferedTag
                            : styles.waitlistWaitingTag
                        }
                      >
                        {item.status === "offered" ? "可認領" : "候補中"}
                      </span>
                    </div>
                    <p className={styles.waitlistLine}>
                      固定時段 {item.date} {item.desiredStart}–{item.desiredEnd}
                      （{item.durationMinutes}分鐘）
                    </p>
                    <p className={styles.waitlistLine}>
                      美容師：{item.staffName}
                    </p>
                    {item.status === "offered" ? (
                      <p className={styles.waitlistHighlight}>
                        認領期限：
                        {item.claimDeadline
                          ? formatTaipeiDateTime(item.claimDeadline)
                          : "—"}
                      </p>
                    ) : (
                      <p className={styles.waitlistRank}>
                        目前順位：第 {item.rank ?? 1} 位
                      </p>
                    )}
                    <div className={styles.waitlistActions}>
                      {item.status === "offered" && item.claimToken && (
                        <a
                          href={`/waitlist/claim/${item.claimToken}`}
                          className={styles.waitlistPrimary}
                        >
                          前往認領
                        </a>
                      )}
                      <BusyButton
                        type="button"
                        className={styles.waitlistSecondary}
                        busy={waitlistCancelId === item.id}
                        disabled={waitlistCancelId !== null}
                        onClick={() => handleCancelWaitlist(item.id)}
                      >
                        取消候補
                      </BusyButton>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {bookings.length === 0 ? (
            <section className={styles.emptyCard}>
              <p className={styles.emptyTitle}>查無預約紀錄</p>
              <p className={styles.emptyText}>
                {customer
                  ? "目前沒有預約紀錄，歡迎直接線上預約。"
                  : "請確認手機號碼是否與預約時填寫的一致，或直接重新預約。"}
              </p>
            </section>
          ) : (
            <>
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}>未來預約</h2>
                {upcomingBookings.length === 0 ? (
                  <p className={styles.emptySmall}>目前沒有未來預約。</p>
                ) : (
                  <div className={styles.bookingList}>
                    {upcomingBookings.map(renderBookingCard)}
                  </div>
                )}
              </section>

              <section className={styles.section}>
                <h2 className={styles.sectionTitle}>過去紀錄</h2>
                {pastBookings.length === 0 ? (
                  <p className={styles.emptySmall}>目前沒有過去紀錄。</p>
                ) : (
                  <div className={styles.bookingList}>
                    {pastBookings.map(renderBookingCard)}
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}

      {confirmCancel && (
        <div
          className={styles.overlay}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget && !cancelPending) {
              setConfirmCancel(null);
            }
          }}
        >
          <div
            className={styles.modalCard}
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-booking-title"
          >
            <h2 id="cancel-booking-title" className={styles.modalTitle}>
              取消預約
            </h2>
            <p className={styles.modalText}>
              確定要取消「{confirmCancel.serviceName}」
              {formatBookingDateTime(
                confirmCancel.startsAt,
                confirmCancel.endsAt,
              )}{" "}
              的預約嗎？取消後時段將立即釋放。
            </p>
            {cancelDepositMode === "refund" && (
              <p className={styles.modalDepositNote}>
                此預約訂金 NT${" "}
                {confirmCancel.depositAmount.toLocaleString("zh-TW")}
                ：距離預約 48 小時以上，取消後全額退還（儲值圈存自動退回，匯款由店家處理退款）。
              </p>
            )}
            {cancelDepositMode === "forfeit" && (
              <p className={styles.modalDepositWarning}>
                距離預約未滿 48 小時，取消後訂金 NT${" "}
                {confirmCancel.depositAmount.toLocaleString("zh-TW")}
                將不退還。
              </p>
            )}
            {cancelError && (
              <p className={styles.modalError} role="alert">
                {cancelError}
              </p>
            )}
            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setConfirmCancel(null)}
                disabled={cancelPending}
              >
                再想想
              </button>
              <BusyButton
                type="button"
                className={styles.dangerButton}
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
          className={styles.overlay}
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
            className={`${styles.modalCard} ${styles.modalCardWide}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="reschedule-booking-title"
          >
            <div className={styles.modalHead}>
              <h2 id="reschedule-booking-title" className={styles.modalTitle}>
                改期預約
              </h2>
              <button
                type="button"
                className={styles.closeButton}
                onClick={() => setRescheduleBooking(null)}
                disabled={reschedulePending}
                aria-label="關閉"
              >
                ×
              </button>
            </div>
            <p className={styles.modalSub}>
              {rescheduleData?.serviceName ?? rescheduleBooking.serviceName}
              {rescheduleData ? `・美容師 ${rescheduleData.staffName}` : ""}
            </p>
            <p className={styles.modalHint}>
              目前時間：
              {formatBookingDateTime(
                rescheduleBooking.startsAt,
                rescheduleBooking.endsAt,
              )}
            </p>

            {rescheduleLoading && (
              <p className={styles.loadingText}>載入可預約時段…</p>
            )}
            {rescheduleError && (
              <p className={styles.modalError} role="alert">
                {rescheduleError}
              </p>
            )}

            {rescheduleData && (
              <>
                <h3 className={styles.groupLabel}>選擇日期</h3>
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

                <h3 className={styles.groupLabel}>開始時間</h3>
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

            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setRescheduleBooking(null)}
                disabled={reschedulePending}
              >
                關閉
              </button>
              <BusyButton
                type="button"
                className={styles.primaryButton}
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
