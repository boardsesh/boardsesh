import { describe, expect, it } from 'vite-plus/test';
import { PARTNER_RENDER_VERSION } from '@boardsesh/board-render/partner-version';
import { PARTNER_SECRET_MAX_VERSION, parsePartnerSecrets } from '../auth/partner/configuration';
import {
  IMAGE_TOKEN_FORMAT,
  MAX_IMAGE_TOKEN_LENGTH,
  climbImageExpiresAt,
  climbImageLastValidDay,
  isClimbImageExpired,
  openClimbImageToken,
  sealClimbImageToken,
  type ClimbImageClaims,
} from '../handlers/public-api/image-token';

const current = { version: 7, value: 'image-token-test-secret-current-0123456789abcdef' };
const previous = { version: 6, value: 'image-token-test-secret-previous-0123456789abcdef' };

const claims: ClimbImageClaims = {
  climbUuid: 'F01419D2D5844E6E80E2DCE1A7BCB4BA',
  boardName: 'kilter',
  layoutId: 1,
  sizeId: 10,
  setIds: [1, 20],
  mirrored: false,
  preset: 'thumbnail',
  format: 'webp',
  theme: 'light',
  angle: null,
  renderVersion: PARTNER_RENDER_VERSION,
  clientId: 'partner-client-0123456789',
  lastValidDay: '2026-12-08',
};

const cardClaims: ClimbImageClaims = { ...claims, preset: 'card', format: 'png', theme: 'dark', angle: 40 };

/** The token with one character of its sealed part changed. */
function flipOneCharacter(token: string, position: number): string {
  const characters = token.split('');
  characters[position] = characters[position] === 'A' ? 'B' : 'A';
  return characters.join('');
}

describe('climb image tokens', () => {
  it('opens to the claims it sealed, for a board image and a card', () => {
    // A card at any angle a tick can hold, down to Grasshopper's -5 degree slab.
    const slabCard: ClimbImageClaims = { ...cardClaims, boardName: 'grasshopper', angle: -5 };
    for (const sealedClaims of [
      claims,
      cardClaims,
      slabCard,
      { ...cardClaims, angle: -90 },
      { ...cardClaims, angle: 90 },
    ]) {
      const token = sealClimbImageToken(sealedClaims, [current]);

      expect(token).toMatch(IMAGE_TOKEN_FORMAT);
      expect(token.startsWith('i1.7.')).toBe(true);
      expect(openClimbImageToken(token, [current])).toEqual({ status: 'ok', claims: sealedClaims });
    }
  });

  it('seals the same image for the same app on the same day to the same token', () => {
    const first = sealClimbImageToken(claims, [current]);

    expect(sealClimbImageToken({ ...claims }, [current])).toBe(first);
    // Set order and repeats do not change the board.
    expect(sealClimbImageToken({ ...claims, setIds: [20, 1, 20] }, [current])).toBe(first);
    expect(openClimbImageToken(first, [current])).toMatchObject({ claims: { setIds: [1, 20] } });
  });

  it('seals a different image, app or day to a different token with a different IV', () => {
    const base = sealClimbImageToken(claims, [current]);
    const variants = [
      { ...claims, clientId: 'another-client' },
      { ...claims, lastValidDay: '2026-12-09' },
      { ...claims, format: 'png' as const },
      { ...claims, mirrored: true },
    ].map((variant) => sealClimbImageToken(variant, [current]));
    const ivOf = (token: string) => Buffer.from(token.split('.')[2], 'base64url').subarray(0, 12).toString('hex');

    expect(new Set([base, ...variants]).size).toBe(5);
    expect(new Set([base, ...variants].map(ivOf)).size).toBe(5);
  });

  it('carries nothing about the climber', () => {
    expect(Object.keys(openClimbImageToken(sealClimbImageToken(claims, [current]), [current]))).toEqual([
      'status',
      'claims',
    ]);
    expect(Object.keys(claims).sort()).toEqual(
      [
        'angle',
        'boardName',
        'clientId',
        'climbUuid',
        'format',
        'lastValidDay',
        'layoutId',
        'mirrored',
        'preset',
        'renderVersion',
        'setIds',
        'sizeId',
        'theme',
      ].sort(),
    );
  });

  it('refuses a token changed anywhere in its sealed part', () => {
    const token = sealClimbImageToken(claims, [current]);
    const sealedStart = 'i1.7.'.length;
    const positions = [sealedStart, sealedStart + 13, Math.floor((sealedStart + token.length) / 2), token.length - 2];

    for (const position of positions) {
      expect(openClimbImageToken(flipOneCharacter(token, position), [current])).toEqual({ status: 'invalid' });
    }
    // Extra or altered trailing bits that the decoder would drop: one spelling per token.
    expect(openClimbImageToken(`${token}A`, [current])).toEqual({ status: 'invalid' });
    expect(openClimbImageToken(token.slice(0, -4), [current])).toEqual({ status: 'invalid' });
  });

  it('refuses a token moved to another secret version, and a token sealed with another secret', () => {
    const token = sealClimbImageToken(claims, [current]);
    const sameValueOtherVersion = { version: 6, value: current.value };

    // The version is associated data, so relabelling it breaks the tag.
    expect(openClimbImageToken(token.replace(/^i1\.7\./, 'i1.6.'), [sameValueOtherVersion, current])).toEqual({
      status: 'invalid',
    });
    // Same version number, different secret.
    expect(openClimbImageToken(token, [{ version: 7, value: previous.value }])).toEqual({ status: 'invalid' });
  });

  it('opens only the version spelled as it was sealed, so one image has one URL', () => {
    const token = sealClimbImageToken(claims, [current]);
    const sealedPart = token.slice('i1.7.'.length);

    for (const spelling of ['07', '007', '000000007']) {
      expect(openClimbImageToken(`i1.${spelling}.${sealedPart}`, [current])).toEqual({ status: 'invalid' });
    }
    // Not even as retired: a padded version of an unknown secret is not a URL we wrote.
    expect(openClimbImageToken(`i1.06.${sealedPart}`, [current])).toEqual({ status: 'invalid' });
    expect(openClimbImageToken(token, [current])).toEqual({ status: 'ok', claims });
  });

  it('calls a token under a retired secret retired, and still opens one under an older configured secret', () => {
    const underPrevious = sealClimbImageToken(claims, [previous]);

    expect(openClimbImageToken(underPrevious, [current])).toEqual({ status: 'retired' });
    expect(openClimbImageToken(underPrevious, [current, previous])).toEqual({ status: 'ok', claims });
    // The newest secret seals.
    expect(sealClimbImageToken(claims, [current, previous]).startsWith('i1.7.')).toBe(true);
  });

  it('refuses anything that is not a token, without decrypting it', () => {
    const token = sealClimbImageToken(claims, [current]);

    for (const raw of ['', 'i1', 'i1.7', 'i1.7.', 'c3.7.abc', 'i2.7.abc', 'i1.x.abc', 'i1.7.abc def', 'i1.7.AAAA']) {
      expect(openClimbImageToken(raw, [current])).toEqual({ status: 'invalid' });
    }
    expect(openClimbImageToken(`i1.7.${'A'.repeat(MAX_IMAGE_TOKEN_LENGTH)}`, [current])).toEqual({
      status: 'invalid',
    });
    expect(token.length).toBeLessThan(400);
  });

  it('refuses to seal claims it could not open', () => {
    expect(() => sealClimbImageToken({ ...claims, angle: 40 }, [current])).toThrow();
    expect(() => sealClimbImageToken({ ...cardClaims, angle: null }, [current])).toThrow();
    expect(() => sealClimbImageToken({ ...cardClaims, theme: 'light' }, [current])).toThrow();
    expect(() => sealClimbImageToken({ ...cardClaims, angle: 91 }, [current])).toThrow();
    expect(() => sealClimbImageToken({ ...cardClaims, angle: -91 }, [current])).toThrow();
    expect(() => sealClimbImageToken({ ...claims, climbUuid: 'not/a/uuid' }, [current])).toThrow();
    expect(() => sealClimbImageToken(claims, [])).toThrow(/No secret/);
  });

  it('names the largest secret version the configuration accepts', () => {
    const [largest] = parsePartnerSecrets(`${PARTNER_SECRET_MAX_VERSION}:${current.value}`);
    const token = sealClimbImageToken(claims, [largest]);

    expect(token.startsWith(`i1.${PARTNER_SECRET_MAX_VERSION}.`)).toBe(true);
    expect(openClimbImageToken(token, [largest])).toEqual({ status: 'ok', claims });
  });
});

describe('climb image expiry', () => {
  it('works through the next UTC day, so a URL lives 24 to 48 hours', () => {
    const justAfterMidnight = new Date('2026-12-07T00:00:00.000Z');
    const justBeforeMidnight = new Date('2026-12-07T23:59:59.999Z');

    for (const mintedAt of [justAfterMidnight, justBeforeMidnight]) {
      const lastValidDay = climbImageLastValidDay(mintedAt);
      const expiresAt = climbImageExpiresAt(lastValidDay);
      const lifetimeHours = (expiresAt.getTime() - mintedAt.getTime()) / 3_600_000;

      expect(lastValidDay).toBe('2026-12-08');
      expect(expiresAt.toISOString()).toBe('2026-12-09T00:00:00.000Z');
      expect(lifetimeHours).toBeGreaterThan(24);
      expect(lifetimeHours).toBeLessThanOrEqual(48);
    }
  });

  it('expires at midnight UTC after the last valid day, not a millisecond before', () => {
    expect(isClimbImageExpired(claims, new Date('2026-12-08T23:59:59.999Z'))).toBe(false);
    expect(isClimbImageExpired(claims, new Date('2026-12-09T00:00:00.000Z'))).toBe(true);
    expect(isClimbImageExpired(claims, new Date('2026-12-10T12:00:00.000Z'))).toBe(true);
  });
});
