import { describe, expect, it } from 'vitest';
import { createCalendarProvider, createMeetingLinkProvider } from './index';

describe('calendar provider', () => {
  it('uses the internal agenda by default, with nothing external', async () => {
    const provider = createCalendarProvider({ calendarProvider: 'internal', demoMode: true });
    expect(provider.name).toBe('internal');
    await expect(
      provider.getBusyIntervals({ start: new Date(), end: new Date() }),
    ).resolves.toEqual([]);
  });

  it('refuses Google in demo mode', () => {
    expect(() => createCalendarProvider({ calendarProvider: 'google', demoMode: true })).toThrow(
      /does not allow Google/,
    );
  });
});

describe('meeting link provider', () => {
  it('returns no link with "none"', async () => {
    const provider = createMeetingLinkProvider({
      meetingLinkProvider: 'none',
      staticMeetingUrl: undefined,
    });
    await expect(provider.createLink('a1')).resolves.toBeNull();
  });

  it('returns the configured link with "static"', async () => {
    const provider = createMeetingLinkProvider({
      meetingLinkProvider: 'static',
      staticMeetingUrl: 'https://meet.example.com/sala',
    });
    await expect(provider.createLink('a1')).resolves.toBe('https://meet.example.com/sala');
  });
});
