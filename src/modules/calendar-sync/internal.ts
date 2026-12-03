import type { CalendarProvider } from './provider';

/**
 * Default provider: the app's own agenda is the source of truth, so there is
 * nothing external to read or write.
 */
export const internalCalendarProvider: CalendarProvider = {
  name: 'internal',
  async getBusyIntervals() {
    return [];
  },
  async upsertEvent() {
    return null;
  },
  async deleteEvent() {},
};
