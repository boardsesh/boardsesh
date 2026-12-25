import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIMB, MB, PART_MS, restart, settle, signedIn, startApp, wait } from './fake-phone';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('views', () => {
  it('stay the same object while nothing in them changes', async () => {
    const app = startApp({ systemCarriesOn: false });
    app.signIn('alex');
    const first = await app.engine.post(app.pick(64 * MB));
    const second = await app.engine.post(app.pick());
    const other = await app.engine.post(app.pick(MB, { climb: { ...CLIMB, uuid: 'climb-2' } }));
    await settle();
    const before = { first: app.view(first), second: app.view(second) };
    const list = app.views.onClimb('kilter', 'climb-1');
    const otherList = app.views.onClimb('kilter', 'climb-2');
    expect(list.map(({ id }) => id)).toEqual([first, second]);
    expect(otherList.map(({ id }) => id)).toEqual([other]);
    expect(app.views.onClimb('kilter', 'climb-1')).toBe(list);
    const everything = app.views.all();
    expect(everything.map(({ id }) => id)).toEqual([first, second, other]);
    expect(app.views.all()).toBe(everything);

    await wait(PART_MS / 2);
    expect(app.view(first)).not.toBe(before.first);
    expect(app.view(second)).toBe(before.second);
    expect(app.views.onClimb('kilter', 'climb-1')).not.toBe(list);
    // Another climb's cards do not draw again for this one's percentage.
    expect(app.views.onClimb('kilter', 'climb-2')).toBe(otherList);
  });

  it('are the same empty list for every climb without videos', () => {
    const app = startApp();
    expect(app.views.onClimb('kilter', 'a')).toBe(app.views.onClimb('tension', 'b'));
    expect(app.view('a')).toBeNull();
  });

  it('point at the copy the app keeps', async () => {
    const app = startApp({ phone: { online: false } });
    app.signIn('alex');
    const id = await app.engine.post(app.pick());
    expect(app.view(id)?.uri).toBe(`alex/${id}.mp4`);
  });

  it('know which copies this phone cut itself, also after the app was closed', async () => {
    const before = signedIn({ phone: { online: false } });
    const cut = await before.engine.post(before.pick(MB, { isCut: true }));
    const whole = await before.engine.post(before.pick());
    const app = restart(before);
    expect([app.view(cut)?.isCut, app.view(whole)?.isCut]).toEqual([true, false]);
  });
});
