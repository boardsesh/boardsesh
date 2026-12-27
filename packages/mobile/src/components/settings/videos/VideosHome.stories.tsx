import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StoryModule } from '../../../dev/stories/types';
import type { VideoNoticeSettings } from '../../../lib/video-post/climb-video-notice-requests';
import { MoreForm } from '../../MoreForm';
import type { MoreSection } from '../../MoreForm.types';
import { buildAlbumSection } from './album-section';
import { buildRailLinkSection, buildStorageSection } from './home-sections';
import { buildNoticesSection } from './notices-section';
import { buildWatchingSection } from './watching-section';

// Settings › Videos once the library has moved to Your videos (3.0): a mock-up.

const noop = () => {};

function Page() {
  const { t } = useTranslation('common');
  const [isAlbumOn, setAlbumOn] = useState(true);
  const [isRemembering, setRemembering] = useState(true);
  const [saved, setSaved] = useState<VideoNoticeSettings>({ likes: true, comments: true, commentPushes: true });
  const model = useMemo(() => {
    const personal: MoreSection = {
      key: 'personal',
      footer: t('video:personal.icloud'),
      rows: [
        { kind: 'info', key: 'status', label: t('video:personal.sync'), body: t('video:personal.off') },
        { kind: 'button', key: 'connect', label: t('video:personal.connect'), emphasis: 'subtle', onPress: noop },
      ],
    };
    return {
      sections: [
        buildStorageSection(t, { size: '12 MB', onOpen: noop }),
        buildAlbumSection(t, {
          isOn: isAlbumOn,
          trouble: null,
          busy: false,
          onChange: setAlbumOn,
          onOpenSettings: noop,
        }),
        personal,
        buildNoticesSection(t, {
          saved,
          picked: {},
          isOffline: false,
          phone: 'on',
          onChange: (which, isOn) => setSaved((before) => ({ ...before, [which]: isOn })),
          onAllow: noop,
          onOpenSettings: noop,
        }),
        buildWatchingSection(t, {
          kind: 'known',
          isOn: isRemembering,
          hasDetail: false,
          isOffline: false,
          picked: null,
          isClearing: false,
          onChange: setRemembering,
          onClear: noop,
        }),
        buildRailLinkSection(t, noop),
      ],
    };
  }, [t, isAlbumOn, isRemembering, saved]);
  return <MoreForm model={model} />;
}

const stories: StoryModule = {
  title: 'Settings / Videos, without the library',
  stories: { all: { name: 'What stays', layout: 'fullscreen', render: () => <Page /> } },
};
export default stories;
