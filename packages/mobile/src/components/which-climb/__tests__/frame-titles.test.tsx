// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SharedRef } from 'expo-modules-core/types';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LitHoldTarget } from '../../../lib/which-climb/lit-targets';
import { FrameTitles, TitleResults, useScreenshotAction } from '../FrameTitles';
import { useFrameTitle, type Caption, type Named } from '../frame-title-context';

const app = vi.hoisted(() => ({
  available: true,
  read: vi.fn(),
  search: vi.fn(),
  pick: vi.fn(),
}));
vi.mock('../../../lib/which-climb/title-reader', () => ({ titleReader: () => (app.available ? app.read : undefined) }));
vi.mock('../../../lib/which-climb/screenshot-title', () => ({ pickWords: app.pick }));
vi.mock('../../../lib/which-climb/lit-holds', () => ({ searchFrameTitle: app.search }));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);

const source = { key: 'first', uri: 'file:///clip.mov' };
const config = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const target = { generation: 1, rows: null, board: { config } } as LitHoldTarget;
const photo = {} as SharedRef<'image'>;
const row = (uuid: string, isMirror = false) =>
  ({ kind: 'climb', key: uuid, climb: { uuid }, board: { isMirror } }) as Named;
let current: Caption | null;
function Content({ rows }: { rows: Named[] }) {
  current = useFrameTitle();
  const action = useScreenshotAction();
  return (
    <>
      {action && (
        <button onClick={action.onPress} disabled={action.busy}>
          {action.label}
        </button>
      )}
      <TitleResults
        rows={rows}
        renderRow={(item) => (
          <p>
            {item.climb.uuid}
            {item.board.isMirror ? ' mirrored' : ''}
          </p>
        )}
      />
    </>
  );
}
function view(wall = target, rows: Named[] = [], video = source) {
  return (
    <FrameTitles input={{ source: video, target: wall }} renderClimb={(item) => <p>{item.key}</p>}>
      <Content rows={rows} />
    </FrameTitles>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  app.available = true;
  app.read.mockResolvedValue(['opening']);
  app.search.mockImplementation(async (_target, lines: string[]) => (lines.length ? row(lines[0]) : null));
});
afterEach(cleanup);

it('promotes the matching light result once and preserves its direction', async () => {
  render(view(target, [row('second'), row('opening', true)]));
  await act(async () => current!.inspect(photo));
  expect(screen.getByText('Name in video')).toBeTruthy();
  expect(screen.getAllByRole('paragraph').map((item) => item.textContent)).toEqual(['opening mirrored', 'second']);
});

it('keeps video recognition through a cancelled or unsuccessful screenshot pick', async () => {
  const work = Promise.withResolvers<string[]>();
  app.read.mockReturnValue(work.promise);
  app.pick.mockResolvedValueOnce(null).mockResolvedValueOnce([]);
  render(view());
  const inspection = current!.inspect(photo);
  fireEvent.click(screen.getByText('Read screenshot'));
  await screen.findByText('Read screenshot');
  await act(async () => {
    work.resolve(['opening']);
    await inspection;
  });
  expect(screen.getByText('opening')).toBeTruthy();
  fireEvent.click(screen.getByText('Read screenshot'));
  await screen.findByText('No matching climb name in this screenshot.');
  expect(screen.getByText('opening')).toBeTruthy();
});

it('keeps a successful screenshot ahead of late OCR when another board finishes downloading', async () => {
  const work = Promise.withResolvers<string[]>();
  app.read.mockReturnValue(work.promise);
  app.pick.mockResolvedValue(['chosen']);
  const editor = render(view());
  const inspection = current!.inspect(photo);
  fireEvent.click(screen.getByText('Read screenshot'));
  editor.rerender(view({ ...target }));
  await screen.findByText('Name in screenshot');
  await act(async () => {
    work.resolve(['late']);
    await inspection;
  });
  expect(screen.getByText('chosen')).toBeTruthy();
  expect(screen.queryByText('late')).toBeNull();
  editor.rerender(view(target, [], { ...source, key: 'second' }));
  expect(screen.queryByText('chosen')).toBeNull();
});

it.each(['edit', 'account', 'board', 'unmount'])('drops a late result after %s', async (reason) => {
  const work = Promise.withResolvers<Named>();
  app.search.mockReturnValue(work.promise);
  const editor = render(view());
  const inspection = current!.inspect(photo);
  await waitFor(() => expect(app.search).toHaveBeenCalledOnce());
  if (reason === 'unmount') {
    editor.unmount();
  } else if (reason === 'edit') {
    act(() => current!.clear());
  } else if (reason === 'account') {
    editor.rerender(view({ ...target, generation: 2 }));
  } else {
    editor.rerender(view({ ...target, board: { ...target.board, config: { ...target.board.config, sizeId: 5 } } }));
  }
  await act(async () => {
    work.resolve(row('late'));
    await inspection;
  });
  expect(screen.queryByText('late')).toBeNull();
});

it('offers only the existing light results on older binaries', () => {
  app.available = false;
  render(view(target, [row('lights')]));
  expect(screen.getByText('lights')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(current).toBeNull();
});
