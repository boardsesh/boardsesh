import { describe, it, expect } from 'vite-plus/test';
import { formatMapHash, parseMapHash, wrapLongitude } from '../map-hash';

describe('map hash', () => {
  it('writes zoom and a 2 dp centre, nothing finer', () => {
    expect(formatMapHash({ zoom: 11.4, lat: 51.50735, lng: -0.12776 })).toBe('#map=11/51.51/-0.13');
  });

  it('keeps other hash entries and replaces an old map entry', () => {
    expect(formatMapHash({ zoom: 5, lat: 1, lng: 2 }, '#map=3/0/0&gym-directory-search')).toBe(
      '#map=5/1/2&gym-directory-search',
    );
  });

  it('reads back what it writes', () => {
    expect(parseMapHash('#map=11/51.51/-0.13')).toEqual({ zoom: 11, lat: 51.51, lng: -0.13 });
    expect(parseMapHash('#other&map=4/10/20')).toEqual({ zoom: 4, lat: 10, lng: 20 });
  });

  it('ignores a hash that is not a map view', () => {
    for (const hash of ['', '#', '#map=', '#map=11/51', '#map=a/b/c', '#map=4/91/0', '#map=4/0/181']) {
      expect(parseMapHash(hash), hash).toBeNull();
    }
  });

  it('clamps the zoom into the map range', () => {
    expect(parseMapHash('#map=40/0/0')?.zoom).toBe(19);
    expect(parseMapHash('#map=-3/0/0')?.zoom).toBe(1);
  });

  it('wraps a longitude panned round the world', () => {
    expect(wrapLongitude(190)).toBe(-170);
    expect(wrapLongitude(-190)).toBe(170);
    expect(wrapLongitude(12.5)).toBe(12.5);
  });
});
