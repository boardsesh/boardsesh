// The picker card's Expand hands its view to the full-screen map (#8961):
// centre, zoom in the shared map maths, and board types, as route params.
import { describe, expect, it } from 'vitest';
import { gymMapStartBoardTypes, gymMapStartCamera, gymMapStartParams } from '../gym-map-start';

const SHEFFIELD = { latitude: 53.3811, longitude: -1.4701 };

describe('gymMapStartParams', () => {
  it("converts an iOS card's zoom to the shared tile zoom for its width", () => {
    // Apple Maps' zoom spans the whole view: a 512 pt card is one level below 256-pt tiles.
    const params = gymMapStartParams({ center: SHEFFIELD, nativeZoom: 10, mapWidth: 512, platform: 'ios' });
    expect(params).toEqual({ lat: '53.38110', lng: '-1.47010', zoom: '11.00' });
  });

  it("keeps Android's zoom, which is already tile zoom", () => {
    expect(gymMapStartParams({ center: SHEFFIELD, nativeZoom: 10, mapWidth: 512, platform: 'android' }).zoom).toBe(
      '10.00',
    );
  });

  it('passes finder board types once each, and nothing without a centre or types', () => {
    expect(
      gymMapStartParams({
        center: null,
        mapWidth: 370,
        platform: 'ios',
        boardTypes: ['kilter', 'spray', 'kilter', 'tension'],
      }),
    ).toEqual({ boardType: 'kilter,tension' });
    expect(gymMapStartParams({ center: null, mapWidth: 370, platform: 'ios' })).toEqual({});
  });
});

describe('gymMapStartCamera', () => {
  it('reads back what the card sent', () => {
    const params = gymMapStartParams({ center: SHEFFIELD, nativeZoom: 10, mapWidth: 512, platform: 'ios' });
    expect(gymMapStartCamera(params, 12)).toEqual({ ...SHEFFIELD, zoom: 11 });
  });

  it('takes the fallback zoom without one and clamps a wild one', () => {
    expect(gymMapStartCamera({ lat: '53.3811', lng: '-1.4701' }, 12)?.zoom).toBe(12);
    expect(gymMapStartCamera({ lat: '53.3811', lng: '-1.4701', zoom: '40' }, 12)?.zoom).toBe(18);
  });

  it.each([{}, { lat: '53.38' }, { lat: 'north', lng: '0' }, { lat: '95', lng: '0' }, { lat: '0', lng: '200' }])(
    'opens as usual without a usable centre: %o',
    (params) => {
      expect(gymMapStartCamera(params, 12)).toBeNull();
    },
  );
});

describe('gymMapStartBoardTypes', () => {
  it('keeps finder types once each, in order', () => {
    expect(gymMapStartBoardTypes('tension,kilter,spray,tension')).toEqual(['tension', 'kilter']);
    expect(gymMapStartBoardTypes(undefined)).toEqual([]);
  });

  it('reads a repeated param (?boardType=kilter&boardType=tension) without throwing', () => {
    expect(gymMapStartBoardTypes(['kilter', 'tension'])).toEqual(['kilter', 'tension']);
    expect(gymMapStartBoardTypes(['kilter,moonboard', 'nope', 'kilter'])).toEqual(['kilter', 'moonboard']);
    expect(gymMapStartBoardTypes([])).toEqual([]);
  });

  it('opens nowhere in particular on a repeated centre or zoom', () => {
    expect(gymMapStartCamera({ lat: ['51.5', '53.4'], lng: '-0.12' }, 12)).toBeNull();
    expect(gymMapStartCamera({ lat: '51.5', lng: '-0.12', zoom: ['9', '14'] }, 12)).toEqual({
      latitude: 51.5,
      longitude: -0.12,
      zoom: 12,
    });
  });
});
