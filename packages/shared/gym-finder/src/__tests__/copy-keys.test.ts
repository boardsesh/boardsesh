import { describe, it, expect } from 'vitest';
import {
  GYM_FINDER_COPY,
  GYM_FINDER_COPY_KEYS,
  GYM_FINDER_PLURAL_KEYS,
  copy,
  distanceCopy,
  renderCopy,
  renderSegments,
  type Translate,
} from '../copy-keys';
import { DISTANCE_COPY_KEYS, formatDistance } from '../distance';

const echo: Translate = (key, params) => (params ? `${key}(${JSON.stringify(params)})` : key);

describe('gymFinder copy keys', () => {
  it('lists every key once, each named after its section', () => {
    expect(new Set(GYM_FINDER_COPY_KEYS).size).toBe(GYM_FINDER_COPY_KEYS.length);
    for (const [section, keys] of Object.entries(GYM_FINDER_COPY)) {
      for (const key of Object.values(keys)) {
        expect(key.startsWith(`${section}.`), key).toBe(true);
        expect(GYM_FINDER_COPY_KEYS).toContain(key);
      }
    }
  });

  it('marks plural keys from the same list', () => {
    for (const key of GYM_FINDER_PLURAL_KEYS) {
      expect(GYM_FINDER_COPY_KEYS).toContain(key);
    }
  });

  it('has a key for every distance the formatter can return', () => {
    for (const distanceKey of DISTANCE_COPY_KEYS) {
      expect(GYM_FINDER_COPY.distance[distanceKey]).toBe(`distance.${distanceKey}`);
    }
    const formatted = formatDistance(2300, 'metric', 'en-GB');
    expect(formatted && distanceCopy(formatted)).toEqual({ key: 'distance.km', params: { value: '2.3' } });
  });
});

describe('rendering', () => {
  it('translates nested copy inside params first', () => {
    const closest = copy(GYM_FINDER_COPY.state.emptyAreaClosest, {
      name: 'Ratho',
      distance: copy(GYM_FINDER_COPY.distance.km, { value: '41' }),
    });
    expect(renderCopy(closest, echo)).toBe(
      'state.emptyAreaClosest({"name":"Ratho","distance":"distance.km({\\"value\\":\\"41\\"})"})',
    );
  });

  it('joins a line with " · ", leaving plain text untranslated', () => {
    const line = renderSegments([{ text: 'Regents Place, London' }, copy(GYM_FINDER_COPY.row.runByGym)], echo);
    expect(line).toBe('Regents Place, London · row.runByGym');
  });
});
