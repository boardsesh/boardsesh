import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { resetNative } from '../../video-post/__tests__/fake-native';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';
import { useSortingSource } from '../use-sorting-source';

// A bare page around the video of one that waits to be sorted: what it says, its button and what it would play.
// The phone and its library are stand-ins. Import this before anything of the app.

const hoisted = vi.hoisted(() => ({
  network: { type: 'wifi', details: null } as { type: string; details: null },
  asked: [] as { title: string }[],
  /** What they say to the next questions, or will say. Without one, yes. */
  answers: [] as (boolean | Promise<boolean>)[],
}));
/** What the tests set on the phone and read back from it. */
export const phone = hoisted;

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: async () => hoisted.network,
    refresh: async () => hoisted.network,
    addEventListener: (hear: (network: object) => void) => {
      hear(hoisted.network);
      return () => {};
    },
  },
}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/dialog-provider', () => {
  const confirm = async (question: { title: string }) => {
    hoisted.asked.push(question);
    return hoisted.answers.shift() ?? true;
  };
  return { useConfirm: () => confirm };
});
vi.mock('../../attempts/use-attempt-picture', () => ({ useAttemptPicture: () => ({ source: null, key: 'still' }) }));
vi.mock('../../attempts/use-photo-access', () => {
  const access = { access: 'all', refresh: async () => 'all' };
  return { usePhotoAccess: () => access };
});
vi.mock('../../attempts/find-videos', () => ({ askForPhotos: async () => 'all', findVideo: async () => 'done' }));

export const settled = () => act(async () => {});
export const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};

export const clipOf = (id: string, patch: Partial<ReviewClip> = {}): ReviewClip => ({
  id,
  addedAt: 1,
  filmedMs: null,
  durationMs: 20_000,
  bytes: 1000,
  width: 720,
  height: 1280,
  project: null,
  outcome: null,
  ...patch,
});

/** The files of these ids are here. `asked` is what was opened from the phone's library. */
function fakeArchive() {
  const { asked, openVideo } = fakeOpenings();
  const current = vi.fn(() => true);
  const uri = vi.fn((id: string): string | null => `file:///${id}.mp4`);
  return { archive: { owner: 'me', current, uri, openVideo } as unknown as Archive, asked, current, uri };
}
export let phoneLibrary: ReturnType<typeof fakeArchive>;

/** Before each test. */
export function startSorting() {
  resetNative();
  vi.clearAllMocks();
  Object.assign(phone, { network: { type: 'wifi', details: null }, asked: [], answers: [] });
  phoneLibrary = fakeArchive();
}

function Page({ clip, focused }: { clip: ReviewClip; focused: boolean }) {
  const { watchable, notice } = useSortingSource(phoneLibrary.archive, clip, { isWanted: focused, kept: null });
  if (notice && notice !== 'loading') {
    return (
      <>
        <p>{notice.words}</p>
        {notice.tryAgain ? <button onClick={notice.tryAgain}>{notice.action ?? 'Try again'}</button> : null}
      </>
    );
  }
  return <p data-testid="source">{String(watchable?.source ?? '')}</p>;
}

export const playing = () => screen.queryByTestId('source')?.textContent ?? '';

/** Answers with a way to show it again with something else. */
export async function show(clip = clipOf('one')) {
  const view = render(<Page clip={clip} focused />);
  await settled();
  return async ({ focused = true, next = clip }: { focused?: boolean; next?: ReviewClip }) => {
    view.rerender(<Page clip={next} focused={focused} />);
    await settled();
  };
}
