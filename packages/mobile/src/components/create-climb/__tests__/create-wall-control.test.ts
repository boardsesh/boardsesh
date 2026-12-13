import { describe, expect, it } from 'vitest';
import { resolveCreateWallControl, resolveCreateWallTap, type CreateWallControlInput } from '../create-wall-control';

const LINKED: CreateWallControlInput = {
  lights: true,
  explicitSlots: false,
  connected: true,
  pending: false,
  puttingUp: false,
  pressAction: 'disconnect',
  onWall: false,
  hasClimb: true,
  driving: false,
};
const UNLINKED: CreateWallControlInput = { ...LINKED, connected: false, pressAction: 'connect' };

describe('resolveCreateWallControl', () => {
  it('connects with no link: Put on board, the tap connects', () => {
    const model = resolveCreateWallControl(UNLINKED);
    expect(model).toMatchObject({
      state: 'connect',
      labelKey: 'putOnBoard',
      tapAction: 'connect',
      a11yHintKey: 'connectHint',
      longPress: null,
      holder: null,
    });
    expect(resolveCreateWallTap(model.tapAction)).toBe('connect');
  });

  it('keeps the connect state while a connect is in flight, with a spinner', () => {
    const model = resolveCreateWallControl({ ...UNLINKED, pending: true });
    expect(model).toMatchObject({ state: 'connect', pending: true });
  });

  it('puts the climb up while linked and painting (the live preview)', () => {
    const model = resolveCreateWallControl(LINKED);
    expect(model).toMatchObject({
      state: 'put_on_wall',
      labelKey: 'putOnBoard',
      tapAction: 'put_on_wall',
      a11yHintKey: 'lightHint',
      holder: 'self',
      longPress: 'sheet',
    });
    expect(resolveCreateWallTap(model.tapAction)).toBe('put_on_wall');
  });

  it('says Disconnect board once the climb is on the wall; the tap disconnects', () => {
    const model = resolveCreateWallControl({ ...LINKED, onWall: true });
    expect(model).toMatchObject({
      state: 'lit',
      labelKey: 'disconnectBoard',
      tapAction: 'disconnect',
      a11yHintKey: 'litHint',
      a11yValueKey: 'youHaveBoardLit',
      selected: true,
      driving: false,
      longPress: 'sheet',
    });
    expect(resolveCreateWallTap(model.tapAction)).toBe('toggle');
  });

  it('says You are driving the wall while this phone drives, mid-paint or on the wall', () => {
    for (const onWall of [false, true]) {
      const model = resolveCreateWallControl({ ...LINKED, onWall, driving: true });
      expect(model).toMatchObject({
        state: 'lit',
        labelKey: 'youAreDriving',
        tapAction: 'stop_driving',
        driving: true,
        look: 'driving',
      });
      // The view's drive tap stops it; the editor's handler runs nothing.
      expect(resolveCreateWallTap(model.tapAction)).toBeNull();
    }
  });

  it('ignores a drive reading with no link', () => {
    const model = resolveCreateWallControl({ ...UNLINKED, driving: true });
    expect(model).toMatchObject({ state: 'connect', driving: false, labelKey: 'putOnBoard' });
  });

  it('only makes the climb current with no wall in reach: Set active', () => {
    const model = resolveCreateWallControl({ ...UNLINKED, lights: false });
    expect(model).toMatchObject({
      state: 'put_on_wall',
      labelKey: 'setActive',
      tapAction: 'put_on_wall',
      holder: null,
      longPress: null,
    });
  });

  it('does nothing on an empty board with no wall in reach, with no hint promising a light', () => {
    const model = resolveCreateWallControl({ ...UNLINKED, lights: false, hasClimb: false });
    expect(model).toMatchObject({ labelKey: 'setActive', tapAction: 'noop', a11yHintKey: null });
    expect(resolveCreateWallTap(model.tapAction)).toBeNull();
  });

  // Fable review: an empty board used to leave a linked button that did nothing.
  it('falls back to Disconnect board on an empty board while linked', () => {
    const model = resolveCreateWallControl({ ...LINKED, hasClimb: false });
    expect(model).toMatchObject({
      state: 'lit',
      labelKey: 'disconnectBoard',
      tapAction: 'disconnect',
      longPress: 'sheet',
      // Nothing is lit: the board is this phone's, that is all.
      selected: false,
      a11yValueKey: 'youHaveBoard',
    });
    expect(resolveCreateWallTap(model.tapAction)).toBe('toggle');
  });

  it('falls back to Release the wall on an empty board while a spray wall is held', () => {
    for (const connected of [true, false]) {
      const model = resolveCreateWallControl({ ...LINKED, connected, pressAction: 'releaseWall', hasClimb: false });
      expect(model).toMatchObject({ state: 'release_wall', labelKey: 'releaseWall', tapAction: 'release_wall' });
      expect(resolveCreateWallTap(model.tapAction)).toBe('toggle');
    }
  });

  // Fable review: linked to a wall this editor can't draw on, the button vanished.
  it("offers a connect when the phone's link is to another wall, so the tap says why", () => {
    const model = resolveCreateWallControl({ ...UNLINKED, pressAction: 'disconnect' });
    expect(model).toMatchObject({ state: 'connect', labelKey: 'putOnBoard', tapAction: 'connect' });
    expect(resolveCreateWallTap(model.tapAction)).toBe('connect');
  });

  it('says it is lighting the board, not scanning, while Put on board waits for the first save', () => {
    const model = resolveCreateWallControl({ ...LINKED, puttingUp: true });
    expect(model).toMatchObject({ writing: true, pending: false, tapAction: 'put_on_wall' });
  });

  it('still connects on an empty board: painting previews on the wall', () => {
    expect(resolveCreateWallControl({ ...UNLINKED, hasClimb: false }).tapAction).toBe('connect');
  });

  it('takes and releases a spray wall the way the old bulb did', () => {
    const take = resolveCreateWallControl({ ...UNLINKED, pressAction: 'takeWall' });
    expect(take).toMatchObject({ state: 'take_wall', labelKey: 'takeWall', tapAction: 'take_wall' });
    expect(resolveCreateWallTap(take.tapAction)).toBe('toggle');
    // Held, with no LED link yet: the tap releases it.
    const held = resolveCreateWallControl({ ...UNLINKED, pressAction: 'releaseWall' });
    expect(held).toMatchObject({ state: 'release_wall', labelKey: 'releaseWall', holder: 'self' });
    // Held and lighting: Put on board while painting, Release once it is up.
    const painting = resolveCreateWallControl({ ...LINKED, pressAction: 'releaseWall' });
    expect(painting).toMatchObject({ state: 'put_on_wall', labelKey: 'putOnBoard', longPress: null });
    const up = resolveCreateWallControl({ ...LINKED, pressAction: 'releaseWall', onWall: true });
    expect(up).toMatchObject({ state: 'release_wall', tapAction: 'release_wall' });
  });

  it("keeps a layered controller's tap on Put on board, which opens its own controls", () => {
    const linked = resolveCreateWallControl({ ...LINKED, explicitSlots: true, pressAction: 'openControls' });
    expect(linked).toMatchObject({ state: 'put_on_wall', labelKey: 'putOnBoard', tapAction: 'put_on_wall' });
    // Even on the wall, and even with nothing saved yet: its handler says why.
    expect(resolveCreateWallControl({ ...LINKED, explicitSlots: true, onWall: true, hasClimb: false }).tapAction).toBe(
      'put_on_wall',
    );
    expect(resolveCreateWallControl({ ...UNLINKED, explicitSlots: true }).state).toBe('connect');
  });

  it("gives a layered controller no hold, so its sheet only opens aimed at the editor's route", () => {
    expect(resolveCreateWallControl(LINKED).longPress).toBe('sheet');
    const linked = resolveCreateWallControl({ ...LINKED, explicitSlots: true, pressAction: 'openControls' });
    expect(linked.longPress).toBeNull();
    expect(resolveCreateWallControl({ ...LINKED, explicitSlots: true, onWall: true }).longPress).toBeNull();
  });

  it('never offers the swipe to drive or keep-lighting in the editor', () => {
    for (const input of [UNLINKED, LINKED, { ...LINKED, onWall: true }]) {
      const model = resolveCreateWallControl(input);
      expect(model.swipeAction).toBeNull();
      expect(model.tapDrive).toBeNull();
      expect(model.tapKeepLighting).toBeNull();
    }
  });
});
