import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ComponentStory, StoryModule } from '../../../dev/stories/types';
import type { VideoNoticeSettings } from '../../../lib/video-post/climb-video-notice-requests';
import { MoreForm } from '../../MoreForm';
import { buildAlbumLoading, buildAlbumSection, type AlbumTrouble } from './album-section';
import { buildVideosHome, type VideosHomeState } from './home-sections';
import type { PersonalTrouble } from './personal-status';
import type { WatchingState } from './watching-section';

const noop = () => {};

type Known = Extract<WatchingState, { kind: 'known' }>;
const known = (changes: Partial<Known> = {}): Known => ({
  kind: 'known',
  isOn: true,
  hasDetail: false,
  isOffline: false,
  picked: null,
  isClearing: false,
  onChange: noop,
  onClear: noop,
  ...changes,
});

type Scene = {
  watching?: WatchingState;
  trouble?: AlbumTrouble | null;
  storageTrouble?: PersonalTrouble | null;
  /** Somebody without a library, Compare tries or a video to post. */
  isWatcherOnly?: boolean;
  /** The first frames, before the phone and the server have said anything. */
  isOpening?: boolean;
};

/** Settings › Videos as `VideosSettingsScreen` puts it together. The switches move, and save nothing. */
function Page({
  watching = known(),
  trouble = null,
  storageTrouble = null,
  isWatcherOnly = false,
  isOpening = false,
}: Scene) {
  const { t } = useTranslation('common');
  const [isOn, setIsOn] = useState(watching.kind === 'known' && watching.isOn);
  const [isAlbumOn, setAlbumOn] = useState(true);
  const [isOffered, setOffered] = useState(true);
  const [saved, setSaved] = useState<VideoNoticeSettings>({ likes: true, comments: true, commentPushes: true });
  const model = useMemo(() => {
    const album = { isOn: isAlbumOn, trouble, busy: false, onChange: setAlbumOn, onOpenSettings: noop };
    const albumSection = isOpening ? buildAlbumLoading(t) : buildAlbumSection(t, album);
    const notices: VideosHomeState['notices'] = {
      saved,
      picked: {},
      isOffline: false,
      phone: 'on',
      onChange: (which, next) => setSaved((before) => ({ ...before, [which]: next })),
      onAllow: noop,
      onOpenSettings: noop,
    };
    return buildVideosHome(t, {
      library: isWatcherOnly ? null : { count: isOpening ? null : 1050, toSort: isOpening ? 0 : 3, onOpen: noop },
      storage: isWatcherOnly
        ? null
        : { bytes: isOpening ? null : 9_700_000_000, trouble: storageTrouble, onOpen: noop },
      album: isWatcherOnly ? null : albumSection,
      onOpenButtons: noop,
      offer: isWatcherOnly ? null : { shown: isOffered, compares: true, adds: true, onChange: setOffered },
      watching: watching.kind === 'known' ? { ...watching, isOn, onChange: setIsOn } : watching,
      notices: isOpening ? null : notices,
    });
  }, [t, watching, trouble, storageTrouble, isWatcherOnly, isOpening, isOn, isAlbumOn, isOffered, saved]);
  return <MoreForm model={model} />;
}

const page = (name: string, scene: Scene = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => <Page {...scene} />,
});

const stories: StoryModule = {
  title: 'Settings / Videos',
  stories: {
    on: page('The whole page'),
    opening: page('The first frames', { isOpening: true, watching: { kind: 'loading' } }),
    onWithDetail: page('Remembers how they watched too', { watching: known({ hasDetail: true }) }),
    off: page('Remembers nothing', { watching: known({ isOn: false }) }),
    clearing: page('Clearing what they watched', { watching: known({ isClearing: true }) }),
    noSignal: page('No signal, last answer on the page', { watching: known({ isOffline: true }) }),
    neverAnswered: page('No signal, never asked before', { watching: { kind: 'offline' } }),
    failed: page('Could not ask', { watching: { kind: 'failed', onRetry: noop } }),
    albumPaused: page('The album waits for access', { trouble: 'paused' }),
    storageTrouble: page('Personal storage lost its folder', { storageTrouble: 'permission' }),
    watcherOnly: page('A climber who can only watch', { isWatcherOnly: true }),
  },
};
export default stories;
