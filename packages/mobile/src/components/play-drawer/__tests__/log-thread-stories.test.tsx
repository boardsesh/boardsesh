// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { has, settled } from '../../video-comments/__tests__/comments-harness';

vi.mock('../../Sheet', async () => {
  const { useEffect } = await import('react');
  type SheetProps = { children?: ReactNode; footer?: ReactNode; onPresented?: () => void; ref?: { current: unknown } };
  return {
    Sheet: ({ children, footer, onPresented, ref }: SheetProps) => {
      useEffect(() => {
        if (ref) {
          ref.current = { sheetId: 'thread' };
        }
        onPresented?.();
      }, [onPresented, ref]);
      return (
        <div>
          {children}
          {footer}
        </div>
      );
    },
  };
});
vi.mock('../../AccessibleBottomSheetTextInput', async () => ({
  AccessibleBottomSheetTextInput: (await import('../../AccessibleTextInput')).AccessibleTextInput,
}));
vi.mock('../climbers/LogThreadLead', () => ({ LogThreadLead: () => <i data-testid="log" />, THREAD_PICTURE: {} }));
vi.mock('../climbers/use-log-words', () => ({ useLogWords: () => ({}) }));
vi.mock('../../../dev/stories/climber-log-fixtures', () => {
  const storyLog = (name: string) => ({ uuid: name, userId: name, climbedAt: '2026-12-20T10:00:00.000Z' });
  return {
    NOTED_LOGS: [storyLog('noted')],
    PLAIN_LOGS: [storyLog('plain')],
    STORY_ANGLE: 40,
    STORY_BOARD: 'kilter',
    STORY_GRADE_ID: 18,
    STORY_SUBTITLE: 'V4 · 40°',
    storyLog,
    StoryLogSocial: () => null,
  };
});
vi.mock('../../../dev/stories/StoryLogVideos', () => ({ StoryLogVideos: () => null }));
vi.mock('../../../dev/fixtures/log-videos', () => ({ LOG_VIDEOS: {} }));
vi.mock('../logbook/log-lines', () => ({ formatClimbSubtitle: () => '' }));
vi.mock('../../video-post/BeforeYouPostSheet', () => ({
  default: ({ nested, onPresented }: { nested: { parentSheetId: string }; onPresented: () => void }) => (
    <button onClick={onPresented}>{`rules over ${nested.parentSheetId}`}</button>
  ),
}));

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import logThread from '../LogThread.stories';

const registry = buildStoryRegistry([{ path: 'play-drawer/LogThread.stories.tsx', module: logThread }]);
const open = async (id: string) => {
  const story = registry.find((each) => each.id === `log-thread--${id}`)?.story;
  const onReady = vi.fn();
  render(<>{story?.render({ onReady, onError: vi.fn() })}</>);
  await settled();
  return onReady;
};
afterEach(cleanup);

describe('the stories of the comments on a log', () => {
  it.each(registry.map(({ id }) => id.replace('log-thread--', '')).filter((id) => id !== 'rules-first'))(
    '%s draws the log, and is ready for a picture',
    async (id) => {
      const onReady = await open(id);
      expect([screen.queryAllByTestId('log').length, onReady.mock.calls.length > 0]).toEqual([1, true]);
    },
  );

  it('has the replies open, Remove on their own log, and a way to sign in', async () => {
    await open('replies');
    expect(document.body.textContent).toContain('Low hips');
    cleanup();
    await open('own-log');
    expect(has('Remove from your log')).toBe(true);
    cleanup();
    await open('signed-out');
    expect([has(/sign in/i), has(/^Reply/)]).toEqual([true, false]);
  });

  it('has the rules over the thread, and waits for them', async () => {
    const onReady = await open('rules-first');
    expect(onReady).not.toHaveBeenCalled();
    act(() => screen.getByRole('button', { name: 'rules over thread' }).click());
    expect(onReady).toHaveBeenCalled();
  });
});
