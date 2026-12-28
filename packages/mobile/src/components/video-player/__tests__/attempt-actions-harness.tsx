import { useVideoPlayer } from 'expo-video';
import { useEffect, useState } from 'react';
import { vi } from 'vitest';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import type { ComparedWith } from '../../../lib/video-compare/comparison';
import type { PickedVideo } from '../../../lib/video-compare/new-comparison';
import { library } from './fake-library';

// What the ⋯ of a private attempt opens, and what it asks the library for. Everything with pictures out of a video
// makes a player here, as the real one does, so that a test can count them.

vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../hooks/use-local-climb-ticks', () => ({ useLocalClimbTicks: () => [] }));
vi.mock('../../../lib/attempts/move-attempts', () => ({
  moveAttempts: async (_archive: unknown, ids: readonly string[], to: AttemptProject) => {
    library.moved.push({ ids, to });
    await library.move?.();
    const { changes } = await import('./attempt-harness');
    changes(ids, to);
  },
}));
vi.mock('../../../lib/attempts/copies', () => ({
  copySizes: async () => ({ bytes: 5_000_000, inCloud: 0 }),
  keepCopy: async (_archive: unknown, id: string, waiting: Parameters<NonNullable<typeof library.copy>>[1]) => {
    await library.copy?.(id, waiting);
    const { changes } = await import('./attempt-harness');
    changes([id], { isKept: true, local: true });
  },
  dropCopy: async () => {},
}));
vi.mock('../../../lib/video-compare/keep-pair', () => ({
  keepPair: async ({ climb, picked, other }: NewPair) => {
    await library.pair?.();
    library.pairs.push({ climb: climb.uuid, videos: picked.map(({ attempt, uri }) => attempt?.id ?? uri), other });
    return { comparison: { id: 'pair-1', moves: [] }, restored: false };
  },
}));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  discardVideo: (uri: string) => void library.discarded.push(uri),
}));
vi.mock('../../video-compare/use-pick-try', () => ({
  usePickTry: () => async () => (await library.picks.shift()) ?? null,
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../attempts/AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: Attempt }) => <Still of={attempt.id} />,
}));
vi.mock('../../attempts/MoveAttempts', () => ({
  MoveAttempts: ({ clips, busy, onMove, onClose }: MoveProps) => (
    <div data-testid="which climb">
      {clips.map(({ id }) => (
        <Still key={id} of={id} />
      ))}
      <button disabled={busy} onClick={() => onMove(OTHER_CLIMB)}>
        The other climb
      </button>
      <button onClick={onClose}>Back from the climbs</button>
    </div>
  ),
}));
vi.mock('../../attempts/LogSend', () => ({
  LogSend: ({ onShown, onLogged, onClosed }: NewLogProps) => {
    const [isUp, setUp] = useState(false);
    useEffect(() => {
      void Promise.resolve(library.climb).then(() => setUp(true));
    }, []);
    useEffect(() => {
      if (isUp) {
        onShown();
      }
    }, [isUp]);
    const save = () => {
      onLogged('new-log');
      onClosed();
    };
    return isUp ? <button onClick={save}>Save the log</button> : null;
  },
}));
vi.mock('../../climb-videos/HostedVideoCard', () => ({
  HostedVideoCard: ({ video, onOpen }: { video: { id: string }; onOpen: (video: unknown) => void }) => (
    <button onClick={() => onOpen(video)}>{`Beta ${video.id}`}</button>
  ),
}));
vi.mock('../../climb-videos/use-climb-logs', () => ({
  useClimbLogs: () => ({ logs: library.logs, list: 'ready', askAgain: () => {} }),
}));
vi.mock('../../video-compare/use-compare-tries-on', () => ({ useCompareTriesOn: () => library.canCompare }));
vi.mock(
  '../../ActivityIndicator',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ActivityIndicator,
);
vi.mock(
  '../../InlineSheetError',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InlineSheetError,
);
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../ModalSheet', async () => (await import('./fake-sheets')).sheets.ModalSheet);
vi.mock('../../RadioGroup', async () => (await import('./fake-sheets')).sheets.RadioGroup);
vi.mock('../../SectionHeader', () => ({ SectionHeader: ({ title }: { title: string }) => <h3>{title}</h3> }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);

type NewPair = { climb: { uuid: string }; picked: PickedVideo[]; other: ComparedWith };
type NewLogProps = { onShown: () => void; onLogged: (uuid: string) => void; onClosed: () => void };
type MoveProps = {
  clips: readonly Attempt[];
  busy: boolean;
  onMove: (to: AttemptProject) => void;
  onClose: () => void;
};

export const OTHER_CLIMB: AttemptProject = {
  boardName: 'kilter',
  layoutId: 1,
  climbUuid: 'climb-2',
  climbName: 'The other one',
  angle: 45,
  isMirror: false,
  tickUuid: null,
  sessionId: null,
};

function Still({ of }: { of: string }) {
  useVideoPlayer(`still-${of}`, () => {});
  return <i data-testid={`still of ${of}`} />;
}
