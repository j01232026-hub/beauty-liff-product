export const CALENDAR_TIME_ZONE = "Asia/Taipei";
export const DAY_START_MINUTES = 9 * 60;
export const DAY_END_MINUTES = 21 * 60;
export const SLOT_MINUTES = 30;
export const SLOT_HEIGHT = 44;
export const SLOT_COUNT = (DAY_END_MINUTES - DAY_START_MINUTES) / SLOT_MINUTES;
export const WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];

export type StaffOption = {
  id: string;
  name: string;
};

export type WorkingHourRow = {
  staffId: string;
  weekday: number;
  start: string;
  end: string;
  isWorking: boolean;
};

export type ServiceOption = {
  id: string;
  name: string;
  durationMinutes: number;
  priceLabel: string;
  priceSnapshot: number | null;
};

export type AssignedServicesMap = Record<string, ServiceOption[]>;

export type AppointmentItem = {
  id: string;
  staffId: string;
  customerName: string;
  customerPhone: string | null;
  hasEmail: boolean;
  serviceName: string;
  priceSnapshot: number | null;
  durationMinutes: number;
  startsAt: string;
  endsAt: string;
  status: "confirmed" | "cancelled" | "completed" | "no_show";
  source: "customer" | "manual";
  note: string | null;
  depositStatus?: string;
  depositAmount?: number;
  waitlistOffer?: boolean;
};

export type BlockItem = {
  id: string;
  staffId: string | null;
  title: string;
  startsAt: string;
  endsAt: string;
  allDay?: boolean;
};

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function todayInTaipei(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: CALENDAR_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function parseDateString(value: string): {
  date: string;
  year: number;
  month: number;
  day: number;
  weekday: number;
} | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return { date: value, year, month, day, weekday: dt.getUTCDay() };
}

export function addDays(date: string, days: number): string {
  const parsed = parseDateString(date);
  if (!parsed) return date;
  const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function startOfWeekMonday(date: string): string {
  const parsed = parseDateString(date);
  if (!parsed) return date;
  const offset = (parsed.weekday + 6) % 7; // Monday = 0
  return addDays(date, -offset);
}

export function getWeekDays(date: string): string[] {
  const start = startOfWeekMonday(date);
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

export function monthStartDate(date: string): string {
  const parsed = parseDateString(date);
  if (!parsed) return date;
  return `${parsed.year}-${pad2(parsed.month)}-01`;
}

export function addMonths(date: string, months: number): string {
  const parsed = parseDateString(date);
  if (!parsed) return date;
  const dt = new Date(Date.UTC(parsed.year, parsed.month - 1 + months, 1));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-01`;
}

export function getMonthGrid(
  date: string,
): { date: string; day: number; inMonth: boolean }[] {
  const start = monthStartDate(date);
  const parsed = parseDateString(start);
  if (!parsed) return [];
  const firstWeekday = (parsed.weekday + 6) % 7; // Monday-first index
  const gridStart = addDays(start, -firstWeekday);
  const nextMonth = addMonths(start, 1);
  return Array.from({ length: 42 }, (_, index) => {
    const cellDate = addDays(gridStart, index);
    const cellParsed = parseDateString(cellDate);
    return {
      date: cellDate,
      day: cellParsed?.day ?? 1,
      inMonth: cellDate < nextMonth && cellDate >= start,
    };
  });
}

export function formatMonthLabel(date: string): string {
  const parsed = parseDateString(date);
  if (!parsed) return date;
  return `${parsed.year} 年 ${parsed.month} 月`;
}

export function taipeiLocalToIso(date: string, time: string): string {
  return new Date(`${date}T${time}:00+08:00`).toISOString();
}

export function taipeiDayRange(date: string): {
  startIso: string;
  endIso: string;
} {
  return {
    startIso: taipeiLocalToIso(date, "00:00"),
    endIso: taipeiLocalToIso(addDays(date, 1), "00:00"),
  };
}

const taipeiDateTimeFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: CALENDAR_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function isoToTaipeiParts(iso: string): {
  date: string;
  time: string;
  minutes: number;
} {
  const parts = taipeiDateTimeFormatter.formatToParts(new Date(iso));
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  const rawHour = get("hour");
  const hour = rawHour === "24" ? "00" : rawHour;
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${hour}:${get("minute")}`,
    minutes: Number(hour) * 60 + Number(get("minute")),
  };
}

export type TaipeiNowParts = {
  date: string;
  minutes: number;
  time: string;
  nowMs: number;
};

export function taipeiNowParts(now: Date = new Date()): TaipeiNowParts {
  const parts = taipeiDateTimeFormatter.formatToParts(now);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  const rawHour = get("hour");
  const hour = rawHour === "24" ? "00" : rawHour;
  const minute = get("minute");
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(hour) * 60 + Number(minute),
    time: `${hour}:${minute}`,
    nowMs: now.getTime(),
  };
}

export function isPastSlot(
  date: string,
  startMinutes: number,
  nowParts: TaipeiNowParts = taipeiNowParts(),
): boolean {
  if (date < nowParts.date) return true;
  if (date > nowParts.date) return false;
  return startMinutes < nowParts.minutes;
}

export function nextSlotBoundary(minutes: number): number {
  return Math.ceil(minutes / SLOT_MINUTES) * SLOT_MINUTES;
}

export function formatMinutes(total: number): string {
  const normalized = ((total % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(normalized / 60))}:${pad2(normalized % 60)}`;
}

export function timeToMinutes(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function resolveShopWorkingRange(
  openTime: string | null | undefined,
  closeTime: string | null | undefined,
): { start: string; end: string } {
  const start = String(openTime ?? "").slice(0, 5);
  const end = String(closeTime ?? "").slice(0, 5);
  const startMinutes = timeToMinutes(start);
  const endMinutes = timeToMinutes(end);
  if (
    startMinutes === null ||
    endMinutes === null ||
    endMinutes <= startMinutes
  ) {
    return { start: "10:00", end: "19:00" };
  }
  return { start, end };
}

// 人員尚未建立任何班表資料時，以店家營業時間作為每週預設班表；
// 已有班表（含刻意排休）的人員不覆蓋。
export function withDefaultWorkingHours(
  hours: WorkingHourRow[],
  staffIds: string[],
  openTime: string | null | undefined,
  closeTime: string | null | undefined,
): { hours: WorkingHourRow[]; filledStaffIds: string[] } {
  const staffWithRows = new Set(hours.map((row) => row.staffId));
  const missingStaffIds = Array.from(new Set(staffIds)).filter(
    (staffId) => !staffWithRows.has(staffId),
  );
  if (missingStaffIds.length === 0) {
    return { hours, filledStaffIds: [] };
  }
  const { start, end } = resolveShopWorkingRange(openTime, closeTime);
  const filledHours = [...hours];
  for (const staffId of missingStaffIds) {
    for (let weekday = 0; weekday < 7; weekday += 1) {
      filledHours.push({
        staffId,
        weekday,
        start,
        end,
        isWorking: true,
      });
    }
  }
  return { hours: filledHours, filledStaffIds: missingStaffIds };
}

export function findWorkingHour(
  hours: WorkingHourRow[],
  staffId: string,
  weekday: number,
): WorkingHourRow | null {
  return (
    hours.find(
      (row) => row.staffId === staffId && row.weekday === weekday,
    ) ?? null
  );
}

// 檢查 [startMinutes, endMinutes) 是否完整落在該美容師當天班表內
export function isWithinShift(
  hours: WorkingHourRow[],
  staffId: string,
  weekday: number,
  startMinutes: number,
  endMinutes: number,
): boolean {
  const row = findWorkingHour(hours, staffId, weekday);
  if (!row || !row.isWorking) return false;
  const shiftStart = timeToMinutes(row.start);
  const shiftEnd = timeToMinutes(row.end);
  if (shiftStart === null || shiftEnd === null) return false;
  return startMinutes >= shiftStart && endMinutes <= shiftEnd;
}

export function shiftSlotIsWorking(
  hours: WorkingHourRow[],
  staffId: string,
  weekday: number,
  slotStartMinutes: number,
): boolean {
  return isWithinShift(
    hours,
    staffId,
    weekday,
    slotStartMinutes,
    slotStartMinutes + SLOT_MINUTES,
  );
}

export function shiftLabel(
  hours: WorkingHourRow[],
  staffId: string,
  weekday: number,
): string {
  const row = findWorkingHour(hours, staffId, weekday);
  if (!row || !row.isWorking) return "未排班";
  return `${row.start.slice(0, 5)}–${row.end.slice(0, 5)}`;
}

export function getDayStatus(args: {
  date: string;
  closedWeekdays: number[];
  staff: StaffOption[];
  hours: WorkingHourRow[];
  appointments: AppointmentItem[];
  blocks: BlockItem[];
}): { closed: boolean; full: boolean; appointmentCount: number } {
  const parsed = parseDateString(args.date);
  if (!parsed) return { closed: false, full: false, appointmentCount: 0 };

  const range = taipeiDayRange(args.date);
  const dayAppointments = args.appointments.filter(
    (item) =>
      item.status !== "cancelled" &&
      item.startsAt < range.endIso &&
      item.endsAt > range.startIso,
  );
  const dayBlocks = args.blocks.filter(
    (item) =>
      item.startsAt < range.endIso && item.endsAt > range.startIso,
  );

  const workingStaff = args.staff.filter((member) => {
    const row = findWorkingHour(args.hours, member.id, parsed.weekday);
    return row?.isWorking;
  });

  const staffShifts = workingStaff
    .map((member) => {
      const row = findWorkingHour(args.hours, member.id, parsed.weekday);
      if (!row) return null;
      const start = timeToMinutes(row.start);
      const end = timeToMinutes(row.end);
      if (start === null || end === null || end <= start) return null;
      return {
        staffId: member.id,
        startMs: new Date(taipeiLocalToIso(args.date, row.start)).getTime(),
        endMs: new Date(taipeiLocalToIso(args.date, row.end)).getTime(),
      };
    })
    .filter((value): value is NonNullable<typeof value> => value !== null);

  const wholeDayBlock = dayBlocks.some((block) => {
    if (block.staffId !== null) return false;
    const blockStart = new Date(block.startsAt).getTime();
    const blockEnd = new Date(block.endsAt).getTime();
    return (
      staffShifts.length > 0 &&
      staffShifts.every(
        (shift) => blockStart <= shift.startMs && blockEnd >= shift.endMs,
      )
    );
  });

  const closed =
    args.closedWeekdays.includes(parsed.weekday) ||
    wholeDayBlock ||
    staffShifts.length === 0;

  if (closed) {
    return {
      closed: true,
      full: false,
      appointmentCount: dayAppointments.length,
    };
  }

  const full = staffShifts.every((shift) => {
    const intervals: [number, number][] = [];
    for (const item of dayAppointments) {
      if (item.staffId !== shift.staffId) continue;
      const start = Math.max(shift.startMs, new Date(item.startsAt).getTime());
      const end = Math.min(shift.endMs, new Date(item.endsAt).getTime());
      if (end > start) intervals.push([start, end]);
    }
    for (const block of dayBlocks) {
      if (block.staffId !== null && block.staffId !== shift.staffId) continue;
      const start = Math.max(shift.startMs, new Date(block.startsAt).getTime());
      const end = Math.min(shift.endMs, new Date(block.endsAt).getTime());
      if (end > start) intervals.push([start, end]);
    }
    intervals.sort((a, b) => a[0] - b[0]);

    let covered = 0;
    let cursor = shift.startMs;
    for (const [start, end] of intervals) {
      if (start > cursor) break;
      if (end > cursor) {
        covered += end - cursor;
        cursor = end;
      }
    }
    return covered >= shift.endMs - shift.startMs;
  });

  return { closed: false, full, appointmentCount: dayAppointments.length };
}
