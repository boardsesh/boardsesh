import { isAuthCredentialGenerationCurrent } from '../auth-store';

/** See `recap-share-image.ts`. In a browser the Web Share API answers `shared` or `dismissed`. */
export type RecapImageShareOutcome = 'shared' | 'dismissed' | 'opened';

export type ShareRecapImageInput = {
  url: string;
  title: string;
  generation: number;
  shouldOpen: () => boolean;
};

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/** The card as a file, or null when the browser cannot fetch it (another origin without CORS). */
async function fetchCard(url: string): Promise<File | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      return null;
    }
    const blob = await response.blob();
    return new File([blob], 'boardsesh-recap.png', { type: 'image/png' });
  } catch {
    return null;
  }
}

/**
 * The browser app: the image through the Web Share API where the browser can share files, else
 * the link through it, else the card opened in a new tab for the climber to save.
 */
export async function shareRecapImage({
  url,
  title,
  generation,
  shouldOpen,
}: ShareRecapImageInput): Promise<RecapImageShareOutcome> {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') {
    throw new Error('Sharing needs a browser');
  }
  const card = typeof navigator.canShare === 'function' ? await fetchCard(url) : null;
  if (!isAuthCredentialGenerationCurrent(generation)) {
    throw new Error('Account changed while the recap card downloaded');
  }
  if (!shouldOpen()) {
    return 'dismissed';
  }
  const data: ShareData | null = card && navigator.canShare({ files: [card] }) ? { files: [card], title } : null;
  const share = data ?? (typeof navigator.share === 'function' ? { url, title } : null);
  if (!share) {
    window.open(url, '_blank', 'noopener');
    return 'opened';
  }
  try {
    await navigator.share(share);
    return 'shared';
  } catch (error) {
    if (isAbort(error)) {
      return 'dismissed';
    }
    throw error;
  }
}
