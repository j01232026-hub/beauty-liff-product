import {
  formatMinutes,
  isPastSlot,
  parseDateString,
  taipeiLocalToIso,
  taipeiNowParts,
  timeToMinutes,
} from "./calendar";

export type AvailabilityHour = {
  staffId: string;
  weekday: number;
  start: string;
  end: string;
  isWorking: boolean;
};

export type BusyRange = {
  staffId: string | null;
  start: number;
  end: number;
};

export type BusyItem = {
  staffId: string | null;
  startsAt: string;
  endsAt: string;
};

export function toBusyRanges(items: BusyItem[]): BusyRange[] {
  return items.map((item) => ({
    staffId: item.staffId,
    start: new Date(item.startsAt).getTime(),
    end: new Date(item.endsAt).getTime(),
  }));
}

export function getSlotMinutes(openTime: string, closeTime: string): number[] {
  const openMinutes = timeToMinutes(openTime) ?? 10 * 60;
  const closeMinutes = timeToMinutes(closeTime) ?? 19 * 60;
  const slots: number[] = [];
  for (let minutes = openMinutes; minutes < closeMinutes; minutes += 30) {
    slots.push(minutes);
  }
  return slots;
}

export function getShiftRangeForStaff(
  staffId: string,
  dateStr: string,
  weekday: number,
  hours: AvailabilityHour[],
): { startMs: number; endMs: number } | null {
  const row =
    hours.find(
      (item) => item.staffId === staffId && item.weekday === weekday,
    ) ?? null;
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
}

export function isDateClosedForStaff(params: {
  dateStr: string;
  weekday: number;
  staffId: string;
  hours: AvailabilityHour[];
  busyRanges: BusyRange[];
  closedWeekdays: number[];
}): boolean {
  if (params.closedWeekdays.includes(params.weekday)) return true;
  const shift = getShiftRangeForStaff(
    params.staffId,
    params.dateStr,
    params.weekday,
    params.hours,
  );
  if (!shift) return true;
  return params.busyRanges.some(
    (busy) =>
      busy.staffId === null &&
      busy.start <= shift.startMs &&
      busy.end >= shift.endMs,
  );
}

export function isSlotAvailableForStaff(params: {
  dateStr: string;
  weekday: number;
  startMinutes: number;
  durationMinutes: number;
  staffId: string;
  hours: AvailabilityHour[];
  busyRanges: BusyRange[];
  closedWeekdays: number[];
  shopCloseMinutes: number;
  nowMs?: number;
}): boolean {
  if (params.closedWeekdays.includes(params.weekday)) return false;
  const shift = getShiftRangeForStaff(
    params.staffId,
    params.dateStr,
    params.weekday,
    params.hours,
  );
  if (!shift) return false;
  const startMs = new Date(
    taipeiLocalToIso(params.dateStr, formatMinutes(params.startMinutes)),
  ).getTime();
  const endMs = startMs + params.durationMinutes * 60_000;
  const nowMs = params.nowMs ?? Date.now();
  if (isPastSlot(params.dateStr, params.startMinutes, taipeiNowParts(new Date(nowMs)))) {
    return false;
  }
  if (startMs < shift.startMs || endMs > shift.endMs) return false;
  const shopCloseMs = new Date(
    taipeiLocalToIso(params.dateStr, formatMinutes(params.shopCloseMinutes)),
  ).getTime();
  if (endMs > shopCloseMs) return false;
  return !params.busyRanges.some(
    (busy) =>
      (busy.staffId === params.staffId || busy.staffId === null) &&
      busy.start < endMs &&
      busy.end > startMs,
  );
}

export function isValidDateString(
  value: string,
): { year: number; month: number; day: number; weekday: number } | null {
  const parsed = parseDateString(value);
  return parsed
    ? {
        year: parsed.year,
        month: parsed.month,
        day: parsed.day,
        weekday: parsed.weekday,
      }
    : null;
}
