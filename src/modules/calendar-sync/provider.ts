import type { CalendarProviderName } from '@/shared/config/env';

export interface TimeInterval {
  start: Date;
  end: Date;
}

/** What the calendar needs to know about an appointment. Never clinical data. */
export interface CalendarEventInput {
  appointmentId: string;
  start: Date;
  end: Date;
  /** Neutral title, e.g. "Consulta". */
  title: string;
  externalId: string | null;
}

export interface CalendarProvider {
  readonly name: CalendarProviderName;
  /** Busy time outside the internal agenda (e.g. personal Google events). */
  getBusyIntervals(range: TimeInterval): Promise<TimeInterval[]>;
  /** Creates or updates the external event; returns its external id, if any. */
  upsertEvent(event: CalendarEventInput): Promise<string | null>;
  deleteEvent(externalId: string): Promise<void>;
}
