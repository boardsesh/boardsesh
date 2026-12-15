import { describe, expect, it } from 'vite-plus/test';
import { parseRecapShareRequest, recapBackendParams, recapSharePath } from '../recap-share-params';

const USER = 'user_123-abc';
const SIG = 'Abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE';
const EXP = '1767225600';

describe('parseRecapShareRequest: the public link', () => {
  it('reads a month, its zone and its board', () => {
    expect(parseRecapShareRequest(USER, '2026-11', { tz: 'Europe/Amsterdam', board: 'kilter' })).toEqual({
      userId: USER,
      month: '2026-11',
      timeZone: 'Europe/Amsterdam',
      boardType: 'kilter',
      signature: null,
    });
  });

  it.each([
    ['missing', {}],
    ['empty', { tz: '' }],
    ['not a zone', { tz: 'Mars/Olympus_Mons' }],
    ['the wrong shape', { tz: 'Europe/Amsterdam; DROP' }],
    ['too long', { tz: `Europe/${'a'.repeat(80)}` }],
  ])('reads a %s zone as UTC rather than failing', (_case, query) => {
    expect(parseRecapShareRequest(USER, '2026-11', query)?.timeZone).toBe('UTC');
  });

  it('writes a zone the one way the runtime spells it', () => {
    expect(parseRecapShareRequest(USER, '2026-11', { tz: 'utc' })?.timeZone).toBe('UTC');
  });

  it('reads an unknown board as every board', () => {
    expect(parseRecapShareRequest(USER, '2026-11', { tz: 'UTC', board: 'climbing-wall' })?.boardType).toBeNull();
  });

  it('takes the first of a repeated param, as URLSearchParams.get does', () => {
    const request = parseRecapShareRequest(USER, '2026-11', { tz: ['Asia/Tokyo', 'UTC'], board: ['tension', 'x'] });
    expect(request).toMatchObject({ timeZone: 'Asia/Tokyo', boardType: 'tension' });
  });

  it.each([
    ['a year, which is not open yet', USER, '2026'],
    ['a month 13', USER, '2026-13'],
    ['a loose month', USER, '2026-1'],
    ['a period with a path in it', USER, '2026-11/../x'],
    ['an id with a slash', 'user/123', '2026-11'],
    ['an id with a space', 'user 123', '2026-11'],
    ['an empty id', '', '2026-11'],
    ['an id past 100 characters', 'a'.repeat(101), '2026-11'],
  ])('refuses %s', (_case, userId, period) => {
    expect(parseRecapShareRequest(userId, period, { tz: 'UTC' })).toBeNull();
  });
});

describe('parseRecapShareRequest: the owner’s signed link', () => {
  it('carries the zone, board and signature exactly as written', () => {
    expect(
      parseRecapShareRequest(USER, '2026-11', { tz: 'Europe/Amsterdam', board: 'kilter', exp: EXP, sig: SIG }),
    ).toEqual({
      userId: USER,
      month: '2026-11',
      timeZone: 'Europe/Amsterdam',
      boardType: 'kilter',
      signature: { exp: EXP, sig: SIG },
    });
  });

  it('never rewrites a signed zone, since the owner signed that exact string', () => {
    // `utc` is not the runtime's spelling; unsigned it would become `UTC`.
    expect(parseRecapShareRequest(USER, '2026-11', { tz: 'utc', exp: EXP, sig: SIG })?.timeZone).toBe('utc');
  });

  it.each([
    ['an expiry with no signature', { tz: 'UTC', exp: EXP }],
    ['a signature with no expiry', { tz: 'UTC', sig: SIG }],
    ['a short signature', { tz: 'UTC', exp: EXP, sig: SIG.slice(1) }],
    ['a padded signature', { tz: 'UTC', exp: EXP, sig: `${SIG.slice(1)}=` }],
    ['an expiry with a leading zero', { tz: 'UTC', exp: `0${EXP}`, sig: SIG }],
    ['a negative expiry', { tz: 'UTC', exp: `-${EXP}`, sig: SIG }],
    ['no zone', { exp: EXP, sig: SIG }],
    ['a zone of the wrong shape', { tz: 'Europe/Amsterdam;', exp: EXP, sig: SIG }],
    ['an unknown board', { tz: 'UTC', board: 'climbing-wall', exp: EXP, sig: SIG }],
  ])('refuses %s, the same answer a private profile gets', (_case, query) => {
    expect(parseRecapShareRequest(USER, '2026-11', query)).toBeNull();
  });
});

describe('what the page writes back out', () => {
  it('sends the backend checked values only, never a tracking param', () => {
    const request = parseRecapShareRequest(USER, '2026-11', {
      tz: 'Europe/Amsterdam',
      utm_source: 'instagram',
      fbclid: 'abc',
    });
    expect(request && recapBackendParams(request)).toEqual({
      userId: USER,
      month: '2026-11',
      timeZone: 'Europe/Amsterdam',
    });
  });

  it('passes a signature through to the backend untouched', () => {
    const request = parseRecapShareRequest(USER, '2026-11', { tz: 'UTC', board: 'moonboard', exp: EXP, sig: SIG });
    expect(request && recapBackendParams(request)).toEqual({
      userId: USER,
      month: '2026-11',
      timeZone: 'UTC',
      boardType: 'moonboard',
      exp: EXP,
      sig: SIG,
    });
  });

  it('builds the canonical path with readable slashes and no tracking params', () => {
    const request = parseRecapShareRequest(USER, '2026-11', { tz: 'Europe/Amsterdam', gclid: 'x', utm_source: 'ig' });
    expect(request && recapSharePath(request)).toBe(`/profile/${USER}/recap/2026-11?tz=Europe/Amsterdam`);
  });

  it('keeps every slash of a signed three-part zone', () => {
    const request = parseRecapShareRequest(USER, '2026-11', {
      tz: 'America/Argentina/Buenos_Aires',
      exp: EXP,
      sig: SIG,
    });
    expect(request && recapSharePath(request)).toBe(
      `/profile/${USER}/recap/2026-11?tz=America/Argentina/Buenos_Aires&exp=${EXP}&sig=${SIG}`,
    );
  });

  it('encodes a plus in the zone, which would read back as a space', () => {
    const request = parseRecapShareRequest(USER, '2026-11', { tz: 'Etc/GMT+5', exp: EXP, sig: SIG });
    expect(request && recapSharePath(request)).toBe(
      `/profile/${USER}/recap/2026-11?tz=Etc/GMT%2B5&exp=${EXP}&sig=${SIG}`,
    );
  });

  it('round-trips: the path it writes parses back to the same request', () => {
    const request = parseRecapShareRequest(USER, '2026-11', { tz: 'Etc/GMT+5', board: 'kilter', exp: EXP, sig: SIG });
    const path = request ? recapSharePath(request) : '';
    const url = new URL(path, 'https://www.boardsesh.com');
    expect(parseRecapShareRequest(USER, '2026-11', Object.fromEntries(url.searchParams))).toEqual(request);
  });
});
