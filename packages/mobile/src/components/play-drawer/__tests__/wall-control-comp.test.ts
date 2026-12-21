import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import type { CompCategoryStatus } from '@boardsesh/graphql/operations/comps';
import { resolveWallControl, type WallControlInput, type WallControlModel } from '../wall-control';
import {
  COMP_WALL_CONTROL,
  resolveCompWallGate,
  resolveCompWallViewer,
  withCompWallControl,
  type CompWallGate,
  type CompWallSnapshot,
  type CompWallViewer,
} from '../wall-control-comp';
import { wallControlText } from '../wall-control-text';
import { wallControlGlyph } from '../wall-control-glyph';

// The wall button's comp state (slice 7 of #8916): a comp category live on this
// board turns the connect / put up / relay / take actions into "Comp on this
// board" for a climber. Staff and the lighting device are never held back, and
// with the flag off nothing changes.

const BOARD = 'board-tb2';
const GYM = 'gym-sandbox';
const COMP = 'comp-winter';

function snapshotWith(statuses: CompCategoryStatus[], phase: CompWallSnapshot['phase']): CompWallSnapshot {
  return {
    phase,
    comp: {
      uuid: COMP,
      gymUuid: GYM,
      boardUuid: BOARD,
      categories: statuses.map((status) => ({ status })),
    },
  };
}

const PHASES: Array<[string, CompWallSnapshot]> = [
  ['upcoming', snapshotWith(['ready', 'ready'], 'upcoming')],
  ['live', snapshotWith(['live', 'ready'], 'live')],
  ['break', snapshotWith(['paused', 'ready'], 'break')],
  ['between categories', snapshotWith(['finished', 'ready'], 'between_categories')],
  ['finished', snapshotWith(['published', 'finished'], 'finished')],
];

const VIEWERS: Array<[string, CompWallViewer, boolean]> = [
  // [name, viewer, held back while a category is live]
  ['signed out', { kind: 'signed_out' }, true],
  ['a climber', { kind: 'known', userId: 'user-climber', role: null }, true],
  ['a judge', { kind: 'known', userId: 'user-judge', role: 'judge' }, false],
  ['a host', { kind: 'known', userId: 'user-host', role: 'host' }, false],
  ['role still loading', { kind: 'pending' }, false],
];

function gateFor(
  overrides: Partial<Parameters<typeof resolveCompWallGate>[0]> & { snapshot: CompWallSnapshot | null },
): CompWallGate | null {
  return resolveCompWallGate({
    flagEnabled: true,
    boardUuid: BOARD,
    viewer: { kind: 'known', userId: 'user-climber', role: null },
    lightingDevice: false,
    offline: false,
    ...overrides,
  });
}

describe('resolveCompWallGate: role × phase × flag', () => {
  for (const [phaseName, snapshot] of PHASES) {
    for (const [viewerName, viewer, heldWhenLive] of VIEWERS) {
      for (const flagEnabled of [true, false]) {
        const expected = flagEnabled && heldWhenLive && phaseName === 'live';
        it(`${viewerName}, ${phaseName}, flag ${flagEnabled ? 'on' : 'off'} → ${expected ? 'comp' : 'normal'}`, () => {
          const gate = gateFor({ snapshot, viewer, flagEnabled });
          expect(gate !== null).toBe(expected);
          if (expected) {
            expect(gate).toEqual({ compUuid: COMP, gymUuid: GYM, boardUuid: BOARD });
          }
        });
      }
    }
  }

  it('never holds back the device lighting the board, whoever is signed in', () => {
    const live = PHASES[1][1];
    for (const [, viewer] of VIEWERS) {
      expect(gateFor({ snapshot: live, viewer, lightingDevice: true })).toBeNull();
    }
  });

  it('holds nothing while the phone cannot hear the stream: a stale live snapshot fails open', () => {
    expect(gateFor({ snapshot: PHASES[1][1], offline: true })).toBeNull();
    expect(gateFor({ snapshot: PHASES[1][1], offline: false })).not.toBeNull();
  });

  it('a break frees the board even with another category ready', () => {
    expect(gateFor({ snapshot: snapshotWith(['paused', 'ready'], 'break') })).toBeNull();
  });

  it('holds nothing without a snapshot or a board', () => {
    expect(gateFor({ snapshot: null })).toBeNull();
    expect(gateFor({ snapshot: PHASES[1][1], boardUuid: null })).toBeNull();
  });

  it('holds nothing when the comp is on another board', () => {
    expect(gateFor({ snapshot: PHASES[1][1], boardUuid: 'board-kilter' })).toBeNull();
  });
});

describe('resolveCompWallViewer', () => {
  const comps = [
    { uuid: COMP, viewerRole: 'judge' as const },
    { uuid: 'comp-other', viewerRole: null },
  ];

  it('is pending while auth loads, whatever else it knows', () => {
    expect(
      resolveCompWallViewer({
        authLoading: true,
        isAuthenticated: false,
        viewerUserId: null,
        gymComps: undefined,
        compUuid: COMP,
      }),
    ).toEqual({ kind: 'pending' });
  });

  it('is signed out once auth says so', () => {
    expect(
      resolveCompWallViewer({
        authLoading: false,
        isAuthenticated: false,
        viewerUserId: null,
        gymComps: undefined,
        compUuid: COMP,
      }),
    ).toEqual({ kind: 'signed_out' });
  });

  it('is pending until the gym list or the user id is known, so staff are never held back by a slow read', () => {
    const base = { authLoading: false, isAuthenticated: true, compUuid: COMP };
    expect(resolveCompWallViewer({ ...base, viewerUserId: null, gymComps: comps })).toEqual({ kind: 'pending' });
    expect(resolveCompWallViewer({ ...base, viewerUserId: 'u1', gymComps: undefined })).toEqual({ kind: 'pending' });
  });

  it('reads the role from the comp in the gym list, null when the comp is not listed', () => {
    const base = { authLoading: false, isAuthenticated: true, viewerUserId: 'u1', gymComps: comps };
    expect(resolveCompWallViewer({ ...base, compUuid: COMP })).toEqual({ kind: 'known', userId: 'u1', role: 'judge' });
    expect(resolveCompWallViewer({ ...base, compUuid: 'comp-missing' })).toEqual({
      kind: 'known',
      userId: 'u1',
      role: null,
    });
  });
});

const ME = { name: 'Me', avatarUrl: 'me.png' };
const SAM = { name: 'Sam', avatarUrl: 'sam.png' };
const FREE: WallControlInput = {
  commitButton: null,
  pressAction: 'connect',
  holderIsAuthoritative: false,
  localConnected: false,
  pending: false,
  displayedLit: false,
  offWall: false,
  wallHeldLocally: false,
  holderIsSelfAccount: false,
  selfFace: ME,
  crewFace: null,
  confirmArmed: false,
  commitLabel: 'putOnWall',
  otherClimbLit: false,
  writing: false,
  navigationCommits: true,
};
const GATE: CompWallGate = { compUuid: COMP, gymUuid: GYM, boardUuid: BOARD };

function modelFor(change: Partial<WallControlInput>): WallControlModel {
  return resolveWallControl({ ...FREE, ...change });
}

describe('withCompWallControl', () => {
  it.each<[string, Partial<WallControlInput>]>([
    ['connect', {}],
    ['a preview with no link', { commitButton: 'putOnWall' }],
    ['on the wall per presence, no link', { displayedIsWallClimb: true, presenceFresh: true }],
    ['a crewmate holds the board (relay)', { holderIsAuthoritative: true, pressAction: 'relay', crewFace: SAM }],
    ['a crewmate holds it, nothing to relay', { holderIsAuthoritative: true, pressAction: 'noop', crewFace: SAM }],
    ['a wall with no lights to take', { pressAction: 'takeWall' }],
  ])('turns %s into Comp on this board', (_name, change) => {
    const model = modelFor(change);
    expect(model.state).not.toBe('comp');
    const gated = withCompWallControl(model, GATE);
    expect(gated).toBe(COMP_WALL_CONTROL);
    expect(gated.state).toBe('comp');
    expect(gated.tapAction).toBe('open_comp');
    expect(gated.swipeAction).toBeNull();
    expect(gated.tapDrive).toBeNull();
    expect(gated.longPress).toBeNull();
    expect(gated.holderFace).toBeNull();
    expect(gated.driving).toBe(false);
    expect(gated.look).toBe('off');
  });

  it.each<[string, Partial<WallControlInput>]>([
    ['this phone holds the link, climb lit', { localConnected: true, pressAction: 'disconnect', displayedLit: true }],
    ['this phone holds the link, climb dark', { localConnected: true, pressAction: 'disconnect' }],
    [
      'this phone holds the link, a preview',
      { localConnected: true, pressAction: 'disconnect', commitButton: 'putOnWall' },
    ],
    ['this phone holds a wall with no lights', { pressAction: 'releaseWall', wallHeldLocally: true }],
    ['the climb is on another board at this gym', { offWall: true, gymBoardName: 'Kilter 12x12' }],
    [
      'the climb is on a board elsewhere',
      {
        switchBoard: { via: 'owned', name: 'Home wall', brand: 'Kilter', activeName: 'TB2', activeBrand: 'Tension' },
      },
    ],
    ['Set active, with no wall in reach', { commitButton: 'putOnWall', commitLabel: 'setActive' }],
    ['nothing to offer', { offWall: true }],
  ])('leaves %s alone', (_name, change) => {
    const model = modelFor(change);
    expect(withCompWallControl(model, GATE)).toBe(model);
  });

  it('is a no-op without a gate (flag off, a break, staff, the lighting device)', () => {
    for (const change of [{}, { commitButton: 'putOnWall' as const }, { pressAction: 'takeWall' as const }]) {
      const model = modelFor(change);
      expect(withCompWallControl(model, null)).toBe(model);
    }
  });
});

describe('the comp state as the views draw it', () => {
  const t = ((key: string) => key) as unknown as TFunction;

  it('reads Comp on this board, never locked, with its value and hint', () => {
    const text = wallControlText(COMP_WALL_CONTROL, t, t);
    expect(text.label).toBe('playView.wallControl.compOnBoard');
    expect(text.accessibilityLabel).toBe('playView.wallControl.compOnBoard, playView.wallControl.compBoardBusy');
    expect(text.accessibilityHint).toBe('playView.wallControl.compHint');
    expect(text.bulbValue).toBe('playView.wallControl.compBoardBusy');
  });

  it('draws the trophy in the bulb’s place', () => {
    expect(wallControlGlyph('comp', false)).toBe('trophy');
    expect(wallControlGlyph('switch_board', false)).toBe('transfer');
    expect(wallControlGlyph('connect', false)).toBe('lightbulb');
    expect(wallControlGlyph('lit', true)).toBe('lightbulb.fill');
  });
});
