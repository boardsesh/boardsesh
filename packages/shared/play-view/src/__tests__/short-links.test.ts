import { describe, it, expect } from 'vitest';
import { parseShortLink, parseSharePath, sharePrefix, SHORT_LINK_PREFIXES } from '../short-links';

const climbUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const setup = '/kilter/original/12x14-commercial/screw_bolt/40/view/';

describe('short URLs', () => {
  it.each(SHORT_LINK_PREFIXES)('accepts a case sensitive code under /%s', (prefix) => {
    const path = '/' + prefix + '/7Kp3mQ2x';
    expect(parseShortLink('https://bse.sh' + path)).toBe(path);
  });

  it.each([
    'http://bse.sh/c/7Kp3mQ2x',
    'https://bse.sh.example.org/c/7Kp3mQ2x',
    'https://bse.sh@evil.test/c/7Kp3mQ2x',
    'https://bse.sh/c/7Kp3mQ2x?invite=x',
    'https://bse.sh/c/7Kp3mQ2x#fragment',
    'https://bse.sh/x/7Kp3mQ2x',
    'https://bse.sh/c/7Kp3mQ2',
    'https://bse.sh/c/7Kp3mQ2xx',
    'https://bse.sh/c/7Kp3mQ2/',
  ])('rejects %s', (url) => expect(parseShortLink(url)).toBeNull());
});

describe('public destination grammar', () => {
  it('normalizes set order and drops the mutable name while keeping the setup and angle', () => {
    const target = { kind: 'climb', boardName: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', angle: 40, climbUuid };
    expect(parseSharePath(setup + 'blue-traverse-' + climbUuid)).toEqual(target);
    expect(parseSharePath('/kilter/1/7/20,1/40/view/' + climbUuid)).toEqual(target);
  });
  it('decodes international setter names once', () => {
    expect(parseSharePath('/setter/Jos%C3%A9%20L%C3%B3pez')).toEqual({ kind: 'setter', id: 'José López' });
  });
  it.each([
    ['/b/basement', 'b'],
    ['/b/basement/40/list', 'b'],
    ['/b/basement/40/view/' + climbUuid, 'c'],
    ['/profile/user_A', 'u'],
    ['/session/session-1', 's'],
    ['/setter/test', 't'],
    ['/playlists/a-b', 'p'],
    ['/gym/my-gym', 'g'],
  ])('routes %s with a verified prefix', (path, prefix) => {
    const target = parseSharePath(path);
    expect(target && sharePrefix(target)).toBe(prefix);
  });
  it.each([
    '',
    '/',
    '/auth/login',
    '/join/123',
    '/profile/abc/recap/2026-10',
    '/session/daily:123',
    '/setter/..',
    '/setter/a%2Fb',
    '/setter/%zz',
    '/b/slug?invite=abc',
    '/b/slug/40/view/' + climbUuid + '?wall=123',
    '/playlists/a#frag',
    '/gym/example/extra',
    '/b/../list',
    '//evil.example',
    'https://www.boardsesh.com/b/a',
    '/kilter/1/7/20,20/40/view/' + climbUuid,
    '/kilter/1/7/20/91/view/' + climbUuid,
    setup + 'bad',
  ])('rejects %s', (path) => expect(parseSharePath(path)).toBeNull());
});
