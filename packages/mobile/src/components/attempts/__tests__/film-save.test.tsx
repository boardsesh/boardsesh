// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';

type Container = { children?: ReactNode };
type Action = { label?: string; onPress: () => void; disabled?: boolean };
const phone = vi.hoisted(() => ({
  library: { access: vi.fn(), ask: vi.fn() },
  notice: vi.fn(),
  mayLink: true as boolean | undefined,
}));
vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: () => {} },
  View: ({ children }: Container) => <div>{children}</div>,
  ScrollView: ({ children }: Container) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
  // The colours are read while the files load, and those of iOS need more of React Native.
  Platform: { OS: 'android', Version: 36, select: (options: { default?: unknown }) => options.default },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, values?: { count: number }) => (values ? `${key} ${values.count}` : key) };
  return { useTranslation: () => words };
});
vi.mock('../../../../modules/video-intake/src/library', () => ({ videoLibrary: phone.library }));
vi.mock('../../../providers/theme-provider', () => ({ AlwaysDark: ({ children }: Container) => <>{children}</> }));
vi.mock('../../ReadableColumn', () => ({ ReadableColumn: ({ children }: Container) => <div>{children}</div> }));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <p>{children}</p> }));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ leading, trailing }: { leading: Action; trailing?: Action }) => (
    <>
      <button onClick={leading.onPress} disabled={leading.disabled}>
        close
      </button>
      <button onClick={trailing?.onPress} disabled={trailing?.disabled}>
        {trailing?.label}
      </button>
    </>
  ),
}));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlag: () => phone.mayLink }));
import { FilmGate } from '../FilmGate';
import { useFilmSave } from '../use-film-save';

const films = { countWaiting: vi.fn(), send: vi.fn(), keepHere: vi.fn(), takeRefused: vi.fn() };
const current = vi.fn(() => true);
const archive = { films, current } as unknown as Archive;
const intro = 'filmed.introTitle';
const working = { current: false };

function Attempts({ isAway, startsPlaying = false }: { isAway: boolean; startsPlaying?: boolean }) {
  const { isAsking, answer } = useFilmSave(archive, { isAway, startsPlaying, working, setNotice: phone.notice });
  return isAsking ? <FilmGate onAnswer={answer} /> : <p>attempts</p>;
}
/** From the camera back to the attempts. */
async function film() {
  const page = render(<Attempts isAway />);
  await act(async () => page.rerender(<Attempts isAway={false} />));
  return page;
}
beforeEach(() => {
  vi.resetAllMocks();
  current.mockReturnValue(true);
  phone.library.access.mockResolvedValue('all');
  films.countWaiting.mockResolvedValue(2);
  films.takeRefused.mockResolvedValue(0);
  phone.mayLink = true;
  working.current = false;
});
afterEach(cleanup);

it('sends them once the camera is closed, and says nothing when all went well', async () => {
  const page = render(<Attempts isAway />);
  await act(async () => {});
  expect(films.send).not.toHaveBeenCalled();
  await act(async () => page.rerender(<Attempts isAway={false} />));
  expect(films.send).toHaveBeenCalledOnce();
  expect(screen.queryByText(intro)).toBeNull();
  expect(phone.notice).not.toHaveBeenCalled();
});

it('asks nothing when nothing was filmed for their photos', async () => {
  films.countWaiting.mockResolvedValue(0);
  phone.library.access.mockResolvedValue('unasked');
  await film();
  expect(screen.queryByText(intro)).toBeNull();
  expect(phone.library.ask).not.toHaveBeenCalled();
});

it('explains it before the phone asks for the first time, and saves after the answer', async () => {
  phone.library.access.mockResolvedValue('unasked');
  await film();
  expect(screen.getByText(intro)).toBeTruthy();
  expect(phone.library.ask).not.toHaveBeenCalled();
  expect(films.send).not.toHaveBeenCalled();
  phone.library.access.mockResolvedValue('limited');
  const asked = Promise.withResolvers<void>();
  phone.library.ask.mockReturnValue(asked.promise);
  fireEvent.click(screen.getByText('linked.continue'));
  fireEvent.click(screen.getByText('linked.continue'));
  // Never what they gave us for another reason.
  expect(phone.library.ask).toHaveBeenCalledExactlyOnceWith({ readChosen: false });
  expect((screen.getByText('close') as HTMLButtonElement).disabled).toBe(true);
  await act(async () => asked.resolve());
  expect(films.send).toHaveBeenCalledOnce();
  expect(screen.getByText('attempts')).toBeTruthy();
});

it('keeps them in Boardsesh when they close it, and says so', async () => {
  phone.library.access.mockResolvedValue('unasked');
  films.takeRefused.mockResolvedValue(2);
  await film();
  await act(async () => fireEvent.click(screen.getByText('close')));
  expect(phone.library.ask).not.toHaveBeenCalled();
  expect(films.keepHere).toHaveBeenCalledOnce();
  expect(phone.notice).toHaveBeenCalledExactlyOnceWith('filmed.keptOff 2');
  expect(screen.getByText('attempts')).toBeTruthy();
});

it.each([
  ['denied', 'filmed.keptOff 1'],
  ['all', 'filmed.kept 1'],
])('says why one stays in Boardsesh when access is %s', async (access, words) => {
  phone.library.access.mockResolvedValue(access);
  films.takeRefused.mockResolvedValue(1);
  await film();
  await waitFor(() => expect(phone.notice).toHaveBeenCalledExactlyOnceWith(words));
});

it('goes back to the attempts when the phone could not ask, and they wait', async () => {
  phone.library.access.mockResolvedValue('unasked');
  phone.library.ask.mockRejectedValue(new Error('busy'));
  await film();
  await act(async () => fireEvent.click(screen.getByText('linked.continue')));
  expect(screen.getByText('attempts')).toBeTruthy();
  expect(films.keepHere).not.toHaveBeenCalled();
  expect(films.send).not.toHaveBeenCalled();
});

it('tells nobody else after the account changed', async () => {
  films.send.mockImplementation(async () => {
    current.mockReturnValue(false);
  });
  await film();
  expect(phone.notice).not.toHaveBeenCalled();
});

it('says it when they open their attempts, for what stayed while nobody was looking', async () => {
  films.takeRefused.mockResolvedValue(1);
  await act(async () => void render(<Attempts isAway={false} />));
  expect(films.send).toHaveBeenCalledOnce();
  expect(phone.notice).toHaveBeenCalledExactlyOnceWith('filmed.kept 1');
});

it('asks when they open their attempts, for a film from before the app ended', async () => {
  phone.library.access.mockResolvedValue('unasked');
  await act(async () => void render(<Attempts isAway={false} />));
  expect(screen.getByText(intro)).toBeTruthy();
});

it('leaves a video that is playing alone, until the camera was open', async () => {
  phone.library.access.mockResolvedValue('unasked');
  const page = render(<Attempts isAway={false} startsPlaying />);
  await act(async () => {});
  expect(phone.library.access).not.toHaveBeenCalled();
  await act(async () => page.rerender(<Attempts isAway startsPlaying />));
  await act(async () => page.rerender(<Attempts isAway={false} startsPlaying />));
  expect(screen.getByText(intro)).toBeTruthy();
});

it('never comes over a camera that was opened meanwhile', async () => {
  const waiting = Promise.withResolvers<number>();
  phone.library.access.mockResolvedValue('unasked');
  films.countWaiting.mockReturnValue(waiting.promise);
  const page = render(<Attempts isAway={false} />);
  await act(async () => page.rerender(<Attempts isAway />));
  await act(async () => waiting.resolve(1));
  expect(screen.queryByText(intro)).toBeNull();
});

it.each(['close', 'answer'])('keeps what there is to tell when the screen goes first: %s', async (during) => {
  phone.library.access.mockResolvedValue(during === 'answer' ? 'unasked' : 'all');
  const sent = Promise.withResolvers<void>();
  films.send.mockReturnValue(sent.promise);
  const page = await film();
  if (during === 'answer') {
    await act(async () => fireEvent.click(screen.getByText('linked.continue')));
  }
  page.unmount();
  await act(async () => sent.resolve());
  expect(films.send).toHaveBeenCalledOnce();
  expect(films.takeRefused).not.toHaveBeenCalled();
});

it.each([false, undefined])('does nothing without links: %s', async (mayLink) => {
  phone.mayLink = mayLink;
  await film();
  expect(films.send).not.toHaveBeenCalled();
  expect(phone.library.access).not.toHaveBeenCalled();
});

it('keeps what there is to tell while they are on another screen, and says it once they are back', async () => {
  phone.library.access.mockResolvedValue('unasked');
  const sent = Promise.withResolvers<void>();
  films.send.mockReturnValueOnce(sent.promise);
  const page = await film();
  phone.library.access.mockResolvedValue('all');
  films.takeRefused.mockResolvedValue(1);
  await act(async () => fireEvent.click(screen.getByText('linked.continue')));
  await act(async () => page.rerender(<Attempts isAway />));
  await act(async () => sent.resolve());
  expect(films.takeRefused).not.toHaveBeenCalled();
  await act(async () => page.rerender(<Attempts isAway={false} />));
  expect(phone.notice).toHaveBeenCalledExactlyOnceWith('filmed.kept 1');
});

it('leaves the notice to an import that is running, and says it the next time', async () => {
  films.takeRefused.mockResolvedValue(1);
  working.current = true;
  const page = await film();
  expect(films.send).toHaveBeenCalledOnce();
  expect(films.takeRefused).not.toHaveBeenCalled();
  working.current = false;
  page.unmount();
  await film();
  expect(phone.notice).toHaveBeenCalledExactlyOnceWith('filmed.kept 1');
});
