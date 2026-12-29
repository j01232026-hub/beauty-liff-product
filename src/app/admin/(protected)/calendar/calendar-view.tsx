"use client";

import { useEffect, useState, type FormEvent } from "react";
import BusyButton from "@/components/busy-button";
import {
  DAY_END_MINUTES,
  DAY_START_MINUTES,
  SLOT_COUNT,
  SLOT_HEIGHT,
  SLOT_MINUTES,
  WEEKDAY_LABELS,
  addDays,
  addMonths,
  findWorkingHour,
  formatMinutes,
  formatMonthLabel,
  getDayStatus,
  getMonthGrid,
  isPastSlot,
  isWithinShift,
  isoToTaipeiParts,
  nextSlotBoundary,
  parseDateString,
  shiftLabel,
  shiftSlotIsWorking,
  taipeiDayRange,
  taipeiNowParts,
  timeToMinutes,
  type AppointmentItem,
  type AssignedServicesMap,
  type BlockItem,
  type ServiceOption,
  type StaffOption,
  type WorkingHourRow,
} from "@/lib/calendar";
import {
  cancelAppointmentAction,
  createAppointmentAction,
  createBlockAction,
  deleteBlockAction,
  rescheduleAppointmentAction,
  waiveAppointmentDepositAction,
} from "./actions";
import styles from "./calendar.module.css";

type CalendarViewProps = {
  view: "day" | "month";
  today: string;
  selectedDate: string;
  weekDays: string[];
  monthDate: string;
  closedWeekdays: number[];
  staff: StaffOption[];
  hours: WorkingHourRow[];
  assignedServices: AssignedServicesMap;
  appointments: AppointmentItem[];
  blocks: BlockItem[];
  nowMs: number;
};

type ModalState =
  | {
      type: "menu";
      staffId: string;
      date: string;
      startMinutes: number;
    }
  | {
      type: "appointment";
      staffId: string;
      date: string;
      startMinutes: number;
    }
  | {
      type: "block";
      staffId: string;
      date: string;
      startMinutes: number;
    }
  | { type: "appointmentDetail"; appointment: AppointmentItem }
  | { type: "blockDetail"; block: BlockItem }
  | null;

const START_SLOTS = Array.from(
  { length: SLOT_COUNT },
  (_, index) => DAY_START_MINUTES + index * SLOT_MINUTES,
);
const BLOCK_END_SLOTS = Array.from(
  { length: SLOT_COUNT },
  (_, index) => DAY_START_MINUTES + (index + 1) * SLOT_MINUTES,
);

const STATUS_LABELS: Record<AppointmentItem["status"], string> = {
  confirmed: "已確認",
  cancelled: "已取消",
  completed: "已完成",
  no_show: "未到",
};

function staffNameOf(staff: StaffOption[], staffId: string | null): string {
  if (!staffId) return "全店";
  return staff.find((member) => member.id === staffId)?.name ?? "未知人員";
}

export default function CalendarView(props: CalendarViewProps) {
  const [selectedDate, setSelectedDate] = useState(props.selectedDate);
  const [modal, setModal] = useState<ModalState>(null);
  const [selectedStaffId, setSelectedStaffId] = useState<string>("all");
  const [nowMs, setNowMs] = useState(props.nowMs);

  useEffect(() => {
    const syncNow = () => setNowMs(Date.now());
    syncNow();
    const timer = window.setInterval(syncNow, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const weekStart = props.weekDays[0] ?? props.selectedDate;

  const closeAndRefresh = () => {
    setModal(null);
    // 重新向伺服器取得最新占用，避免用戶端路由快取顯示舊資料
    window.location.reload();
  };

  const selectDay = (date: string) => {
    setSelectedDate(date);
    window.history.replaceState(null, "", `/admin/calendar?date=${date}`);
  };

  if (props.view === "month") {
    return <MonthView {...props} />;
  }

  const selectedParsed = parseDateString(selectedDate);
  const selectedWeekday = selectedParsed?.weekday ?? 0;
  const selectedLabel = selectedParsed
    ? `${selectedParsed.month}月${selectedParsed.day}日 星期${WEEKDAY_LABELS[selectedParsed.weekday]}`
    : selectedDate;

  const appointmentsByDate = new Map<string, number>();
  for (const item of props.appointments) {
    if (item.status === "cancelled") continue;
    const date = isoToTaipeiParts(item.startsAt).date;
    appointmentsByDate.set(date, (appointmentsByDate.get(date) ?? 0) + 1);
  }

  const dayRange = taipeiDayRange(selectedDate);
  const dayAppointments = props.appointments.filter(
    (item) =>
      item.status !== "cancelled" &&
      item.startsAt < dayRange.endIso &&
      item.endsAt > dayRange.startIso,
  );
  const dayBlocks = props.blocks.filter(
    (item) =>
      item.startsAt < dayRange.endIso && item.endsAt > dayRange.startIso,
  );
  const filteredStaff =
    selectedStaffId === "all"
      ? props.staff
      : props.staff.filter((member) => member.id === selectedStaffId);
  const isClosedDay =
    props.closedWeekdays.includes(selectedWeekday) ||
    (props.staff.length > 0 &&
      props.staff.every(
        (member) =>
          !findWorkingHour(props.hours, member.id, selectedWeekday)?.isWorking,
      ));
  const nowParts = taipeiNowParts(new Date(nowMs));
  const selectedDateIsPast = selectedDate < nowParts.date;
  const selectedDateIsToday = selectedDate === nowParts.date;
  const addableFromMinutes = selectedDateIsPast
    ? Number.POSITIVE_INFINITY
    : selectedDateIsToday
      ? nextSlotBoundary(nowParts.minutes)
      : Number.NEGATIVE_INFINITY;
  const staffHasAddableTime = (member: StaffOption): boolean => {
    const row = findWorkingHour(props.hours, member.id, selectedWeekday);
    if (!row?.isWorking) return false;
    const start = timeToMinutes(row.start);
    const end = timeToMinutes(row.end);
    if (start === null || end === null || end <= start) return false;
    if (addableFromMinutes === Number.NEGATIVE_INFINITY) return true;
    return addableFromMinutes < end;
  };
  const addableStaff = filteredStaff.filter(staffHasAddableTime);
  const hasAddableTime = addableStaff.length > 0;
  const defaultStaff = addableStaff[0] ?? filteredStaff[0] ?? props.staff[0] ?? null;
  const defaultHourRow = defaultStaff
    ? findWorkingHour(props.hours, defaultStaff.id, selectedWeekday)
    : null;
  const defaultBaseStart =
    defaultHourRow && defaultHourRow.isWorking
      ? (timeToMinutes(defaultHourRow.start) ?? 600)
      : 600;
  const defaultStartMinutes = selectedDateIsPast
    ? DAY_END_MINUTES
    : selectedDateIsToday
      ? Math.max(
          defaultBaseStart,
          Math.min(addableFromMinutes, DAY_END_MINUTES),
        )
      : defaultBaseStart;

  const timelineHeight = SLOT_COUNT * SLOT_HEIGHT;

  return (
    <div className={`${styles.page} ${styles.dayPage}`}>
      <div className={styles.titleRow}>
        <h1 className={`${styles.pageTitle} ${styles.serif}`}>行事曆</h1>
        <div className={styles.titleActions}>
          {/* 原生連結 */}
          <a
            href={`/admin/calendar?date=${props.today}`}
            className={styles.todayPill}
          >
            今天
          </a>
          <div
            className={styles.viewSegment}
            role="group"
            aria-label="行事曆檢視切換"
          >
            {/* 原生連結 */}
            <a
              href={`/admin/calendar?date=${selectedDate}`}
              className={`${styles.viewSegmentOption} ${styles.viewSegmentOptionActive}`}
              aria-current="page"
            >
              日檢視
            </a>
            {/* 原生連結 */}
            <a
              href={`/admin/calendar?view=month&date=${selectedDate}`}
              className={styles.viewSegmentOption}
            >
              月檢視
            </a>
          </div>
        </div>
      </div>

      <section className={styles.dateCard}>
        <div className={styles.dateCardHead}>
          <h2 className={styles.dateLabel}>{selectedLabel}</h2>
          <div className={styles.weekNav}>
            {/* 原生連結 */}
            <a
              href={`/admin/calendar?date=${addDays(weekStart, -7)}`}
              className={styles.weekArrow}
              aria-label="上一週"
            >
              ‹
            </a>
            {/* 原生連結 */}
            <a
              href={`/admin/calendar?date=${addDays(weekStart, 7)}`}
              className={styles.weekArrow}
              aria-label="下一週"
            >
              ›
            </a>
          </div>
        </div>
        <div className={styles.weekStrip}>
          {props.weekDays.map((date) => {
            const parsed = parseDateString(date);
            if (!parsed) return null;
            const selected = date === selectedDate;
            const isToday = date === props.today;
            const count = appointmentsByDate.get(date) ?? 0;
            return (
              <button
                key={date}
                type="button"
                aria-pressed={selected}
                className={[
                  styles.dayButton,
                  selected ? styles.dayButtonSelected : "",
                  isToday && !selected ? styles.dayButtonToday : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => selectDay(date)}
              >
                <span className={styles.dayWeek}>
                  {WEEKDAY_LABELS[parsed.weekday]}
                </span>
                <span className={styles.dayNum}>{parsed.day}</span>
                <span className={styles.dayDots} aria-hidden="true">
                  {count > 0 &&
                    [0, 1, 2].map((index) =>
                      index < Math.min(count, 3) ? (
                        <span key={index} className={styles.dayDot} />
                      ) : null,
                    )}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {props.staff.length > 1 && (
        <div
          className={styles.staffSwitch}
          role="group"
          aria-label="人員切換"
        >
          <button
            type="button"
            aria-pressed={selectedStaffId === "all"}
            className={
              selectedStaffId === "all"
                ? styles.staffPillActive
                : styles.staffPill
            }
            onClick={() => setSelectedStaffId("all")}
          >
            全部
          </button>
          {props.staff.map((member) => (
            <button
              key={member.id}
              type="button"
              aria-pressed={selectedStaffId === member.id}
              className={
                selectedStaffId === member.id
                  ? styles.staffPillActive
                  : styles.staffPill
              }
              onClick={() => setSelectedStaffId(member.id)}
            >
              {member.name}
            </button>
          ))}
        </div>
      )}

      {props.staff.length === 0 ? (
        <p className={styles.empty}>
          目前沒有接客中的美容師，請先確認人員資料。
        </p>
      ) : isClosedDay && dayAppointments.length === 0 ? (
        <div className={styles.closedState}>
          <p className={styles.closedStateTitle}>今日公休</p>
          <p className={styles.closedStateText}>
            今天為店家公休日，不提供預約時段。
          </p>
        </div>
      ) : (
        <>
          {dayAppointments.length === 0 && !isClosedDay && (
            <div className={styles.emptyState}>
              <p className={styles.emptyStateTitle}>
                {selectedDateIsPast
                  ? "已過日期"
                  : !hasAddableTime
                    ? "今日已結束"
                    : "今天還沒有預約"}
              </p>
              <p className={styles.emptyStateText}>
                {selectedDateIsPast
                  ? "此日期已過，無法新增時段。"
                  : !hasAddableTime
                    ? "今日營業時間已結束，無法新增預約或卡時段。"
                    : "點下方「新增預約或卡時段」即可開始安排。"}
              </p>
            </div>
          )}
          <div className={styles.mobileAgenda}>
            {filteredStaff.map((member) => (
              <AgendaSection
                key={member.id}
                member={member}
                date={selectedDate}
                todayDate={nowParts.date}
                nowMinutes={nowParts.minutes}
                weekday={selectedWeekday}
                hours={props.hours}
                appointments={dayAppointments}
                blocks={dayBlocks}
                closed={isClosedDay}
                onOpenFree={(staffId, startMinutes) =>
                  setModal({
                    type: "menu",
                    staffId,
                    date: selectedDate,
                    startMinutes,
                  })
                }
                onOpenAppointment={(appointment) =>
                  setModal({ type: "appointmentDetail", appointment })
                }
                onOpenBlock={(block) =>
                  setModal({ type: "blockDetail", block })
                }
              />
            ))}
          </div>

          <div className={styles.desktopTimeline}>
        <div className={styles.timelineCard}>
          <div className={styles.dayScroll}>
            <div
              className={styles.dayInner}
              style={{
                minWidth: 68 + filteredStaff.length * 168,
              }}
            >
              <div
                className={styles.dayHeader}
                style={{
                  gridTemplateColumns: `68px repeat(${filteredStaff.length}, minmax(168px, 1fr))`,
                }}
              >
                <div className={styles.timeHead}>時間</div>
                {filteredStaff.map((member) => (
                  <div key={member.id} className={styles.staffHead}>
                    <span className={styles.staffHeadAvatar} aria-hidden="true">
                      {Array.from(member.name)[0] ?? "美"}
                    </span>
                    <div className={styles.staffHeadInfo}>
                      <p className={styles.staffHeadName}>{member.name}</p>
                      <p className={styles.staffHeadShift}>
                        {shiftLabel(props.hours, member.id, selectedWeekday)}・今天{" "}
                        {
                          dayAppointments.filter(
                            (item) => item.staffId === member.id,
                          ).length
                        }{" "}
                        筆
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              <div
                className={styles.dayBody}
                style={{
                  gridTemplateColumns: `68px repeat(${filteredStaff.length}, minmax(168px, 1fr))`,
                }}
              >
                <div className={styles.timeCol}>
                  {START_SLOTS.map((minutes) => (
                    <div
                      key={minutes}
                      className={styles.timeSlot}
                      style={{ height: SLOT_HEIGHT }}
                    >
                      {formatMinutes(minutes)}
                    </div>
                  ))}
                </div>

                {filteredStaff.map((member) => (
                  <div
                    key={member.id}
                    className={styles.staffCol}
                    style={{ height: timelineHeight }}
                  >
                    {START_SLOTS.map((minutes) => {
                      const slotPast = isPastSlot(
                        selectedDate,
                        minutes,
                        nowParts,
                      );
                      const working =
                        !isClosedDay &&
                        !slotPast &&
                        shiftSlotIsWorking(
                          props.hours,
                          member.id,
                          selectedWeekday,
                          minutes,
                        );
                      return (
                        <button
                          key={minutes}
                          type="button"
                          className={
                            slotPast
                              ? styles.slotPast
                              : working
                                ? styles.slot
                                : styles.slotOff
                          }
                          style={{ height: SLOT_HEIGHT }}
                          disabled={slotPast}
                          aria-label={`${member.name} ${formatMinutes(minutes)} ${slotPast ? "已過" : "新增"}`}
                          onClick={() => {
                            if (slotPast) return;
                            setModal({
                              type: "menu",
                              staffId: member.id,
                              date: selectedDate,
                              startMinutes: minutes,
                            });
                          }}
                        >
                          {slotPast ? (
                            <span className={styles.slotPastLabel}>已過</span>
                          ) : (
                            working && (
                              <span className={styles.slotHint} aria-hidden="true">
                                ＋
                              </span>
                            )
                          )}
                        </button>
                      );
                    })}

                    {dayAppointments
                      .filter((item) => item.staffId === member.id)
                      .map((item) => {
                        const start = isoToTaipeiParts(item.startsAt);
                        const end = isoToTaipeiParts(item.endsAt);
                        const startMinutes = start.date === selectedDate ? start.minutes : DAY_START_MINUTES;
                        const endMinutes = end.date === selectedDate ? end.minutes : DAY_END_MINUTES;
                        const top =
                          ((Math.max(startMinutes, DAY_START_MINUTES) -
                            DAY_START_MINUTES) /
                            SLOT_MINUTES) *
                          SLOT_HEIGHT;
                        const height = Math.max(
                          SLOT_HEIGHT,
                          ((Math.min(endMinutes, DAY_END_MINUTES) -
                            Math.max(startMinutes, DAY_START_MINUTES)) /
                            SLOT_MINUTES) *
                            SLOT_HEIGHT,
                        );
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={
                              item.source === "customer"
                                ? styles.apptCustomer
                                : styles.apptManual
                            }
                            style={{ top, height }}
                            onClick={() =>
                              setModal({
                                type: "appointmentDetail",
                                appointment: item,
                              })
                            }
                          >
                            <span className={styles.occTime}>
                              {start.time}–{end.time}
                            </span>
                            <span className={styles.occTitle}>
                              {item.customerName}
                            </span>
                            <span className={styles.occSub}>
                              {item.serviceName}
                            </span>
                          </button>
                        );
                      })}

                    {dayBlocks
                      .filter(
                        (block) =>
                          block.staffId === null ||
                          block.staffId === member.id,
                      )
                      .map((block) => {
                        const start = isoToTaipeiParts(block.startsAt);
                        const end = isoToTaipeiParts(block.endsAt);
                        const startMinutes = start.date === selectedDate ? start.minutes : DAY_START_MINUTES;
                        const endMinutes = end.date === selectedDate ? end.minutes : DAY_END_MINUTES;
                        const top =
                          ((Math.max(startMinutes, DAY_START_MINUTES) -
                            DAY_START_MINUTES) /
                            SLOT_MINUTES) *
                          SLOT_HEIGHT;
                        const height = Math.max(
                          SLOT_HEIGHT,
                          ((Math.min(endMinutes, DAY_END_MINUTES) -
                            Math.max(startMinutes, DAY_START_MINUTES)) /
                            SLOT_MINUTES) *
                            SLOT_HEIGHT,
                        );
                        return (
                          <button
                            key={`${block.id}-${member.id}`}
                            type="button"
                            className={styles.blockCard}
                            style={{ top, height }}
                            onClick={() =>
                              setModal({ type: "blockDetail", block })
                            }
                          >
                            <span className={styles.occTime}>
                              {block.allDay ? "全天" : `${start.time}–${end.time}`}
                            </span>
                            <span className={styles.occTitle}>
                              {block.title}
                            </span>
                            {block.staffId === null && (
                              <span className={styles.occSub}>全店</span>
                            )}
                          </button>
                        );
                      })}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
          </div>
        </>
      )}

      {defaultStaff && (
        <button
          type="button"
          className={styles.fabButton}
          disabled={!hasAddableTime}
          onClick={() => {
            if (!hasAddableTime) return;
            setModal({
              type: "menu",
              staffId: defaultStaff.id,
              date: selectedDate,
              startMinutes: defaultStartMinutes,
            });
          }}
        >
          {hasAddableTime
            ? "＋ 新增預約或卡時段"
            : selectedDateIsPast
              ? "已過日期，無法新增"
              : "今日已結束"}
        </button>
      )}

      {modal?.type === "menu" && (
        <ModalShell
          title="新增占用"
          subtitle={`${modal.date} ${formatMinutes(modal.startMinutes)}・${staffNameOf(props.staff, modal.staffId)}`}
          onClose={() => setModal(null)}
        >
          <div className={styles.menuButtons}>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() =>
                setModal({
                  type: "appointment",
                  staffId: modal.staffId,
                  date: modal.date,
                  startMinutes: modal.startMinutes,
                })
              }
            >
              新增預約
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() =>
                setModal({
                  type: "block",
                  staffId: modal.staffId,
                  date: modal.date,
                  startMinutes: modal.startMinutes,
                })
              }
            >
              卡住時段
            </button>
          </div>
        </ModalShell>
      )}

      {modal?.type === "appointment" && (
        <AppointmentModal
          staffId={modal.staffId}
          staffName={staffNameOf(props.staff, modal.staffId)}
          date={modal.date}
          initialStartMinutes={modal.startMinutes}
          hours={props.hours}
          services={props.assignedServices[modal.staffId] ?? []}
          onClose={() => setModal(null)}
          onDone={closeAndRefresh}
        />
      )}

      {modal?.type === "block" && (
        <BlockModal
          staffId={modal.staffId}
          staffName={staffNameOf(props.staff, modal.staffId)}
          date={modal.date}
          initialStartMinutes={modal.startMinutes}
          onClose={() => setModal(null)}
          onDone={closeAndRefresh}
        />
      )}

      {modal?.type === "appointmentDetail" && (
        <AppointmentDetailModal
          appointment={modal.appointment}
          staffName={staffNameOf(props.staff, modal.appointment.staffId)}
          onClose={() => setModal(null)}
          onDone={closeAndRefresh}
        />
      )}

      {modal?.type === "blockDetail" && (
        <BlockDetailModal
          block={modal.block}
          staffName={staffNameOf(props.staff, modal.block.staffId)}
          onClose={() => setModal(null)}
          onDone={closeAndRefresh}
        />
      )}
    </div>
  );
}

type AgendaEntry =
  | { kind: "free"; start: number; end: number }
  | { kind: "past"; start: number; end: number }
  | { kind: "appointment"; start: number; end: number; item: AppointmentItem }
  | { kind: "block"; start: number; end: number; block: BlockItem };

function AgendaSection({
  member,
  date,
  todayDate,
  nowMinutes,
  weekday,
  hours,
  appointments,
  blocks,
  closed,
  onOpenFree,
  onOpenAppointment,
  onOpenBlock,
}: {
  member: StaffOption;
  date: string;
  todayDate: string;
  nowMinutes: number;
  weekday: number;
  hours: WorkingHourRow[];
  appointments: AppointmentItem[];
  blocks: BlockItem[];
  closed: boolean;
  onOpenFree: (staffId: string, startMinutes: number) => void;
  onOpenAppointment: (appointment: AppointmentItem) => void;
  onOpenBlock: (block: BlockItem) => void;
}) {
  const hourRow = findWorkingHour(hours, member.id, weekday);
  const shiftStart =
    hourRow && hourRow.isWorking ? timeToMinutes(hourRow.start) : null;
  const shiftEnd =
    hourRow && hourRow.isWorking ? timeToMinutes(hourRow.end) : null;
  const shift =
    shiftStart !== null && shiftEnd !== null && shiftEnd > shiftStart
      ? { start: shiftStart, end: shiftEnd }
      : null;

  const isPastDate = date < todayDate;
  const isToday = date === todayDate;
  const availableFrom = isPastDate
    ? Number.POSITIVE_INFINITY
    : isToday
      ? nextSlotBoundary(nowMinutes)
      : Number.NEGATIVE_INFINITY;
  const entries: AgendaEntry[] = [];
  const pushFree = (start: number, end: number) => {
    if (end <= start) return;
    if (availableFrom <= start) {
      entries.push({ kind: "free", start, end });
      return;
    }
    if (availableFrom >= end) {
      entries.push({ kind: "past", start, end });
      return;
    }
    entries.push({ kind: "past", start, end: availableFrom });
    entries.push({ kind: "free", start: availableFrom, end });
  };
  if (shift) {
    type Occupancy =
      | { type: "appointment"; start: number; end: number; item: AppointmentItem }
      | { type: "block"; start: number; end: number; block: BlockItem };

    const toMinutes = (startsAt: string, endsAt: string) => {
      const startParts = isoToTaipeiParts(startsAt);
      const endParts = isoToTaipeiParts(endsAt);
      const startMin =
        startParts.date === date ? startParts.minutes : DAY_START_MINUTES;
      const endMin =
        endParts.date === date ? endParts.minutes : DAY_END_MINUTES;
      return { startMin, endMin };
    };

    const occupancy: Occupancy[] = [
      ...appointments
        .filter((item) => item.staffId === member.id)
        .map((item) => {
          const { startMin, endMin } = toMinutes(item.startsAt, item.endsAt);
          return {
            type: "appointment" as const,
            start: startMin,
            end: endMin,
            item,
          };
        }),
      ...blocks
        .filter(
          (block) => block.staffId === null || block.staffId === member.id,
        )
        .map((block) => {
          const { startMin, endMin } = toMinutes(block.startsAt, block.endsAt);
          return {
            type: "block" as const,
            start: startMin,
            end: endMin,
            block,
          };
        }),
    ]
      .map((entry) => ({
        ...entry,
        start: Math.max(entry.start, shift.start),
        end: Math.min(entry.end, shift.end),
      }))
      .filter((entry) => entry.end > entry.start)
      .sort((a, b) => a.start - b.start || a.end - b.end);

    let cursor = shift.start;
    for (const entry of occupancy) {
      if (entry.end <= cursor) continue;
      const start = Math.max(entry.start, cursor);
      if (start > cursor && !closed) {
        pushFree(cursor, start);
      }
      entries.push(
        entry.type === "appointment"
          ? {
              kind: "appointment",
              start,
              end: entry.end,
              item: entry.item,
            }
          : { kind: "block", start, end: entry.end, block: entry.block },
      );
      cursor = entry.end;
    }
    if (cursor < shift.end && !closed) {
      pushFree(cursor, shift.end);
    }
  }

  const memberCount = appointments.filter(
    (item) => item.staffId === member.id,
  ).length;
  const hasFutureShift = Boolean(shift) && shift!.end > availableFrom;
  const isWorking = !closed && hasFutureShift;
  const isEnded = !closed && Boolean(shift) && !hasFutureShift;

  return (
    <section className={styles.agendaSection}>
      <div className={styles.agendaStaffHeader}>
        <span className={styles.agendaBadge} aria-hidden="true">
          {Array.from(member.name)[0] ?? "美"}
        </span>
        <div className={styles.agendaStaffInfo}>
          <span className={styles.agendaStaffName}>{member.name}</span>
          <span className={styles.agendaShift}>
            {closed ? "今日公休" : shiftLabel(hours, member.id, weekday)}・今天{" "}
            {memberCount} 筆
          </span>
        </div>
        <span className={isWorking ? styles.statusOn : styles.statusOff}>
          {isWorking ? "接客中" : isEnded ? "已結束" : "休假"}
        </span>
      </div>

      {shift && !closed && shift.start > DAY_START_MINUTES && (
        <p className={styles.outsideHours}>
          營業時間外（{formatMinutes(DAY_START_MINUTES)}–
          {formatMinutes(shift.start)}）
        </p>
      )}

      {shift && entries.length > 0 ? (
        <div className={styles.agendaList}>
          {entries.map((entry) => {
            if (entry.kind === "past") {
              return (
                <div
                  key={`past-${entry.start}`}
                  className={`${styles.agendaRow} ${styles.agendaRowPast}`}
                >
                  <span
                    className={`${styles.agendaTime} ${styles.agendaTimePast}`}
                  >
                    {formatMinutes(entry.start)}
                  </span>
                  <div
                    className={styles.pastCard}
                    aria-disabled="true"
                    aria-label={`${formatMinutes(entry.start)}–${formatMinutes(entry.end)} 已過，不可新增`}
                  >
                    <span className={styles.pastTitle}>已過</span>
                    <span className={styles.pastMeta}>
                      {formatMinutes(entry.start)}–{formatMinutes(entry.end)}
                    </span>
                  </div>
                </div>
              );
            }

            if (entry.kind === "free") {
              return (
                <div
                  key={`free-${entry.start}`}
                  className={`${styles.agendaRow} ${styles.agendaRowFree}`}
                >
                  <span className={styles.agendaTime}>
                    {formatMinutes(entry.start)}
                  </span>
                  <button
                    type="button"
                    className={styles.freeCard}
                    onClick={() => onOpenFree(member.id, entry.start)}
                  >
                    <span className={styles.freeTitle}>空檔 · 點此新增</span>
                    <span className={styles.freeMeta}>
                      {formatMinutes(entry.start)}–{formatMinutes(entry.end)}
                    </span>
                  </button>
                </div>
              );
            }

            if (entry.kind === "appointment") {
              const item = entry.item;
              return (
                <div
                  key={item.id}
                  className={`${styles.agendaRow} ${styles.agendaRowAppointment}`}
                >
                  <span className={styles.agendaTime}>
                    {formatMinutes(entry.start)}
                  </span>
                  <button
                    type="button"
                    className={
                      item.source === "customer"
                        ? styles.agendaApptCustomer
                        : styles.agendaApptManual
                    }
                    onClick={() => {
                      if (!item.waitlistOffer) onOpenAppointment(item);
                    }}
                  >
                    <span className={styles.agendaCardMain}>
                      <span className={styles.agendaCardTitle}>
                        {item.customerName}・{item.serviceName}
                      </span>
                      <span className={styles.agendaCardMeta}>
                        {formatMinutes(entry.start)}–{formatMinutes(entry.end)}・
                        {item.source === "customer" ? "線上預約" : "手動預約"}
                      </span>
                      {(item.waitlistOffer ||
                        !item.hasEmail ||
                        item.depositStatus === "pending" ||
                        item.depositStatus === "submitted") && (
                        <span className={styles.agendaTags}>
                          {item.waitlistOffer && (
                            <span className={styles.waitlistTag}>候補認領中</span>
                          )}
                          {!item.hasEmail && (
                            <span className={styles.noEmailTag}>無 Email</span>
                          )}
                          {(item.depositStatus === "pending" ||
                            item.depositStatus === "submitted") && (
                            <span className={styles.depositTag}>
                              {item.depositStatus === "pending"
                                ? "待付訂金"
                                : "待核對訂金"}
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                    {item.source === "customer" && (
                      <span className={styles.statusPill}>
                        {STATUS_LABELS[item.status]}
                      </span>
                    )}
                  </button>
                </div>
              );
            }

            const block = entry.block;
            return (
              <div
                key={`${block.id}-${member.id}`}
                className={`${styles.agendaRow} ${styles.agendaRowBlock}`}
              >
                <span className={styles.agendaTime}>
                  {formatMinutes(entry.start)}
                </span>
                <button
                  type="button"
                  className={styles.agendaBlockCard}
                  onClick={() => onOpenBlock(block)}
                >
                  <span className={styles.agendaCardMain}>
                    <span className={styles.agendaCardTitle}>
                      {block.title}
                      {block.staffId === null ? "（全店）" : ""}
                    </span>
                    <span className={styles.agendaCardMeta}>
                      {block.allDay
                        ? "全天"
                        : `${formatMinutes(entry.start)}–${formatMinutes(entry.end)}`}
                      ・卡時段
                    </span>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <p className={styles.agendaOff}>
          {closed ? "今日公休" : "今日休假"}
        </p>
      )}

      {shift && !closed && shift.end < DAY_END_MINUTES && (
        <p className={styles.outsideHours}>
          營業時間外（{formatMinutes(shift.end)}–
          {formatMinutes(DAY_END_MINUTES)}）
        </p>
      )}
    </section>
  );
}

function MonthView(props: CalendarViewProps) {
  const grid = getMonthGrid(props.monthDate);
  const prevMonth = addMonths(props.monthDate, -1);
  const nextMonth = addMonths(props.monthDate, 1);

  const statusByDate = new Map(
    grid.map((cell) => [
      cell.date,
      getDayStatus({
        date: cell.date,
        closedWeekdays: props.closedWeekdays,
        staff: props.staff,
        hours: props.hours,
        appointments: props.appointments,
        blocks: props.blocks,
      }),
    ]),
  );

  return (
    <div className={styles.page}>
      <div className={styles.titleRow}>
        <h1 className={`${styles.pageTitle} ${styles.serif}`}>行事曆</h1>
        <div className={styles.titleActions}>
          <div
            className={styles.viewSegment}
            role="group"
            aria-label="行事曆檢視切換"
          >
            {/* 原生連結 */}
            <a
              href={`/admin/calendar?date=${props.selectedDate}`}
              className={styles.viewSegmentOption}
            >
              日檢視
            </a>
            {/* 原生連結 */}
            <a
              href={`/admin/calendar?view=month&date=${props.selectedDate}`}
              className={`${styles.viewSegmentOption} ${styles.viewSegmentOptionActive}`}
              aria-current="page"
            >
              月檢視
            </a>
          </div>
        </div>
      </div>

      <section className={styles.monthNavCard}>
        {/* 原生連結 */}
        <a
          href={`/admin/calendar?view=month&date=${prevMonth}`}
          className={styles.monthArrow}
          aria-label="上個月"
        >
          ‹
        </a>
        <p className={`${styles.monthLabel} ${styles.serif}`}>
          {formatMonthLabel(props.monthDate)}
        </p>
        {/* 原生連結 */}
        <a
          href={`/admin/calendar?view=month&date=${nextMonth}`}
          className={styles.monthArrow}
          aria-label="下個月"
        >
          ›
        </a>
      </section>

      <section className={styles.monthCard}>
        <div className={styles.monthWeekdays}>
          {["一", "二", "三", "四", "五", "六", "日"].map((label) => (
            <span key={label} className={styles.monthWeekday}>
              {label}
            </span>
          ))}
        </div>
        <div className={styles.monthGrid}>
          {grid.map((cell) => {
            const status = statusByDate.get(cell.date);
            const isToday = cell.date === props.today;
            const isSelected = cell.date === props.selectedDate;
            const classes = [
              styles.monthCell,
              !cell.inMonth ? styles.monthCellOutside : "",
              status?.closed
                ? styles.monthCellRest
                : status?.full
                  ? styles.monthCellFull
                  : "",
              isToday && !isSelected ? styles.monthCellToday : "",
              isSelected ? styles.monthCellSelected : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              /* 原生連結 */
              <a
                key={cell.date}
                href={`/admin/calendar?date=${cell.date}`}
                className={classes}
              >
                <span className={styles.monthDay}>{cell.day}</span>
                <span className={styles.monthCellFooter}>
                  {status?.closed ? (
                    <span className={styles.monthBadgeRest}>休</span>
                  ) : status?.full ? (
                    <span className={styles.monthBadgeFull}>滿</span>
                  ) : null}
                  {(status?.appointmentCount ?? 0) > 0 && (
                    <span className={styles.monthCount}>
                      {status?.appointmentCount} 筆
                    </span>
                  )}
                </span>
              </a>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function ModalShell({
  title,
  subtitle,
  children,
  onClose,
  sheetClassName,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  onClose: () => void;
  sheetClassName?: string;
}) {
  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className={`${styles.sheet} ${sheetClassName ?? ""}`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.sheetHeader}>
          <div>
            <h2 className={styles.sheetTitle}>{title}</h2>
            {subtitle && <p className={styles.sheetSub}>{subtitle}</p>}
          </div>
          <button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="關閉"
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function AppointmentModal({
  staffId,
  staffName,
  date,
  initialStartMinutes,
  hours,
  services,
  onClose,
  onDone,
}: {
  staffId: string;
  staffName: string;
  date: string;
  initialStartMinutes: number;
  hours: WorkingHourRow[];
  services: ServiceOption[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [note, setNote] = useState("");
  const [startTime, setStartTime] = useState(formatMinutes(initialStartMinutes));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<string[]>([]);

  const selectedService =
    services.find((service) => service.id === serviceId) ?? null;
  const startMinutes = START_SLOTS.includes(
    Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5)),
  )
    ? Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5))
    : initialStartMinutes;
  const duration = selectedService?.durationMinutes ?? 0;
  const endMinutes = duration > 0 ? startMinutes + duration : null;

  const parsedDate = parseDateString(date);
  const weekday = parsedDate?.weekday ?? 0;
  const nowParts = taipeiNowParts();
  const outsideShift =
    selectedService !== null &&
    parsedDate !== null &&
    !isWithinShift(hours, staffId, weekday, startMinutes, startMinutes + duration);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setConflicts([]);
    if (!selectedService) {
      setError("請選擇服務項目。");
      return;
    }
    setPending(true);
    let result;
    try {
      result = await createAppointmentAction({
        staffId,
        serviceId: selectedService.id,
        date,
        startTime,
        customerName,
        customerPhone,
        note,
      });
    } catch {
      setError("新增預約失敗，請檢查網路後再試。");
      return;
    } finally {
      setPending(false);
    }
    if (result.ok) {
      onDone();
      return;
    }
    setError(result.error);
    setConflicts(result.conflicts ?? []);
  };

  return (
    <ModalShell
      title="新增預約"
      subtitle={`${date}・${staffName}`}
      onClose={onClose}
    >
      {services.length === 0 ? (
        <p className={styles.empty}>
          此美容師尚未指派可預約的服務，請先至後台設定。
        </p>
      ) : (
        <form className={styles.form} onSubmit={handleSubmit}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>服務項目</span>
            <select
              className={styles.select}
              value={serviceId}
              onChange={(event) => setServiceId(event.target.value)}
            >
              {services.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name}（{service.durationMinutes} 分鐘）
                </option>
              ))}
            </select>
          </label>

          {selectedService && (
            <p className={styles.hint}>
              {selectedService.priceLabel}・時長 {selectedService.durationMinutes}{" "}
              分鐘
            </p>
          )}

          <label className={styles.field}>
            <span className={styles.fieldLabel}>開始時間</span>
            <select
              className={styles.select}
              value={formatMinutes(startMinutes)}
              onChange={(event) => setStartTime(event.target.value)}
            >
              {START_SLOTS.map((minutes) => {
                const past = isPastSlot(date, minutes, nowParts);
                return (
                  <option
                    key={minutes}
                    value={formatMinutes(minutes)}
                    disabled={past}
                  >
                    {formatMinutes(minutes)}
                    {past ? "（已過）" : ""}
                  </option>
                );
              })}
            </select>
          </label>

          <p className={styles.hint}>
            結束時間（自動計算）：
            {endMinutes !== null ? formatMinutes(endMinutes) : "—"}
          </p>

          {outsideShift && (
            <p className={styles.warning}>
              此時間不在美容師班表內，仍可新增但請確認。
            </p>
          )}

          <label className={styles.field}>
            <span className={styles.fieldLabel}>客人姓名</span>
            <input
              className={styles.input}
              value={customerName}
              onChange={(event) => setCustomerName(event.target.value)}
              maxLength={80}
              required
            />
          </label>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>電話</span>
            <input
              className={styles.input}
              type="tel"
              value={customerPhone}
              onChange={(event) => setCustomerPhone(event.target.value)}
              maxLength={40}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>備註</span>
            <textarea
              className={styles.textarea}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={2}
              maxLength={500}
            />
          </label>

          {error && (
            <div className={styles.errorBox} role="alert">
              <p>{error}</p>
              {conflicts.length > 0 && (
                <ul className={styles.conflictList}>
                  {conflicts.map((conflict, index) => (
                    <li key={index}>{conflict}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className={styles.buttonRow}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={onClose}
            >
              返回
            </button>
            <BusyButton
              type="submit"
              className={styles.primaryButton}
              busy={pending}
            >
              新增預約
            </BusyButton>
          </div>
        </form>
      )}
    </ModalShell>
  );
}

function countDateRangeDays(startDate: string, endDate: string): number {
  const start = parseDateString(startDate);
  const end = parseDateString(endDate);
  if (!start || !end || endDate < startDate) return 0;
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);
  return Math.round((endMs - startMs) / 86_400_000) + 1;
}

function BlockModal({
  staffId,
  staffName,
  date,
  initialStartMinutes,
  onClose,
  onDone,
}: {
  staffId: string;
  staffName: string;
  date: string;
  initialStartMinutes: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const defaultEnd = Math.min(initialStartMinutes + 60, DAY_END_MINUTES);
  const nowParts = taipeiNowParts();
  const todayDate = nowParts.date;
  const [title, setTitle] = useState("");
  const [startDate, setStartDate] = useState(date);
  const [endDate, setEndDate] = useState(date);
  const [timeMode, setTimeMode] = useState<"allDay" | "fixed">("allDay");
  const [startTime, setStartTime] = useState(formatMinutes(initialStartMinutes));
  const [endTime, setEndTime] = useState(formatMinutes(defaultEnd));
  const [scope, setScope] = useState<"staff" | "shop">("staff");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<string[]>([]);

  const dayCount = countDateRangeDays(startDate, endDate);
  const startMinutes = timeToMinutes(startTime) ?? initialStartMinutes;
  const rangeLabel =
    startDate === endDate
      ? `${startDate}（單日）`
      : `${startDate} 至 ${endDate}（${dayCount} 天）`;
  const scopeLabel = scope === "shop" ? "全店" : staffName;
  const timeSummary =
    timeMode === "allDay" ? "全天" : `每天 ${startTime}–${endTime}`;

  const handleStartDateChange = (value: string) => {
    setStartDate(value);
    if (value && endDate < value) {
      setEndDate(value);
    }
  };

  const handleStartTimeChange = (value: string) => {
    setStartTime(value);
    const nextStart = timeToMinutes(value);
    const currentEnd = timeToMinutes(endTime);
    if (
      nextStart !== null &&
      currentEnd !== null &&
      currentEnd <= nextStart
    ) {
      const nextEnd =
        BLOCK_END_SLOTS.find((minutes) => minutes > nextStart) ??
        DAY_END_MINUTES;
      setEndTime(formatMinutes(nextEnd));
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setConflicts([]);
    setPending(true);
    let result;
    try {
      result = await createBlockAction({
        staffId: scope === "shop" ? null : staffId,
        title,
        startDate,
        endDate,
        allDay: timeMode === "allDay",
        startTime: timeMode === "fixed" ? startTime : undefined,
        endTime: timeMode === "fixed" ? endTime : undefined,
      });
    } catch {
      setError("新增卡時段失敗，請檢查網路後再試。");
      return;
    } finally {
      setPending(false);
    }
    if (result.ok) {
      onDone();
      return;
    }
    setError(result.error);
    setConflicts(result.conflicts ?? []);
  };

  return (
    <ModalShell
      title="卡住時段"
      subtitle={`${startDate === endDate ? startDate : `${startDate} 至 ${endDate}`}・${scopeLabel}`}
      onClose={onClose}
      sheetClassName={styles.blockSheet}
    >
      <form className={styles.form} onSubmit={handleSubmit}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>標題</span>
          <input
            id="block-title"
            className={styles.input}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={100}
            placeholder="例如：出國進修、店休、長假"
            required
          />
        </label>

        <div className={styles.field}>
          <span className={styles.fieldLabel}>日期範圍</span>
          <div className={styles.dateRangeBox}>
            <input
              id="block-start-date"
              type="date"
              className={styles.dateRangeInput}
              aria-label="開始日期"
              value={startDate}
              min={todayDate}
              onChange={(event) => handleStartDateChange(event.target.value)}
              required
            />
            <span className={styles.dateRangeSep}>至</span>
            <input
              id="block-end-date"
              type="date"
              className={styles.dateRangeInput}
              aria-label="結束日期"
              value={endDate}
              min={startDate || todayDate}
              onChange={(event) => setEndDate(event.target.value)}
              required
            />
          </div>
          <p className={styles.fieldHint}>
            起訖選同一天即為單日
            {dayCount > 0 ? `；目前共 ${dayCount} 天` : ""}
          </p>
        </div>

        <div className={styles.field}>
          <span className={styles.fieldLabel}>時段方式</span>
          <div
            className={styles.segmented}
            role="group"
            aria-label="時段方式"
          >
            <button
              id="block-mode-allday"
              type="button"
              className={
                timeMode === "allDay"
                  ? styles.segmentActive
                  : styles.segment
              }
              aria-pressed={timeMode === "allDay"}
              onClick={() => setTimeMode("allDay")}
            >
              全天
            </button>
            <button
              id="block-mode-fixed"
              type="button"
              className={
                timeMode === "fixed" ? styles.segmentActive : styles.segment
              }
              aria-pressed={timeMode === "fixed"}
              onClick={() => setTimeMode("fixed")}
            >
              每天固定時段
            </button>
          </div>
        </div>

        {timeMode === "fixed" && (
          <div className={styles.fieldRow} id="block-fixed-times">
            <label className={styles.field}>
              <span className={styles.fieldLabel}>開始時間</span>
              <select
                id="block-start-time"
                className={styles.select}
                value={startTime}
                onChange={(event) =>
                  handleStartTimeChange(event.target.value)
                }
              >
                {START_SLOTS.map((minutes) => {
                  const past = isPastSlot(startDate, minutes, nowParts);
                  return (
                    <option
                      key={minutes}
                      value={formatMinutes(minutes)}
                      disabled={past}
                    >
                      {formatMinutes(minutes)}
                      {past ? "（已過）" : ""}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>結束時間</span>
              <select
                id="block-end-time"
                className={styles.select}
                value={endTime}
                onChange={(event) => setEndTime(event.target.value)}
              >
                {BLOCK_END_SLOTS.map((minutes) => (
                  <option
                    key={minutes}
                    value={formatMinutes(minutes)}
                    disabled={minutes <= startMinutes}
                  >
                    {formatMinutes(minutes)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        <label className={styles.field}>
          <span className={styles.fieldLabel}>範圍</span>
          <select
            id="block-scope"
            className={styles.select}
            value={scope}
            onChange={(event) =>
              setScope(event.target.value === "shop" ? "shop" : "staff")
            }
          >
            <option value="staff">這位美容師（{staffName}）</option>
            <option value="shop">全店（所有美容師）</option>
          </select>
        </label>

        <div className={styles.blockSummary} aria-live="polite">
          <span className={styles.blockSummaryTitle}>{rangeLabel}</span>
          <span>
            {timeSummary}・{scopeLabel}
          </span>
        </div>

        {error && (
          <div
            className={`${styles.errorBox} ${
              conflicts.length > 0 ? styles.conflictBox : ""
            }`}
            role="alert"
          >
            <p>{error}</p>
            {conflicts.length > 0 && (
              <ul className={styles.conflictList}>
                {conflicts.map((conflict, index) => (
                  <li key={index}>{conflict}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <BusyButton
          type="submit"
          className={`${styles.primaryButton} ${styles.blockSubmitButton}`}
          busy={pending}
        >
          卡住時段
        </BusyButton>
      </form>
    </ModalShell>
  );
}

function AppointmentDetailModal({
  appointment,
  staffName,
  onClose,
  onDone,
}: {
  appointment: AppointmentItem;
  staffName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleTime, setRescheduleTime] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = isoToTaipeiParts(appointment.startsAt);
  const end = isoToTaipeiParts(appointment.endsAt);

  const handleReschedule = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    if (!rescheduleDate || !rescheduleTime) {
      setError("請選擇新的日期與時間。");
      return;
    }
    setPending(true);
    setError(null);
    let result;
    try {
      result = await rescheduleAppointmentAction({
        appointmentId: appointment.id,
        date: rescheduleDate,
        startTime: rescheduleTime,
      });
    } catch {
      setError("改期失敗，請檢查網路後再試。");
      return;
    } finally {
      setPending(false);
    }
    if (result.ok) {
      onDone();
      return;
    }
    setError(result.error);
  };

  const handleCancel = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    let result;
    try {
      result = await cancelAppointmentAction({
        appointmentId: appointment.id,
      });
    } catch {
      setError("取消失敗，請檢查網路後再試。");
      return;
    } finally {
      setPending(false);
    }
    if (result.ok) {
      onDone();
      return;
    }
    setError(result.ok ? null : result.error);
  };

  const handleWaiveDeposit = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    let result;
    try {
      result = await waiveAppointmentDepositAction({
        appointmentId: appointment.id,
      });
    } catch {
      setError("操作失敗，請檢查網路後再試。");
      return;
    } finally {
      setPending(false);
    }
    if (result.ok) {
      onDone();
      return;
    }
    setError(result.error);
  };

  const canWaiveDeposit =
    appointment.status === "confirmed" &&
    (appointment.depositStatus === "pending" ||
      appointment.depositStatus === "submitted");

  return (
    <ModalShell
      title="預約詳情"
      subtitle={`${start.date} ${start.time}–${end.time}`}
      onClose={onClose}
    >
      <dl className={styles.detailList}>
        <div className={styles.detailRow}>
          <dt className={styles.detailLabel}>來源</dt>
          <dd className={styles.detailValue}>
            {appointment.source === "customer" ? "客人預約" : "手動預約"}
          </dd>
        </div>
        <div className={styles.detailRow}>
          <dt className={styles.detailLabel}>狀態</dt>
          <dd className={styles.detailValue}>
            {STATUS_LABELS[appointment.status]}
          </dd>
        </div>
        {(appointment.depositStatus === "pending" ||
          appointment.depositStatus === "submitted" ||
          appointment.depositStatus === "confirmed") && (
          <div className={styles.detailRow}>
            <dt className={styles.detailLabel}>訂金</dt>
            <dd className={styles.detailValue}>
              NT$ {(appointment.depositAmount ?? 0).toLocaleString("zh-TW")}・
              {appointment.depositStatus === "pending"
                ? "待付"
                : appointment.depositStatus === "submitted"
                  ? "待核對"
                  : "已確認"}
            </dd>
          </div>
        )}
        <div className={styles.detailRow}>
          <dt className={styles.detailLabel}>美容師</dt>
          <dd className={styles.detailValue}>{staffName}</dd>
        </div>
        <div className={styles.detailRow}>
          <dt className={styles.detailLabel}>客人</dt>
          <dd className={styles.detailValue}>
            {appointment.customerName}
            {!appointment.hasEmail && (
              <span className={styles.noEmailTagDetail}>無 Email</span>
            )}
          </dd>
        </div>
        <div className={styles.detailRow}>
          <dt className={styles.detailLabel}>電話</dt>
          <dd className={styles.detailValue}>
            {appointment.customerPhone || "—"}
          </dd>
        </div>
        <div className={styles.detailRow}>
          <dt className={styles.detailLabel}>服務</dt>
          <dd className={styles.detailValue}>{appointment.serviceName}</dd>
        </div>
        <div className={styles.detailRow}>
          <dt className={styles.detailLabel}>價格快照</dt>
          <dd className={styles.detailValue}>
            {appointment.priceSnapshot !== null
              ? `NT$ ${appointment.priceSnapshot.toLocaleString("zh-TW")}`
              : "—"}
          </dd>
        </div>
        <div className={styles.detailRow}>
          <dt className={styles.detailLabel}>時長</dt>
          <dd className={styles.detailValue}>
            {appointment.durationMinutes} 分鐘
          </dd>
        </div>
        {appointment.note && (
          <div className={styles.detailRow}>
            <dt className={styles.detailLabel}>備註</dt>
            <dd className={styles.detailValue}>{appointment.note}</dd>
          </div>
        )}
      </dl>

      {error && (
        <div className={styles.errorBox} role="alert">
          <p>{error}</p>
        </div>
      )}

      {appointment.status === "confirmed" &&
        (confirming ? (
          <div className={styles.confirmBox}>
            <p className={styles.confirmText}>
              確定要取消這筆預約嗎？取消後該時段會釋出，無法復原。
            </p>
            <div className={styles.buttonRow}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setConfirming(false)}
                disabled={pending}
              >
                返回
              </button>
              <BusyButton
                type="button"
                className={styles.dangerButton}
                busy={pending}
                onClick={handleCancel}
              >
                確認取消
              </BusyButton>
            </div>
          </div>
        ) : rescheduling ? (
          <form className={styles.confirmBox} onSubmit={handleReschedule}>
            <p className={styles.confirmText}>
              選擇新的日期與開始時間（維持原美容師與服務時長），改期後會建立 LINE 待核准通知。
            </p>
            <div className={styles.fieldRow}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>新日期</span>
                <input
                  type="date"
                  className={styles.input}
                  value={rescheduleDate}
                  onChange={(event) => setRescheduleDate(event.target.value)}
                  disabled={pending}
                  required
                />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>開始時間</span>
                <input
                  type="time"
                  className={styles.input}
                  step={1800}
                  value={rescheduleTime}
                  onChange={(event) => setRescheduleTime(event.target.value)}
                  disabled={pending}
                  required
                />
              </label>
            </div>
            <div className={styles.buttonRow}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => {
                  setRescheduling(false);
                  setError(null);
                }}
                disabled={pending}
              >
                返回
              </button>
              <BusyButton
                type="submit"
                className={styles.primaryButton}
                busy={pending}
              >
                確認改期
              </BusyButton>
            </div>
          </form>
        ) : (
          <>
            {canWaiveDeposit && (
              <BusyButton
                type="button"
                className={styles.waiveDepositButton}
                busy={pending}
                onClick={handleWaiveDeposit}
              >
                免收訂金
              </BusyButton>
            )}
            {/* 原生連結：前往結帳頁 */}
            <a
              href={`/admin/checkout/${appointment.id}`}
              className={styles.checkoutButton}
            >
              結帳
            </a>
            <BusyButton
              type="button"
              className={styles.primaryButton}
              busy={false}
              onClick={() => {
                setRescheduleDate(start.date);
                setRescheduleTime(start.time);
                setRescheduling(true);
                setConfirming(false);
                setError(null);
              }}
            >
              改期
            </BusyButton>
            <div className={styles.buttonRow}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={onClose}
              >
                關閉
              </button>
              <button
                type="button"
                className={styles.dangerButton}
                onClick={() => setConfirming(true)}
              >
                取消預約
              </button>
            </div>
          </>
        ))}
    </ModalShell>
  );
}

function BlockDetailModal({
  block,
  staffName,
  onClose,
  onDone,
}: {
  block: BlockItem;
  staffName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = isoToTaipeiParts(block.startsAt);
  const end = isoToTaipeiParts(block.endsAt);

  const handleDelete = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    let result;
    try {
      result = await deleteBlockAction({ blockId: block.id });
    } catch {
      setError("刪除失敗，請檢查網路後再試。");
      return;
    } finally {
      setPending(false);
    }
    if (result.ok) {
      onDone();
      return;
    }
    setError(result.error);
  };

  return (
    <ModalShell
      title="卡時段詳情"
      subtitle={
        block.allDay
          ? `${start.date} 全天`
          : `${start.date} ${start.time}–${end.time}`
      }
      onClose={onClose}
    >
      <dl className={styles.detailList}>
        <div className={styles.detailRow}>
          <dt className={styles.detailLabel}>標題</dt>
          <dd className={styles.detailValue}>{block.title}</dd>
        </div>
        <div className={styles.detailRow}>
          <dt className={styles.detailLabel}>範圍</dt>
          <dd className={styles.detailValue}>
            {block.staffId === null ? "全店（所有美容師）" : staffName}
          </dd>
        </div>
        <div className={styles.detailRow}>
          <dt className={styles.detailLabel}>時間</dt>
          <dd className={styles.detailValue}>
            {block.allDay ? `${start.date} 全天` : `${start.date} ${start.time}–${end.time}`}
          </dd>
        </div>
      </dl>

      {error && (
        <div className={styles.errorBox} role="alert">
          <p>{error}</p>
        </div>
      )}

      {confirming ? (
        <div className={styles.confirmBox}>
          <p className={styles.confirmText}>
            確定要刪除這個卡時段嗎？若為多日卡時段，會一併刪除同系列日期。刪除後無法復原。
          </p>
          <div className={styles.buttonRow}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setConfirming(false)}
              disabled={pending}
            >
              返回
            </button>
            <BusyButton
              type="button"
              className={styles.dangerButton}
              busy={pending}
              onClick={handleDelete}
            >
              確認刪除
            </BusyButton>
          </div>
        </div>
      ) : (
        <div className={styles.buttonRow}>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={onClose}
          >
            關閉
          </button>
          <button
            type="button"
            className={styles.dangerButton}
            onClick={() => setConfirming(true)}
          >
            刪除卡時段
          </button>

        </div>
      )}
    </ModalShell>
  );
}
