import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ComponentStory, StoryModule } from '../../../dev/stories/types';
import { MoreForm } from '../../MoreForm';
import { buildAlbumSection } from './album-section';
import { buildVideosModel, type SavedPair } from './videos-model';
import { buildWatchingSection, type WatchingState } from './watching-section';

const noop = () => {};
const PAIRS: SavedPair[] = [
  { id: 'one', climbName: 'Proud Mary', climbLine: 'V5 · 40°', other: '@samclimbs', moves: 3, playable: true },
  { id: 'two', climbName: 'Fender Bender', climbLine: 'V4 · 45°', other: null, moves: 0, playable: false },
];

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

function AlbumPage({ isPaused = false }: { isPaused?: boolean }) {
  const { t } = useTranslation('common');
  const [isOn, setIsOn] = useState(true);
  const album = {
    isOn,
    trouble: isPaused ? ('paused' as const) : null,
    busy: false,
    onChange: setIsOn,
    onOpenSettings: noop,
  };
  return <MoreForm model={{ sections: [buildAlbumSection(t, album)] }} />;
}

/** Settings › Videos as `VideosSettingsScreen` puts it together, without the editor's own rows. */
function Page({ watching, isWatcherOnly = false }: { watching: WatchingState; isWatcherOnly?: boolean }) {
  const { t } = useTranslation('common');
  const [isOn, setIsOn] = useState(watching.kind === 'known' && watching.isOn);
  const model = useMemo(() => {
    const { sections } = buildVideosModel({
      t,
      offer: isWatcherOnly ? null : { shown: true, compares: true, adds: true, onChange: noop },
      pairs: isWatcherOnly ? null : PAIRS,
      listed: PAIRS.length,
      onShowMore: noop,
      bytes: 80_000_000,
      deleting: false,
      onOpen: noop,
      onDeleteAll: noop,
    });
    const shown = watching.kind === 'known' ? { ...watching, isOn, onChange: setIsOn } : watching;
    return { sections: [buildWatchingSection(t, shown), ...sections] };
  }, [t, watching, isWatcherOnly, isOn]);
  return <MoreForm model={model} />;
}

const page = (name: string, watching: WatchingState, isWatcherOnly?: boolean): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => <Page watching={watching} isWatcherOnly={isWatcherOnly} />,
});

const stories: StoryModule = {
  title: 'Settings / Videos',
  stories: {
    on: page('Remembers what they watched', known()),
    onWithDetail: page('Remembers how they watched too', known({ hasDetail: true })),
    off: page('Remembers nothing', known({ isOn: false })),
    clearing: page('Clearing what they watched', known({ isClearing: true })),
    noSignal: page('No signal, last answer on the page', known({ isOffline: true })),
    loading: page('Asking whether it is on', { kind: 'loading' }),
    neverAnswered: page('No signal, never asked before', { kind: 'offline' }),
    failed: page('Could not ask', { kind: 'failed', onRetry: noop }),
    album: { name: 'An album in their photos', layout: 'fullscreen', render: () => <AlbumPage /> },
    albumPaused: { name: 'The album waits for access', layout: 'fullscreen', render: () => <AlbumPage isPaused /> },
    watcherOnly: page('A climber who can only watch', known(), true),
  },
};
export default stories;
