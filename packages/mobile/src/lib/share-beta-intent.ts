import { isInstagramShareUrl, isInstagramUrl } from '@boardsesh/shared-schema';
import { randomUUID } from 'expo-crypto';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from './auth-store';

// /share-beta is also reachable by URL. Only a share delivered by the native
// provider can authorize an automatic write, once, on the receiving account.
let pending: { shareId: string; link: string; generation: number } | undefined;
let latestShareId: string | undefined;

// Expo Router can decode tracking parameters when it swaps an open modal's
// params. The host and path identify the Instagram post or share handle.
function instagramPath(link: string) {
  return link.split(/[?#]/, 1)[0];
}

export function beginBetaShare(link: string, source: 'native' | 'replay') {
  const shareId = randomUUID();
  latestShareId = shareId;
  pending =
    source === 'native' && (isInstagramUrl(link) || isInstagramShareUrl(link))
      ? { shareId, link: instagramPath(link), generation: captureAuthCredentialGeneration() }
      : undefined;
  return { link, shareId };
}

export function claimBetaShare(link: string, shareId: string | undefined): () => boolean {
  if (!pending || pending.shareId !== shareId || pending.link !== instagramPath(link)) {
    return () => false;
  }
  const { generation } = pending;
  pending = undefined;
  return () => latestShareId === shareId && isAuthCredentialGenerationCurrent(generation);
}
