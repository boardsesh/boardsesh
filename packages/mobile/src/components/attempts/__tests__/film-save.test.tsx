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
}));
vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: () => {} },
  View: ({ children }: Container) => <div>{children}</div>,
  ScrollView: ({ children }: Container) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
  // The colours are read while the files load, and those of iOS need more of React Native.
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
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
import { FilmGate } from '../FilmGate';
import { useFilmSave } from '../use-film-save';

const films = { countWaiting: vi.fn(), send: vi.fn(), keepHere: vi.fn() };
const current = vi.fn(() => true);
const archive = { films, current } as unknown as Archive;
const intro = 'filmed.introTitle';

function Attempts({ isFilming }: { isFilming: boolean }) {
  const { isAsking, answer } = useFilmSave(archive, isFilming, phone.notice);
  return isAsking ? <FilmGate onAnswer={answer} /> : <p>attempts</p>;
}
/** From the camera back to the attempts. */
async function film() {
  const page = render(<Attempts isFilming />);
  await act(async () => page.rerender(<Attempts isFilming={false} />));
  return page;
}
beforeEach(() => {
  vi.resetAllMocks();
  current.mockReturnValue(true);
  phone.library.access.mockResolvedValue('all');
  films.countWaiting.mockResolvedValue(2);
  films.send.mockResolvedValue({ kept: 0 });
  films.keepHere.mockResolvedValue(2);
});
afterEach(cleanup);

it('sends them once the camera is closed, and says nothing when all went well', async () => {
  const page = render(<Attempts isFilming={false} />);
  await act(async () => page.rerender(<Attempts isFilming />));
  expect(films.countWaiting).not.toHaveBeenCalled();
  await act(async () => page.rerender(<Attempts isFilming={false} />));
  expect(films.send).toHaveBeenCalledOnce();
  expect(screen.queryByText(intro)).toBeNull();
  expect(phone.notice).not.toHaveBeenCalled();
});

it('asks nothing when nothing was filmed for their photos', async () => {
  films.countWaiting.mockResolvedValue(0);
  phone.library.access.mockResolvedValue('unasked');
  await film();
  expect(screen.queryByText(intro)).toBeNull();
  expect(films.send).not.toHaveBeenCalled();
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
  films.send.mockResolvedValue({ kept: 1 });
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
    return { kept: 1 };
  });
  await film();
  expect(phone.notice).not.toHaveBeenCalled();
});
