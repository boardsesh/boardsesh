import { describe, expect, it, vi } from 'vitest';
import { beginBetaShare, claimBetaShare } from '../share-beta-intent';

let generation = 1;
vi.mock('../auth-store', () => ({
  captureAuthCredentialGeneration: () => generation,
  isAuthCredentialGenerationCurrent: (received: number) => generation === received,
}));

const reel = 'https://www.instagram.com/reel/abc/';
const other = 'https://www.instagram.com/reel/xyz/';

describe('native Instagram share', () => {
  it('permits only the matching post and share once, ignoring URL tracking parameters', () => {
    const { shareId } = beginBetaShare(reel + '?igsh=abc%3D%3D', 'native');
    expect(claimBetaShare(other, shareId)()).toBe(false);
    expect(claimBetaShare(reel, 'unrelated')()).toBe(false);
    expect(claimBetaShare(reel + '?igsh=abc==', shareId)()).toBe(true);
    expect(claimBetaShare(reel, shareId)()).toBe(false);
  });

  it('expires when a newer share arrives or the user signs out', () => {
    const first = claimBetaShare(reel, beginBetaShare(reel, 'native').shareId);
    expect(first()).toBe(true);
    const second = claimBetaShare(other, beginBetaShare(other, 'native').shareId);
    expect(first()).toBe(false);
    expect(second()).toBe(true);
    generation += 1;
    expect(second()).toBe(false);
  });

  it('keeps TikTok and post-login replay manual', () => {
    const tiktok = 'https://vm.tiktok.com/abc/';
    expect(claimBetaShare(tiktok, beginBetaShare(tiktok, 'native').shareId)()).toBe(false);
    expect(claimBetaShare(reel, beginBetaShare(reel, 'replay').shareId)()).toBe(false);
  });
});
