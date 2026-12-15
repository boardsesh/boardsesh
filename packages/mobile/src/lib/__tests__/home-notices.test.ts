import { describe, expect, it } from 'vitest';
import { pickHomeNotice, type HomeDecidingNoticeId, type HomeNoticeStatus } from '../home-notices';

type Statuses = Record<HomeDecidingNoticeId, HomeNoticeStatus>;

const NONE: Statuses = { logbookImport: 'hidden', yearRecap: 'hidden', support: 'hidden' };

function pick(overrides: Partial<Statuses>) {
  return pickHomeNotice({ ...NONE, ...overrides });
}

describe('pickHomeNotice', () => {
  it('draws one notice, in the order logbook import, year recap, support card', () => {
    expect(pick({ logbookImport: 'show', yearRecap: 'show', support: 'show' })).toBe('logbookImport');
    expect(pick({ yearRecap: 'show', support: 'show' })).toBe('yearRecap');
    expect(pick({ support: 'show' })).toBe('support');
  });

  it('gives the store prompt its turn only when nothing above it shows', () => {
    expect(pick({})).toBe('storePrompt');
    expect(pick({ support: 'show' })).not.toBe('storePrompt');
  });

  it('holds every lower notice while a higher one is still reading, so nothing swaps in', () => {
    expect(pick({ logbookImport: 'waiting', yearRecap: 'show', support: 'show' })).toBeNull();
    expect(pick({ yearRecap: 'waiting', support: 'show' })).toBeNull();
    expect(pick({ support: 'waiting' })).toBeNull();
  });

  it('ignores a lower notice still reading once a higher one shows', () => {
    expect(pick({ logbookImport: 'show', yearRecap: 'waiting' })).toBe('logbookImport');
    expect(pick({ yearRecap: 'show', support: 'waiting' })).toBe('yearRecap');
  });
});
