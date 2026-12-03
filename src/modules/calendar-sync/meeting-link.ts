import type { AppConfig, MeetingLinkProviderName } from '@/shared/config/env';

export interface MeetingLinkProvider {
  readonly name: MeetingLinkProviderName;
  /** Video call link for an online appointment, or null when none is configured. */
  createLink(appointmentId: string): Promise<string | null>;
}

export function createMeetingLinkProvider(
  config: Pick<AppConfig, 'meetingLinkProvider' | 'staticMeetingUrl'>,
): MeetingLinkProvider {
  switch (config.meetingLinkProvider) {
    case 'none':
      return { name: 'none', createLink: async () => null };
    case 'static': {
      const url = config.staticMeetingUrl;
      if (!url) throw new Error('STATIC_MEETING_URL is required for the static provider');
      return { name: 'static', createLink: async () => url };
    }
    case 'google-meet':
      throw new Error('Meeting link provider "google-meet" is not implemented yet (M5)');
  }
}
