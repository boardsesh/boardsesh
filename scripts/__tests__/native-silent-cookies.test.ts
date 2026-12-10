import { describe, expect, it } from 'vitest';
import { sourceScopedCookies } from '../../packages/web/partner-oauth-e2e/native-silent-cookies';

const responseURL = 'https://api.boardsesh.com/api/auth/oauth2/authorize';

describe('native silent source-scoped cookies', () => {
  it('retains the raw name/value and host/default-path attributes', () => {
    expect(sourceScopedCookies(responseURL, ['owned=value=with=equals; Secure; HttpOnly; SameSite=sTrIcT'])).toEqual([
      {
        name: 'owned',
        value: 'value=with=equals',
        domain: 'api.boardsesh.com',
        path: '/api/auth/oauth2',
        expires: -1,
        httpOnly: true,
        secure: true,
        sameSite: 'Strict',
      },
    ]);
  });

  it('normalizes matching domains and drops a foreign domain', () => {
    const cookies = sourceScopedCookies(responseURL, [
      'domain=owned; Domain=BOARDSESH.COM; Path=/; SameSite=None',
      'foreign=unowned; Domain=unrelated.example; Path=/',
      'host=owned; Path=relative',
    ]);
    expect(cookies.map(({ name, domain, path }) => ({ name, domain, path }))).toEqual([
      { name: 'domain', domain: '.boardsesh.com', path: '/' },
      { name: 'host', domain: 'api.boardsesh.com', path: '/api/auth/oauth2' },
    ]);
    expect(cookies[0]?.sameSite).toBe('None');
  });

  it('preserves negative Max-Age deletion and raw expiry attribute order', () => {
    const future = 'Wed, 01 Jan 2400 00:00:00 GMT';
    const cookies = sourceScopedCookies(responseURL, [
      'negative=owned; Max-Age=-1',
      `future-last=owned; Max-Age=0; Expires=${future}`,
      `delete-last=owned; Expires=${future}; Max-Age=0`,
    ]);
    expect(cookies.map(({ name, expires }) => ({ name, expires }))).toEqual([
      { name: 'negative', expires: 0 },
      { name: 'future-last', expires: Date.parse(future) / 1000 },
      { name: 'delete-last', expires: 0 },
    ]);
  });

  it('uses the retained SDK defaults when raw attributes are invalid or absent', () => {
    const [cookie] = sourceScopedCookies(responseURL, [
      'default=owned; Path=; Expires=invalid; Max-Age=invalid; SameSite=invalid',
    ]);
    expect(cookie).toMatchObject({ path: '/api/auth/oauth2', expires: -1, sameSite: 'Lax', secure: false });
  });

  it('passes prefix constraints through to the caller engine rather than filtering the batch', () => {
    const cookies = sourceScopedCookies(responseURL, [
      '__Host-owned=prefix; Domain=boardsesh.com; Path=/bad; Secure',
      '__Secure-owned=prefix; Path=/',
    ]);
    expect(cookies).toMatchObject([
      { name: '__Host-owned', domain: '.boardsesh.com', path: '/bad', secure: true },
      { name: '__Secure-owned', domain: 'api.boardsesh.com', path: '/', secure: false },
    ]);
  });

  it('retains response line order and the last raw duplicate attribute', () => {
    const cookies = sourceScopedCookies(responseURL, [
      'same=first; Path=/; Path=/api; SameSite=None; SameSite=Strict',
      'same=second; Path=/',
    ]);
    expect(cookies.map(({ name, value, path, sameSite }) => ({ name, value, path, sameSite }))).toEqual([
      { name: 'same', value: 'first', path: '/api', sameSite: 'Strict' },
      { name: 'same', value: 'second', path: '/', sameSite: 'Lax' },
    ]);
  });
});
