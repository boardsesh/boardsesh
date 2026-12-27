// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { phone, startOver } from './sorting-harness';

// The story app has no archive of its own, so what a story hands over is read by the real picture and the real queue.
vi.doUnmock('../../attempts/use-attempt-picture');
vi.doMock('../../../dev/stories/use-story-photos', () => {
  const photos = ['one.jpg', 'two.jpg', 'three.jpg'];
  return { useStoryPhotos: () => photos };
});
vi.doMock('expo-image', () => ({
  Image: function Picture({ onDisplay }: { onDisplay?: () => void }) {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => onDisplay?.(), []);
    return <i data-testid={onDisplay ? 'footage' : 'still'} />;
  },
}));
vi.doMock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, m3: {} }),
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
const { default: stories } = await import('../SortingPlayer.stories');

afterEach(() => {
  cleanup();
  startOver();
});

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
async function draw(name: string) {
  const onReady = vi.fn();
  const onError = vi.fn();
  render(<>{stories.stories[name].render({ onReady, onError })}</>);
  await settle();
  expect(onError).not.toHaveBeenCalled();
  expect(onReady).toHaveBeenCalled();
  return document.body.textContent;
}

it.each(Object.keys(stories.stories))('%s draws without an account and says when it is ready', async (name) => {
  expect(await draw(name)).not.toBe('');
});

it.each([
  ['cloud', 'This video is in iCloud.Get it now', 0],
  ['cloudComing', 'Getting it from iCloud · 42%Cancel', 0],
  ['cloudAsks', 'This video is in iCloud.Get it now', 1],
])('%s shows "%s" over its picture', async (name, words, questions) => {
  expect(await draw(name)).toContain(words);
  expect(screen.getAllByTestId('still').length).toBeGreaterThan(0);
  expect(screen.queryByTestId('footage')).toBeNull();
  expect(phone.asked).toHaveLength(questions);
});

it('plays the one that came in', async () => {
  expect(await draw('cloudArrived')).not.toContain('iCloud');
  expect(screen.getByTestId('footage')).toBeTruthy();
});
