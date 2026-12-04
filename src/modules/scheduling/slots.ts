import {
  addDays,
  APP_TIME_ZONE,
  localToInstant,
  weekdayOf,
  type LocalDate,
} from '@/shared/time/zoned';

/**
 * Free slots = opening rules − blocks − active appointments − external busy time
 * (CLAUDE.md, section 7). Pure: everything it needs comes in, nothing is read from outside.
 */

export interface Interval {
  start: Date;
  end: Date;
}

export interface SlotRule {
  weekday: number;
  startMinute: number;
  endMinute: number;
  /** null = any service type. */
  serviceTypeId: string | null;
}

export interface SlotException {
  kind: 'block' | 'extra';
  start: Date;
  end: Date;
  /** Only for extra openings; null = any service type. */
  serviceTypeId: string | null;
}

export interface SlotQuery {
  /** First and last local dates to search, inclusive. */
  from: LocalDate;
  to: LocalDate;
  now: Date;
  serviceType: { id: string; durationMinutes: number };
  rules: readonly SlotRule[];
  exceptions: readonly SlotException[];
  /** Active appointments and external busy time (e.g. Google). Cancelled ones must be left out. */
  busy: readonly Interval[];
  settings: {
    minAdvanceMinutes: number;
    maxAdvanceDays: number;
    bufferMinutes: number;
    slotStepMinutes: number;
  };
  timeZone?: string;
}

const MINUTE = 60_000;

function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort((a, b) => a.start.getTime() - b.start.getTime());
  const merged: Interval[] = [];
  for (const current of sorted) {
    const last = merged.at(-1);
    if (last && current.start.getTime() <= last.end.getTime()) {
      if (current.end > last.end) last.end = current.end;
    } else {
      merged.push({ start: current.start, end: current.end });
    }
  }
  return merged;
}

function subtractIntervals(windows: Interval[], holes: readonly Interval[]): Interval[] {
  let result = windows;
  for (const hole of holes) {
    result = result.flatMap((w) => {
      if (hole.end <= w.start || hole.start >= w.end) return [w];
      const pieces: Interval[] = [];
      if (hole.start > w.start) pieces.push({ start: w.start, end: hole.start });
      if (hole.end < w.end) pieces.push({ start: hole.end, end: w.end });
      return pieces;
    });
  }
  return result;
}

/** Opening windows for one service type, before removing blocks and busy time. */
export function openingWindows(query: Omit<SlotQuery, 'busy' | 'now' | 'settings'>): Interval[] {
  const timeZone = query.timeZone ?? APP_TIME_ZONE;
  const appliesTo = (serviceTypeId: string | null) =>
    serviceTypeId === null || serviceTypeId === query.serviceType.id;

  const windows: Interval[] = [];
  for (let date = query.from; date <= query.to; date = addDays(date, 1)) {
    const weekday = weekdayOf(date);
    for (const rule of query.rules) {
      if (rule.weekday !== weekday || !appliesTo(rule.serviceTypeId)) continue;
      windows.push({
        start: localToInstant(date, rule.startMinute, timeZone),
        end: localToInstant(date, rule.endMinute, timeZone),
      });
    }
  }

  const range = {
    start: localToInstant(query.from, 0, timeZone),
    end: localToInstant(query.to, 1440, timeZone),
  };
  for (const extra of query.exceptions) {
    if (extra.kind !== 'extra' || !appliesTo(extra.serviceTypeId)) continue;
    const start = extra.start > range.start ? extra.start : range.start;
    const end = extra.end < range.end ? extra.end : range.end;
    if (start < end) windows.push({ start, end });
  }

  const blocks = query.exceptions.filter((e) => e.kind === 'block');
  return subtractIntervals(mergeIntervals(windows), blocks);
}

/** Start times (UTC) where a new appointment of this type fits, in ascending order. */
export function computeFreeSlots(query: SlotQuery): Date[] {
  const { settings, now } = query;
  const duration = query.serviceType.durationMinutes * MINUTE;
  const buffer = settings.bufferMinutes * MINUTE;
  const step = settings.slotStepMinutes * MINUTE;
  const earliest = now.getTime() + settings.minAdvanceMinutes * MINUTE;
  const latest = now.getTime() + settings.maxAdvanceDays * 24 * 60 * MINUTE;
  if (duration <= 0 || step <= 0) return [];

  const slots: Date[] = [];
  for (const window of openingWindows(query)) {
    const windowEnd = window.end.getTime();
    for (let start = window.start.getTime(); start + duration <= windowEnd; start += step) {
      if (start < earliest || start > latest) continue;
      const end = start + duration;
      // Keep `buffer` free on both sides of every other appointment.
      const clashes = query.busy.some(
        (b) => start < b.end.getTime() + buffer && end + buffer > b.start.getTime(),
      );
      if (!clashes) slots.push(new Date(start));
    }
  }
  return slots;
}
