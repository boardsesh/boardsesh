import { describe, expect, it } from 'vitest';
import { finderLogoUrl, gymLogoPath, resolveGymLogoDisplayUrl, resolveGymPhotoDisplayUrl } from '../gym-images';

describe('resolveGymLogoDisplayUrl', () => {
  const storedPath = '/static/gym-logos/abc.png?v=123';

  it('resolves the stored backend-relative path against the backend origin', () => {
    expect(resolveGymLogoDisplayUrl(storedPath, 'http://localhost:8080')).toBe(`http://localhost:8080${storedPath}`);
    expect(resolveGymLogoDisplayUrl(storedPath, 'https://ws.boardsesh.com')).toBe(
      `https://ws.boardsesh.com${storedPath}`,
    );
  });

  it('tolerates a trailing slash on the backend base', () => {
    expect(resolveGymLogoDisplayUrl(storedPath, 'https://ws.boardsesh.com/')).toBe(
      `https://ws.boardsesh.com${storedPath}`,
    );
  });

  it('passes through null and absolute URLs untouched', () => {
    expect(resolveGymLogoDisplayUrl(null, 'http://localhost:8080')).toBeNull();
    expect(resolveGymLogoDisplayUrl('https://cdn.example.com/logo.png', 'http://localhost:8080')).toBe(
      'https://cdn.example.com/logo.png',
    );
  });

  it('keeps the relative path when no backend base is known', () => {
    expect(resolveGymLogoDisplayUrl(storedPath, null)).toBe(storedPath);
  });

  it('treats protocol-relative URLs as already absolute', () => {
    expect(resolveGymLogoDisplayUrl('//cdn.example.com/logo.png', 'https://ws.boardsesh.com')).toBe(
      '//cdn.example.com/logo.png',
    );
  });
});

describe('resolveGymPhotoDisplayUrl', () => {
  const storedPath = '/static/gym-photos/abc.jpg?v=123';

  it('resolves the stored backend-relative path against the backend origin', () => {
    expect(resolveGymPhotoDisplayUrl(storedPath, 'https://ws.boardsesh.com')).toBe(
      `https://ws.boardsesh.com${storedPath}`,
    );
  });

  it('passes through null and absolute URLs untouched', () => {
    expect(resolveGymPhotoDisplayUrl(null, 'https://ws.boardsesh.com')).toBeNull();
    expect(resolveGymPhotoDisplayUrl('https://cdn.example.com/gym.jpg', 'https://ws.boardsesh.com')).toBe(
      'https://cdn.example.com/gym.jpg',
    );
  });
});

const VERSIONED = '/static/gym-logos/0f8c2d1e-5b6a-4c3d-9e8f-7a6b5c4d3e2f.1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d.png';
const LEGACY = '/static/gym-logos/0f8c2d1e-5b6a-4c3d-9e8f-7a6b5c4d3e2f.webp?v=1734567890';

describe('gymLogoPath', () => {
  it.each<[string, unknown, string | null]>([
    ['the versioned upload path', VERSIONED, VERSIONED],
    ['the older ?v= upload path', LEGACY, LEGACY],
    ['an external https logo', 'https://cdn.example.com/logo.png', null],
    ['our own backend as an absolute URL', `https://ws.boardsesh.com${VERSIONED}`, null],
    ['a protocol-relative URL', `//ws.boardsesh.com${VERSIONED}`, null],
    ['a gym photo', '/static/gym-photos/abc.jpg', null],
    ['the bare folder', '/static/gym-logos/', null],
    ['a path that climbs out', '/static/gym-logos/../gym-photos/abc.jpg', null],
    ['a dot file', '/static/gym-logos/.env', null],
    ['an encoded slash', '/static/gym-logos/a%2F..%2Fb.png', null],
    ['a nested folder', '/static/gym-logos/a/b.png', null],
    ['a query other than ?v=', '/static/gym-logos/abc.png?x=1', null],
    ['surrounding whitespace', ` ${VERSIONED}`, null],
    ['a javascript: URL', 'javascript:alert(1)', null],
    ['an empty string', '', null],
    ['null', null, null],
    ['a number', 42, null],
  ])('%s', (_label, stored, expected) => {
    expect(gymLogoPath(stored)).toBe(expected);
  });
});

describe('finderLogoUrl', () => {
  it.each<[string, string | null, string | null, string | null]>([
    ['joins the origin and the path', VERSIONED, 'https://ws.boardsesh.com', `https://ws.boardsesh.com${VERSIONED}`],
    ['drops a trailing slash on the origin', LEGACY, 'https://ws.boardsesh.com/', `https://ws.boardsesh.com${LEGACY}`],
    ['works against a local backend', VERSIONED, 'http://localhost:8080', `http://localhost:8080${VERSIONED}`],
    ['no logo', null, 'https://ws.boardsesh.com', null],
    ['no origin', VERSIONED, null, null],
    ['an empty origin', VERSIONED, '', null],
    ['a relative origin', VERSIONED, '/api', null],
    ['an origin of another scheme', VERSIONED, 'ftp://ws.boardsesh.com', null],
    ['an external logo', 'https://cdn.example.com/logo.png', 'https://ws.boardsesh.com', null],
  ])('%s', (_label, logoPath, backendOrigin, expected) => {
    expect(finderLogoUrl(logoPath, backendOrigin)).toBe(expected);
  });
});
