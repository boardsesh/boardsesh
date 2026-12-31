// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Climb, SessionDetailTick } from '@boardsesh/shared-schema';

const asked = vi.hoisted(() => ({ options: [] as unknown[] }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: () => 'V3', formatGradeByDifficultyId: () => 'V3' }),
}));
vi.mock('../../../../lib/climb-later/climb-later-session', () => ({
  isClimbLaterViewer: (climberId: string) => climberId === 'me',
}));
vi.mock('../../../../lib/format-relative-time', () => ({ formatRelativeTime: () => 'now' }));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../../lib/is-multi-frame-climb', () => ({ isMultiFrameClimb: () => false }));
vi.mock('../../../../lib/playlists/board-details-for-playlist', () => ({
  renderBoardToPlaylistConfig: () => ({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: [1, 20] }),
}));
vi.mock('../../../../lib/tick-to-climb', () => ({
  tickToClimb: ({ climbUuid }: Climb & { climbUuid: string }) => ({ uuid: climbUuid }),
}));
vi.mock('../../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({
    getClimbActions: (_climb: unknown, _board: unknown, options: unknown) => asked.options.push(options),
  }),
}));
vi.mock('../../../climb-actions/ClimbActionsPressable', () => ({ ClimbActionsPressable: () => null }));
vi.mock('../../../ClimbListItemContent', () => ({ ClimbListItemContent: () => null }));
vi.mock('../../../session/SessionHistoryRowView', () => ({ SessionHistoryRowView: () => null }));
vi.mock('react-native', () => ({ StyleSheet: { create: (styles: unknown) => styles } }));
vi.mock('../../../../hooks/use-display-grade', () => ({ useBoardseshGradesActive: () => true }));

import { SessionHistoryRow } from '../SessionHistoryRow';

const show = (userId: string) => {
  const tick = { uuid: 'log-1', userId, climbUuid: 'abc', boardType: 'kilter', layoutId: 1, angle: 40 };
  render(<SessionHistoryRow tick={tick as SessionDetailTick} status="send" onPress={() => {}} />);
};

beforeEach(() => {
  asked.options = [];
});

it('hands over its log, so a video posted from here goes on it', () => {
  show('me');
  expect(asked.options).toEqual([{ logUuids: ['log-1'] }]);
});

it('hands over nothing for the log of somebody else in the session', () => {
  show('kim');
  expect(asked.options).toEqual([undefined]);
});
