import type { AppConfig } from '@/shared/config/env';
import { internalCalendarProvider } from './internal';
import type { CalendarProvider } from './provider';

/** Google Agenda (M5) plugs in here; if it is off or failing, the internal agenda keeps working. */
export function createCalendarProvider(
  config: Pick<AppConfig, 'calendarProvider' | 'demoMode'>,
): CalendarProvider {
  if (config.calendarProvider === 'google') {
    if (config.demoMode) throw new Error('DEMO_MODE=true does not allow Google Calendar');
    throw new Error('Calendar provider "google" is not implemented yet (M5)');
  }
  return internalCalendarProvider;
}

export { createMeetingLinkProvider, type MeetingLinkProvider } from './meeting-link';
export type { CalendarEventInput, CalendarProvider, TimeInterval } from './provider';
