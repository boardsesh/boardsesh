// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { CSSProperties, ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CheckVideo } from '../../../lib/attempts/check-questions/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { CheckDetour } from '../CheckDetours';
import type { Check, CheckDetour as Detour } from '../use-check';

type Styled = { children?: ReactNode; style?: CSSProperties[] };
vi.mock('react-native', () => ({
  View: ({ children, style }: Styled) => (
    <div data-testid="page" style={Object.assign({}, ...(style ?? []))}>
      {children}
    </div>
  ),
  StyleSheet: { create: (styles: unknown) => styles },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34 }) }));
vi.mock('react-i18next', () => {
  const words = { t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('../../attempts/ClimbOfRecordings', () => ({ ClimbOfRecordings: () => <p>climbs</p> }));
vi.mock('../../attempts/ReviewTurns', () => ({ ReviewTurns: () => <p>split</p> }));

afterEach(cleanup);

const video = { id: 'one', reading: { clip: {} }, previousClimb: null, turns: [] } as unknown as CheckVideo;
const check = {
  context: { matches: new Map(), logs: [], recent: [] },
  leaveDetour: vi.fn(),
  pickClimb: vi.fn(),
  splitDone: vi.fn(),
} as unknown as Check;

function show(is: 'climbs' | 'split') {
  const detour = { is, card: { videoIds: ['one'] } } as unknown as Detour;
  render(
    <CheckDetour archive={{} as Archive} check={check} detour={detour} videos={new Map([['one', video]])} focused />,
  );
}

it('keeps the bar of the climb picker under the status bar', () => {
  show('climbs');

  expect(screen.getByText('climbs')).toBeTruthy();
  expect(screen.getByTestId('page').style.paddingTop).toBe('59px');
});

it('leaves the page of the split alone, which makes room by itself', () => {
  show('split');

  expect(screen.getByText('split')).toBeTruthy();
  expect(screen.queryByTestId('page')).toBeNull();
});
