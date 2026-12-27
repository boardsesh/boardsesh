// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

// The stories draw the real row and the real list of the sheet with no account, no queue and no server.
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-image', () => ({
  Image: ({ onDisplay }: { onDisplay?: () => void }) => {
    useEffect(() => onDisplay?.(), [onDisplay]);
    return null;
  },
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../dev/stories/use-story-photos', () => {
  const photos = ['one', 'two', 'three'];
  return { useStoryPhotos: () => photos };
});
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: () => {} }));
vi.mock('../../../lib/auth-store', () => ({ isAuthCredentialGenerationCurrent: () => true }));
vi.mock('../../../lib/climb-videos/video-lists', () => ({ refreshVideoLists: () => {} }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({ deleteClimbVideo: async () => true }));
vi.mock('../../../lib/video-post/use-posting-now', () => ({ usePostingNow: () => null }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ videoPostActions: {} }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => async () => false }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, surfaces: { grouped: {} } }),
}));
vi.mock('../../climb-videos/LogVideoPicture', () => ({ PosterCard: () => null }));
vi.mock('../../board-discovery/OfflineDownloadProgressBar', () => ({ OfflineDownloadProgressBar: () => <progress /> }));
vi.mock('../../InsetGroupedCell', () => ({
  InsetGroupedCell: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  insetGroupedPosition: () => 'only',
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ title, subtitle }: { title: string; subtitle: ReactNode }) => (
    <p>
      {title}
      {subtitle}
    </p>
  ),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);
vi.mock('../../video-player/use-change-log', () => ({ useChangeLog: () => ({}) }));
vi.mock('../../TextAction', () => ({ TextAction: ({ label }: { label: string }) => <button>{label}</button> }));

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import module from '../Posting.stories';

const registry = buildStoryRegistry([{ path: 'video-post/Posting.stories.tsx', module }]);
afterEach(cleanup);

it.each<[string, string, string[]]>([
  ['row-uploading', 'Posting your video', []],
  ['row-getting', 'Keep Boardsesh open until it’s uploading.', []],
  ['row-getting-several', 'Getting 2 of 5 ready', []],
  ['row-several', 'Posting 2 of 3', []],
  ['row-asks', 'Use mobile data?', []],
  ['row-wifi', 'Waiting for Wi-Fi', []],
  ['row-no-signal', 'Waiting for signal', []],
  ['row-failed', '1 didn’t go up', []],
  ['row-mixed', '1 didn’t go up', []],
  ['tab-dot', 'Posting your video', []],
  ['tab-dot-failed', '1 didn’t go up', []],
  ['sheet-uploading', 'Uploading, 43%.', ['Stop posting']],
  ['sheet-several', 'Keep Boardsesh open until it’s uploading.', ['Stop posting', 'Stop posting', 'Stop posting']],
  ['sheet-no-log', 'Only you: your log didn’t save', ['Change log']],
  ['sheet-asks', 'Use 44 MB of mobile data?', ['Stop posting', 'Wait for Wi-Fi', 'Post now']],
  ['sheet-wifi', 'Wi-Fi', ['Stop posting', 'Post now']],
  ['sheet-no-signal', 'signal', ['Stop posting']],
  ['sheet-failed', 'Left Hand First', ['Remove this video', 'Try again']],
  ['sheet-mixed', 'Left Hand First', ['Stop posting', 'Remove this video']],
])('%s shows "%s" and can do %j', (key, words, actions) => {
  const [onReady, onError] = [vi.fn(), vi.fn()];
  const { story } = registry.find(({ id }) => id === `posting--${key}`) ?? {};
  render(<>{story?.render({ onReady, onError })}</>);
  expect(document.body.textContent).toContain(words);
  expect(screen.queryAllByRole('button').map((button) => button.textContent)).toEqual(actions);
  expect([onReady.mock.calls.length > 0, onError.mock.calls.length]).toEqual([key.startsWith('sheet'), 0]);
});

it('has a story for each of them here', () => expect(registry).toHaveLength(19));
