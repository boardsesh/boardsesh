import { describe, it, expect } from 'vitest';
import {
  deriveGymCardModel,
  deriveGymRowModel,
  directionsUrl,
  websiteLink,
  type CardBoardInput,
  type GymModelContext,
} from '../card-model';
import { GYM_FINDER_COPY } from '../copy-keys';
import { LONDON, board, gym } from './fixtures';

const near: GymModelContext = { origin: LONDON, units: 'metric', locale: 'en-GB', backendOrigin: null };
const nowhere: GymModelContext = { origin: null, units: 'metric', locale: 'en-GB', backendOrigin: null };

const euston = gym('eustonwall', {
  name: 'EustonWall Climbing Centre',
  lat: 51.52653,
  lng: -0.13868,
  locality: 'Regents Place, London',
  runByGym: true,
  boards: [board('kilter', 'k'), board('tension', 'd')],
});

describe('deriveGymRowModel', () => {
  it('gives the row its badge, distance, board lines and footer', () => {
    const row = deriveGymRowModel(euston, near);
    expect(row).toMatchObject({ key: 'eustonwall', letters: 'KT', family: 'kilter', moreBoards: null });
    expect(row.distance).toEqual({ key: GYM_FINDER_COPY.distance.km, params: { value: '2.3' } });
    expect(row.boardLines.map((line) => line.label)).toEqual(['Kilter Original 12×12 with kickboard', 'Tension']);
    expect(row.footer).toEqual([{ text: 'Regents Place, London' }, { key: GYM_FINDER_COPY.row.runByGym }]);
  });

  it('hides the distance without an origin', () => {
    expect(deriveGymRowModel(euston, nowhere)).toMatchObject({ distance: null, distanceMeters: null });
  });

  it('says "About" for an approximate pin and "Under 100 m" when you are there', () => {
    expect(deriveGymRowModel({ ...euston, approximate: true }, near).distance?.key).toBe(
      GYM_FINDER_COPY.distance.aboutKm,
    );
    const here = deriveGymRowModel({ ...euston, lat: LONDON.lat, lng: LONDON.lng }, near);
    expect(here.distance).toEqual({ key: GYM_FINDER_COPY.distance.underM, params: { value: '100' } });
  });

  it('labels a home wall as one and says nothing about who runs a climber-listed gym', () => {
    expect(deriveGymRowModel({ ...euston, homeWall: true, locality: null }, near).footer).toEqual([
      { key: GYM_FINDER_COPY.row.homeWall },
    ]);
    expect(deriveGymRowModel({ ...euston, runByGym: false }, near).footer).toEqual([{ text: 'Regents Place, London' }]);
    expect(deriveGymRowModel({ ...euston, runByGym: false, locality: null }, near).footer).toEqual([]);
  });
});

describe('deriveGymCardModel', () => {
  const fetched: CardBoardInput[] = [
    {
      uuid: 'b1',
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      angle: 40,
      isAngleAdjustable: true,
      setupSource: 'KILTER_IMPORT',
    },
    {
      uuid: 'b2',
      boardType: 'tension',
      layoutId: 10,
      sizeId: 6,
      angle: 45,
      isAngleAdjustable: false,
      setupSource: 'AURORA_CRAWL',
    },
    {
      uuid: 'b3',
      boardType: 'kilter',
      layoutId: 8,
      sizeId: 21,
      angle: 40,
      isAngleAdjustable: true,
      setupSource: 'OWNER',
    },
    {
      uuid: 'b4',
      boardType: 'moonboard',
      layoutId: 2,
      sizeId: 1,
      angle: 40,
      isAngleAdjustable: true,
      setupSource: 'MOONBOARD_SYNC',
    },
    {
      uuid: 'b5',
      boardType: 'spray',
      layoutId: 500,
      sizeId: 500,
      angle: 30,
      isAngleAdjustable: false,
      setupSource: 'OWNER',
    },
  ];

  it('lists each board with where its setup came from, spray walls left out', () => {
    const card = deriveGymCardModel({ gym: euston, context: near, boards: fetched, boardsStatus: 'ready' });
    expect(
      card.boards.map((entry) => [
        entry.boardUuid,
        entry.line.label,
        entry.line.qualifiers.length,
        entry.provenance.key,
      ]),
    ).toEqual([
      ['b1', 'Kilter Original 12×12 with kickboard', 0, GYM_FINDER_COPY.card.sourceListing],
      ['b2', 'Tension Mirror 12×12', 1, GYM_FINDER_COPY.card.sourceListing],
      ['b3', 'Kilter Homewall 10×10', 0, GYM_FINDER_COPY.card.sourceOwner],
      // Brand only: the provenance line already says the setup is not confirmed.
      ['b4', 'MoonBoard', 0, GYM_FINDER_COPY.card.sourceNotConfirmed],
    ]);
    expect(card.boards[1].line.qualifiers[0]).toEqual({ key: GYM_FINDER_COPY.board.fixedAt, params: { angle: 45 } });
    expect(card.boardsHeading).toEqual({ key: GYM_FINDER_COPY.card.boards, params: { count: 4 } });
  });

  it.each([
    [0, { key: GYM_FINDER_COPY.board.fixed }],
    [-10, { key: GYM_FINDER_COPY.board.fixed }],
    [42.5, { key: GYM_FINDER_COPY.board.fixedAt, params: { angle: 43 } }],
  ])('never shows "fixed at 0°": a crawled fixed board at %s reads %j', (angle, qualifier) => {
    const card = deriveGymCardModel({
      gym: euston,
      context: near,
      boards: [{ ...fetched[1], angle }],
      boardsStatus: 'ready',
    });
    expect(card.boards[0].line.qualifiers).toEqual([qualifier]);
  });

  it('reads a listing state newer than this client as unknown', () => {
    const detail = { listingState: 'SOMETHING_NEW' as unknown as 'UNCLAIMED' };
    expect(deriveGymCardModel({ gym: euston, context: near, detail, boardsStatus: 'loading' }).listing).toBeNull();
  });

  it('reads a board as not confirmed when an older backend sends no setup source', () => {
    const card = deriveGymCardModel({
      gym: euston,
      context: near,
      boards: [{ ...fetched[0], setupSource: undefined }],
      boardsStatus: 'ready',
    });
    expect(card.boards[0].line.label).toBe('Kilter');
    expect(card.boards[0].provenance.key).toBe(GYM_FINDER_COPY.card.sourceNotConfirmed);
  });

  it('falls back to the snapshot boards, without [Use], while offline', () => {
    const card = deriveGymCardModel({ gym: euston, context: near, boards: null, boardsStatus: 'offline' });
    expect(card.boards.map((entry) => entry.boardUuid)).toEqual([null, null]);
    expect(card.boardsNotice).toEqual({ key: GYM_FINDER_COPY.card.boardsNeedConnection });
  });

  it('fills the listing, website and claim from the gym page read', () => {
    const card = deriveGymCardModel({
      gym: { ...euston, runByGym: false },
      context: near,
      detail: { listingState: 'UNCLAIMED', website: 'https://www.eustonwall.co.uk/visit', canClaim: true },
      boardsStatus: 'loading',
    });
    expect(card.listing).toEqual({ key: GYM_FINDER_COPY.card.unclaimed });
    expect(card.website).toEqual({ url: 'https://www.eustonwall.co.uk/visit', label: 'eustonwall.co.uk' });
    expect(card.claim).toEqual({ key: GYM_FINDER_COPY.card.claim });
    expect(card.subtitle).toEqual([
      { key: GYM_FINDER_COPY.distance.km, params: { value: '2.3' } },
      { text: 'Regents Place, London' },
    ]);
  });

  it('knows "Run by the gym" from the snapshot before the read lands, and nothing else', () => {
    expect(deriveGymCardModel({ gym: euston, context: near, boardsStatus: 'loading' }).listing).toEqual({
      key: GYM_FINDER_COPY.card.runByGym,
    });
    expect(
      deriveGymCardModel({ gym: { ...euston, runByGym: false }, context: near, boardsStatus: 'loading' }).listing,
    ).toBeNull();
  });

  it('hides Directions for an approximate pin and says why', () => {
    const exact = deriveGymCardModel({ gym: euston, context: near, boardsStatus: 'loading' });
    expect(exact.directionsTo).toEqual({ lat: 51.52653, lng: -0.13868 });
    expect(exact.approximateNotice).toBeNull();
    const approximate = deriveGymCardModel({
      gym: { ...euston, approximate: true },
      context: near,
      boardsStatus: 'loading',
    });
    expect(approximate.directionsTo).toBeNull();
    expect(approximate.approximateNotice).toEqual({ key: GYM_FINDER_COPY.card.approximate });
  });
});

describe('websiteLink', () => {
  it.each([
    ['eustonwall.co.uk', { url: 'https://eustonwall.co.uk', label: 'eustonwall.co.uk' }],
    ['http://WWW.Example.com?x=1', { url: 'http://WWW.Example.com?x=1', label: 'example.com' }],
    ['javascript:alert(1)', null],
    ['not a website', null],
    ['', null],
    [null, null],
  ])('%s', (input, expected) => {
    expect(websiteLink(input)).toEqual(expected);
  });
});

describe('directionsUrl', () => {
  const to = { lat: 51.52653, lng: -0.13868 };
  it('opens the platform maps app', () => {
    expect(directionsUrl('ios', to)).toBe('maps://?daddr=51.52653,-0.13868');
    expect(directionsUrl('android', to, 'EustonWall & Co')).toBe(
      'geo:51.52653,-0.13868?q=51.52653,-0.13868(EustonWall%20%26%20Co)',
    );
    expect(directionsUrl('web', to)).toBe('https://www.google.com/maps/dir/?api=1&destination=51.52653,-0.13868');
  });
});
