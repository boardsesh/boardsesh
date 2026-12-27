// @vitest-environment jsdom
import '../../video-player/__tests__/player-harness';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { styleOf } from '../../video-post/__tests__/fake-native';

vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, m3: {} }),
}));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);

import { useIdlePlayback } from '../../video-player/use-idle-playback';
import { PrivatePlayerView, type SortingPlayer } from '../PrivatePlayerView';

const noop = () => {};
const OPENING = { at: 7, rate: 1 };
const onAnswer = vi.fn();
const SORTING: SortingPlayer = { step: { index: 4, total: 16 }, answer: null, guess: 'send', onAnswer, onUndo: noop };

function Player({ isSorting }: { isSorting: boolean }) {
  const idle = useIdlePlayback(13, OPENING);
  return (
    <PrivatePlayerView
      climb={null}
      line="Logged at 9:15 PM"
      size={{ width: 1080, height: 1920 }}
      playback={{ ...idle, ready: true, view: { ...idle.view, phase: 'paused' } }}
      sound={{ isOn: false, onToggle: noop }}
      menu={[]}
      sorting={isSorting ? SORTING : null}
      onPost={null}
      onClimb={noop}
      onClose={noop}
    >
      {null}
    </PrivatePlayerView>
  );
}

const names = () => {
  let box: HTMLElement | null = screen.getByText('Logged at 9:15 PM');
  while (box && styleOf(box).bottom === undefined) {
    box = box.parentElement;
  }
  return Number(styleOf(box).bottom);
};
const controls = () => Number(styleOf(screen.getByTestId('study-controls')).top);

afterEach(cleanup);

describe('a private video', () => {
  it('has its two answers under the study row, and all of the page above them', () => {
    render(<Player isSorting={false} />);
    const [namesBefore, controlsBefore] = [names(), controls()];
    expect(screen.queryByTestId('page-under')).toBeNull();
    cleanup();
    render(<Player isSorting />);
    const { bottom, height, left } = styleOf(screen.getByTestId('page-under'));
    expect([bottom, left]).toEqual([34, 0]);
    // By as much as the answers take, and what the time under the line needs more than before.
    const up = controlsBefore - controls();
    expect(up - Number(height)).toBe(12);
    expect(names() - namesBefore).toBe(up);
    // The row is there with them, and both still work.
    expect(screen.getByRole('button', { name: 'Forward one frame' })).toBeDefined();
    fireEvent.click(screen.getByTestId('sort-try'));
    expect(onAnswer).toHaveBeenCalledWith('try');
  });

  it('has the sound in its bar, beside the way back', () => {
    render(<Player isSorting />);
    expect(screen.getByRole('button', { name: 'Turn sound on' })).toBeDefined();
    expect(screen.getByText('4 of 16')).toBeDefined();
  });
});
