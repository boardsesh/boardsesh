// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { native, pressBack } from '../../video-post/__tests__/fake-native';
import { CAVE, GARAGE } from './logs-and-boards';
import { app, clip, done, evidence, leading, onChoose, onLeave, open, read, row } from './recording-screen';

function download(boardName: 'moonboard' | 'tension' | 'spray') {
  const config = {
    boardName,
    layoutId: boardName === 'tension' ? CAVE.layoutId : 4,
    sizeId: boardName === 'spray' ? 4 : 1,
    setIds: boardName === 'tension' ? CAVE.setIds : '1',
    angle: 40,
  };
  const board = { key: [boardName, config.layoutId, config.sizeId].join(':'), name: 'Downloaded', config };
  const geometry = {
    family: boardName === 'tension' ? ('aurora' as const) : boardName,
    boardWidth: 1,
    boardHeight: 1,
    edgeTop: 1,
    edgeBottom: 0,
    edgeLeft: 0,
    edgeRight: 1,
    holdTargets: [],
  };
  const common = { board, label: board.name, generation: 1, geometry };
  app.targets = [
    boardName === 'moonboard'
      ? { ...common, rows: 18, lattice: [], allowedIds: new Set([42, 78, 188]) }
      : { ...common, rows: null, wall: boardName === 'spray' ? { uuid: 'test', version: 1 } : undefined },
  ];
}

const edit = async () => {
  fireEvent.click(screen.getByText('Find it by its holds'));
  return screen.findByTestId('holds');
};

async function scan() {
  fireEvent.click(await screen.findByText('scan this frame'));
  await screen.findByText('recording on Downloaded at 0.42 with 4 corners');
  return row('Moonrise');
}

describe('matching lights from the same grid as manual holds', () => {
  it.each(['display', 'log'])('uses the %s to distinguish two sizes on the same layout', async (source) => {
    download('tension');
    const larger = { ...CAVE, uuid: 'larger', name: 'Other size', sizeId: 2 };
    const target = app.targets[0];
    app.targets = [
      ...app.targets,
      { ...target, board: { ...target.board, key: 'larger', config: { ...target.board.config, sizeId: 2 } } },
    ];
    app.walls = [
      { ...larger, boardId: 11 },
      { ...CAVE, boardId: 12 },
    ];
    const display = { ...evidence, tickAt: null, wallAt: clip.filmedMs };
    open({
      match:
        source === 'display'
          ? { suggested: display, candidates: [display], wallUuid: CAVE.uuid, displayed: [display.project] }
          : { suggested: null, candidates: [], dayLogs: [{ ...evidence, boardId: 12 }], loggedBoardIds: [12] },
    });
    const editor = await edit();
    expect(screen.getByText('recording on Cave of 2: nothing')).toBeTruthy();
    expect(editor.getAttribute('data-pair')).toBe('true');
    fireEvent.click(screen.getByText('choose first wall'));
    expect(screen.getByText('recording on Other size of 2: nothing')).toBeTruthy();
    expect(editor.getAttribute('data-pair')).toBe('false');
  });

  it('opens the wall lit at filming ahead of an earlier tick on another kit', async () => {
    app.walls = [{ ...CAVE, boardId: 11, uuid: 'other', sizeId: 2, name: 'Other size' }, CAVE];
    const display = { ...evidence, tickAt: null, wallAt: clip.filmedMs };
    const earlier = { ...evidence, boardId: 11, tickAt: clip.filmedMs! - 9 * 60_000 };
    open({
      match: {
        suggested: display,
        candidates: [display, earlier],
        loggedBoardIds: [11],
        wallUuid: CAVE.uuid,
        displayed: [display.project],
      },
    });
    await edit();
    expect(screen.getByText('recording on Cave of 2: nothing')).toBeTruthy();
  });

  it('starts on the only layout logged that day when the nearby log is missing', async () => {
    app.walls = [GARAGE, CAVE];
    open({ match: { suggested: null, candidates: [], dayLogs: [evidence] } });
    await edit();
    expect(screen.getByText('recording on Cave of 2: nothing')).toBeTruthy();
  });

  it('uses a download without a saved board, then asks the angle without losing the scan', async () => {
    download('moonboard');
    open();
    await edit();
    const candidate = await scan();
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.click(candidate);
    expect(onChoose).not.toHaveBeenCalled();
    pressBack();
    expect(row('Moonrise')).toBe(candidate);
    fireEvent.click(candidate);
    fireEvent.click(done());
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ boardName: 'moonboard', climbUuid: 'lit', angle: 40 }),
    );
  });

  it('uses the saved wall once and keeps mirrored Tension through the angle step', async () => {
    download('tension');
    app.walls = [CAVE];
    open();
    await edit();
    expect(screen.getByText('recording on Cave of 1: nothing')).toBeTruthy();
    fireEvent.click(await scan());
    expect(screen.getByRole('button', { name: 'Mirrored' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(done());
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ boardName: 'tension', layoutId: 9, isMirror: true }),
    );
  });

  it('returns to the original marks before closing the editor on Android', async () => {
    native.os = 'android';
    download('tension');
    app.walls = [CAVE];
    open();
    await edit();
    fireEvent.click(screen.getByText('tap a hold'));
    await scan();
    expect(screen.getByTestId('holds').closest('[data-touch="none"]')).toBeTruthy();
    fireEvent.click(leading());
    expect(screen.getByTestId('holds').closest('[data-touch="none"]')).toBeNull();
    expect(screen.queryByText('Moonrise')).toBeNull();
    expect(await screen.findByText('recording on Cave of 1: 1100')).toBeTruthy();
    await scan();
    pressBack();
    expect(screen.queryByText('Moonrise')).toBeNull();
    expect(await screen.findByText('recording on Cave of 1: 1100')).toBeTruthy();
    pressBack();
    expect(screen.queryByTestId('holds')).toBeNull();
    expect(onLeave).not.toHaveBeenCalled();
    expect(app.counted).not.toHaveBeenCalled();
  });

  it.each(['open', 'closed', 'shown'])('drops a revoked wall with a %s manual draft before scanning', async (state) => {
    download('spray');
    const replace = open();
    await edit();
    fireEvent.click(screen.getByText('tap a hold'));
    if (state === 'closed') {
      fireEvent.click(screen.getByText('back to the list'));
    }
    if (state === 'shown') {
      fireEvent.click(screen.getByText('show 3 climbs'));
    }
    act(() => app.withdraw(4));
    expect(screen.queryByTestId('holds')).toBeNull();
    expect(screen.queryByText('1 hold marked')).toBeNull();
    app.targets = [];
    replace(clip);
    expect(screen.queryByText('Find it by its holds')).toBeNull();
  });

  it('keeps the scan across an equivalent download refresh', async () => {
    download('moonboard');
    const replace = open();
    await edit();
    const candidate = await scan();
    download('moonboard');
    replace(clip);
    expect(row('Moonrise')).toBe(candidate);
  });

  it('never counts a scanner choice as a manual search success', async () => {
    download('tension');
    app.walls = [CAVE];
    open();
    await edit();
    fireEvent.click(screen.getByText('tap a hold'));
    fireEvent.click(screen.getByText('show 3 climbs'));
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.click(await scan());
    fireEvent.click(done());
    expect(app.counted).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        properties: expect.objectContaining({ climb_picked: false }),
      }),
    );
  });

  it.each(['account', 'withdrawal', 'relinked clip', 'download removal'])(
    'drops a pending private choice after %s',
    async (change) => {
      download('spray');
      const replace = open();
      await edit();
      fireEvent.click(await scan());
      act(() => app.withdraw(18));
      expect(done()).toBeTruthy();
      if (change === 'relinked clip') {
        replace({ ...clip, sourceRevision: 2 });
      } else if (change === 'download removal') {
        app.targets = [];
        replace(clip);
      } else {
        act(() => (change === 'account' ? app.authChange() : app.withdraw(4)));
      }
      expect(screen.queryByTestId('sheet-top-bar-trailing')).toBeNull();
      expect(screen.queryByText('Moonrise')).toBeNull();
      expect(onChoose).not.toHaveBeenCalled();
    },
  );

  it('allows manual marks for a batch without scanning the first clip for everyone', async () => {
    download('tension');
    app.walls = [CAVE];
    open({ chosen: read([clip, { ...clip, id: 'other' }]) });
    await edit();
    expect(screen.queryByText('scan this frame')).toBeNull();
  });

  it('keeps a different kit on the same layout separate from the available download', async () => {
    download('tension');
    app.walls = [{ ...CAVE, setIds: '12' }];
    open();
    await edit();
    expect(screen.getByText('recording on Cave of 2: nothing')).toBeTruthy();
    expect(screen.queryByText('scan this frame')).toBeNull();
  });
});
