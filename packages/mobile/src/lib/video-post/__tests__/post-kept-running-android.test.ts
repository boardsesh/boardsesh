// The app kept running by Android 14's job in the background. The system carries nothing on there: the app sends
// every part itself, two at a time, and still sends no part over mobile data before the climber has answered.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MB, PART_MS, settle, signedIn, wait } from './fake-phone';

describe('the queue on Android with the app kept running', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the parts itself in the background, and pauses when the job stops', async () => {
    const app = signedIn({ systemCarriesOn: false, phone: { keptRunning: true } });
    const id = await app.engine.post(app.pick(40 * MB));
    await wait(PART_MS * 1.5);
    app.setPhone({ front: false });
    expect([...app.sending.values()].every(({ alone }) => !alone)).toBe(true);
    expect(app.view(id)?.status).toMatchObject({ kind: 'uploading', safeToLeave: true, pausedWhileAway: false });
    await wait(PART_MS);
    const percent = app.percent(id) ?? 0;
    expect(percent).toBeGreaterThan(40);
    expect(app.mostAtOnce).toBe(2);

    // The system stopped the job: nothing is left with Android, so nothing goes on.
    app.setPhone({ keptRunning: false });
    expect(app.sending.size).toBe(0);
    expect(app.status(id)).toBe('paused');
    await wait(60_000);
    expect(app.percent(id)).toBe(percent);
  });

  it('stops at once when the phone moves to mobile data, and asks once somebody looks', async () => {
    const app = signedIn({ systemCarriesOn: false, phone: { keptRunning: true } });
    const id = await app.engine.post(app.pick(160 * MB));
    await wait(PART_MS * 2.5);
    app.setPhone({ front: false });
    const landed = app.server.rows.get(id)?.parts.size ?? 0;
    expect(landed).toBeGreaterThan(0);
    app.setPhone({ metered: true });
    // The parts on their way are stopped with the upload: none of them finishes over mobile data.
    expect(app.sending.size).toBe(0);
    await wait(60_000);
    expect(app.server.rows.get(id)?.parts.size).toBe(landed);
    expect(app.status(id)).toBe('mobile-data-question');

    app.setPhone({ front: true });
    await settle();
    expect(app.status(id)).toBe('mobile-data-question');
    app.engine.chooseData(id, 'allowed');
    await wait(PART_MS * 20);
    expect(app.status(id)).toBe('almost-live');
  });

  it('sends nothing of a large video over mobile data before the climber answered', async () => {
    const app = signedIn({ systemCarriesOn: false, phone: { keptRunning: true, front: false, metered: true } });
    const id = await app.engine.post(app.pick(160 * MB));
    await wait(60_000);
    expect(app.mostAtOnce).toBe(0);
    expect(app.server.rows.get(id)?.parts.size ?? 0).toBe(0);
    expect(app.status(id)).toBe('mobile-data-question');
  });
});
