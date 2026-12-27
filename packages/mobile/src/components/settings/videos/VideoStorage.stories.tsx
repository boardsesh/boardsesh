import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ComponentStory, StoryModule } from '../../../dev/stories/types';
import type { PersonalSync } from '../../../lib/attempts/personal-sync';
import type { Archive } from '../../../lib/attempts/use-archive';
import { MoreForm } from '../../MoreForm';
import { buildVideoStorage, climbsWithSize, type StoredClimb, type VideoStorageState } from './storage-sections';
import { usePersonalStorage } from './use-personal-storage';

const noop = () => {};
const NAMES = [
  'Proud Mary',
  'Fender Bender',
  'Slab Happy',
  'Purple Rain',
  'The Nemesis',
  'Moon Landing',
  'Undercling City',
];
/** The first is a big one, and the later ones are smaller and smaller. The last few are only in the cloud. */
const climbsOf = (many: number): StoredClimb[] =>
  Array.from({ length: many }, (_, at) => ({
    boardName: 'kilter',
    climbUuid: `climb-${at}`,
    climbName: at < NAMES.length ? NAMES[at] : `${NAMES[at % NAMES.length]} ${at}`,
    count: (at % 6) + 1,
    localBytes: at < many - 4 ? Math.round(1_400_000_000 / (at + 1)) : 0,
    cloudBytes: at % 3 === 0 || at >= many - 4 ? Math.round(900_000_000 / (at + 1)) : 0,
  }));

type Status = PersonalSync['status'];
const archiveWith = (status: Status) =>
  ({
    current: () => true,
    sync: {
      status,
      enabled: status !== 'off',
      connect: async () => {},
      retry: async () => {},
      disconnect: async () => {},
    },
  }) as unknown as Archive;

type Scene = {
  climbs?: number;
  sync?: Status;
  isICloud?: boolean;
  library?: Extract<VideoStorageState['library'], { kind: 'reading' | 'failed' }>;
  isLibraryHere?: boolean;
  comparisons?: number;
};

/** Settings › Videos › Storage as `VideoStorageScreen` puts it together. Nothing opens and nothing is deleted. */
function Page({ climbs = 0, sync = 'off', isICloud = true, library, isLibraryHere = true, comparisons = 0 }: Scene) {
  const { t } = useTranslation('common');
  const [archive] = useState(() => (isLibraryHere ? archiveWith(sync) : null));
  const [listed, setListed] = useState(20);
  const personal = usePersonalStorage(archive, sync !== 'off' && climbs > 0 ? 400_000_000 : 0);
  const model = useMemo(() => {
    const all = climbsWithSize(climbsOf(climbs));
    const sum = (field: 'localBytes' | 'cloudBytes') => all.reduce((bytes, climb) => bytes + climb[field], 0);
    const toSort = climbs > 0 ? { count: 3, bytes: 310_000_000 } : { count: 0, bytes: 0 };
    const compared = comparisons * 64_000_000;
    return buildVideoStorage(t, {
      bytes: library ? null : sum('localBytes') + toSort.bytes + compared,
      isICloud,
      library: isLibraryHere
        ? (library ?? {
            kind: 'known',
            climbs: all,
            listed,
            onShowMore: () => setListed((already) => already + 20),
            onOpen: noop,
            cloudBytes: sync === 'off' ? null : sum('cloudBytes'),
            toSort: { ...toSort, onOpen: noop },
          })
        : null,
      personal,
      isPersonalFirst: sync === 'failed' || sync === 'permission',
      compared: { count: comparisons, bytes: compared, isDeleting: false, onDeleteAll: noop },
    });
  }, [t, climbs, sync, isICloud, library, isLibraryHere, comparisons, listed, personal]);
  return <MoreForm model={model} />;
}

const page = (name: string, scene: Scene): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => <Page {...scene} />,
});

const stories: StoryModule = {
  title: 'Settings / Videos, storage',
  stories: {
    many: page('Videos of 300 climbs', { climbs: 300, sync: 'current', comparisons: 9 }),
    empty: page('Nothing takes up space', {}),
    syncFailed: page('Personal storage with an error', { climbs: 5, sync: 'failed', comparisons: 2 }),
    accessLost: page('Personal storage lost its folder', { climbs: 5, sync: 'permission', isICloud: false }),
    reading: page('Still reading', { library: { kind: 'reading' } }),
    failed: page('Could not read the videos', { library: { kind: 'failed', onRetry: noop }, comparisons: 2 }),
    comparisonsOnly: page('Only comparisons', { isLibraryHere: false, comparisons: 5 }),
  },
};
export default stories;
