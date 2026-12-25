import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ComponentStory, StoryModule } from '../../../dev/stories/types';
import type { VideoNoticeSettings } from '../../../lib/video-post/climb-video-notice-requests';
import { MoreForm } from '../../MoreForm';
import { buildNoticesSection, type NoticesState } from './notices-section';

const noop = () => {};
const ALL_ON: VideoNoticeSettings = { likes: true, comments: true, commentPushes: true };

/** The part of Settings › Videos about notices. The switches move, and save nothing. */
function Page({ saved = ALL_ON, ...how }: Partial<NoticesState>) {
  const { t } = useTranslation('common');
  const [now, setNow] = useState(saved);
  const model = useMemo(
    () => ({
      sections: [
        buildNoticesSection(t, {
          saved: now,
          picked: {},
          isOffline: false,
          phone: 'on',
          onChange: (which, isOn) => setNow((before) => ({ ...before, [which]: isOn })),
          onAllow: noop,
          onOpenSettings: noop,
          ...how,
        }),
      ],
    }),
    [t, now, how],
  );
  return <MoreForm model={model} />;
}

const page = (name: string, how: Partial<NoticesState> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => <Page {...how} />,
});

const stories: StoryModule = {
  title: 'Settings / Videos, notifications',
  stories: {
    allOn: page('Everything on'),
    commentsOff: page('Comments off: no push either', { saved: { ...ALL_ON, comments: false } }),
    pushOff: page('Push switched off', { saved: { ...ALL_ON, commentPushes: false } }),
    phoneNotAsked: page('Push on, this phone was never asked', { phone: 'ask' }),
    phoneOff: page('Push on, but off for this phone', { phone: 'off' }),
    noSignal: page('No signal, last answer on the page', { isOffline: true }),
  },
};
export default stories;
