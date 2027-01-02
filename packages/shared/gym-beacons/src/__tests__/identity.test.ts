import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BOARDSESH_BEACON_NAMESPACE,
  beaconLookupKey,
  createBoardseshBeaconUid,
  isCommonIdentity,
  isGymBeaconFileV1,
  normalizeBeaconName,
  normalizeEddystoneUid,
  parseBeaconIdentity,
  type BeaconKind,
} from '../index';

const UID = `${BOARDSESH_BEACON_NAMESPACE}5f02c81e9ab4`;
const sha256Hex = (text: string) => createHash('sha256').update(text).digest('hex');
const isCommon = (kind: BeaconKind, identity: string) => isCommonIdentity(parseBeaconIdentity(kind, identity)!);

it('derives the namespace from our domain, as the Eddystone spec says', () => {
  expect(BOARDSESH_BEACON_NAMESPACE).toBe(createHash('sha1').update('boardsesh.com').digest('hex').slice(0, 20));
});

describe('normalizeEddystoneUid', () => {
  it.each([
    UID,
    UID.toUpperCase(),
    ` ${UID} `,
    `0x${UID.slice(0, 20)} 0x${UID.slice(20)}`,
    UID.match(/../g)!.join(':'),
  ])('reads %s', (typed) => expect(normalizeEddystoneUid(typed)).toBe(UID));
  it.each(['', UID.slice(1), `${UID}0`, UID.replace('3', 'g')])('refuses %j', (typed) =>
    expect(normalizeEddystoneUid(typed)).toBeNull(),
  );
});

describe('normalizeBeaconName', () => {
  it('drops padding and keeps the case', () => {
    expect(normalizeBeaconName('  [TV]  Samsung 7\u200b Series\u0000\u0000')).toBe('[TV] Samsung 7 Series');
  });
  it.each(['', 'TV', '\u0000\u0000\u0000', 'x'.repeat(65)])('refuses %j', (name) =>
    expect(normalizeBeaconName(name)).toBeNull(),
  );
});

describe('isCommonIdentity', () => {
  it.each(['[TV] Samsung 7 Series (55)', 'LG webOS TV UP7500', 'BlueCharm_124', 'Front-facade', 'Beacon-000000'])(
    'name %s needs a second sign',
    (name) => expect(isCommon('name', name)).toBe(true),
  );
  it.each(['ShellyPlug-a8032abe54dc', 'KBPro_492817', 'Sign #7F03A2'])('name %s counts alone', (name) =>
    expect(isCommon('name', name)).toBe(false),
  );
  it('trusts an ID of ours', () => {
    expect(isCommon('eddystone', UID)).toBe(false);
    expect(
      isCommon(
        'eddystone',
        createBoardseshBeaconUid(() => Uint8Array.of(9, 200, 31, 4, 77, 250)),
      ),
    ).toBe(false);
  });
  it.each([
    ['a factory namespace', '6b6b6d636e2e636f6d015f02c81e9ab4'],
    ['a sample namespace', 'edd1ebeac04e5defa0175f02c81e9ab4'],
    ['a counted instance', `${BOARDSESH_BEACON_NAMESPACE}000000000001`],
    ['zeros', '0'.repeat(32)],
    ['a repeated instance', `${BOARDSESH_BEACON_NAMESPACE}ffffffffffff`],
  ])('treats %s as common', (_, uid) => expect(isCommon('eddystone', uid)).toBe(true));
});

it('makes an ID from 6 bytes and nothing else', () => {
  expect(createBoardseshBeaconUid(() => Uint8Array.of(0, 1, 2, 3, 4, 255))).toBe(
    `${BOARDSESH_BEACON_NAMESPACE}0001020304ff`,
  );
  expect(() => createBoardseshBeaconUid(() => new Uint8Array(4))).toThrow();
});

it('names a device by kind and identity', () => {
  const key = beaconLookupKey({ kind: 'name', identity: UID }, sha256Hex);
  expect(key).toMatch(/^[0-9a-f]{16}$/);
  expect(beaconLookupKey({ kind: 'eddystone', identity: UID }, sha256Hex)).not.toBe(key);
});

it('checks the envelope', () => {
  expect(isGymBeaconFileV1({ v: 1, generatedAt: '', gyms: [], beacons: [], later: 1 })).toBe(true);
  expect(isGymBeaconFileV1({ v: 2, generatedAt: '', gyms: [], beacons: [] })).toBe(false);
  expect(isGymBeaconFileV1(null)).toBe(false);
});
