import { deferConsentDestination } from '../lib/consent-navigation';
import { useConsentSettled } from '../lib/consent-hooks';
import { getConsentSnapshot } from '../lib/consent-state';
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { useRouter, useSegments } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { reportHandledError } from '../lib/error-reporting';
import { useShareIntent, type ShareIntent } from 'expo-share-intent';
import { useTranslation } from 'react-i18next';
import { isBetaVideoUrl } from '@boardsesh/shared-schema';
import { useOpenSharedVideo } from '../components/share-video/use-open-shared-video';
import { incomingVideo } from '../lib/share-video/incoming-video';
import { receiveVideo } from '../lib/share-video/receive-video';
import { useAuth } from './auth-provider';
import { HighlightShareProvider } from './highlight-share-provider';
import { useToast } from './toast-provider';

// Stash for a beta link shared before sign-in. Mirrors DeepLinkProvider's
// PENDING_JOIN_KEY: the auth gate redirects an unauthenticated launch to
// /auth/login (and the OAuth round-trip backgrounds the app), so we persist the
// link and replay it once auth flips true. resetOnBackground is off too, but the
// stash is the durable path across the login redirect.
const PENDING_SHARE_KEY = 'boardsesh_pending_share_link';

// Strip caption punctuation and joined emoji, preserving slashes and query padding.
function cleanCaptionLink(token: string): string {
  return token.replace(/[\p{So}\p{Sk}\p{Cf}\uFE0F.,;:!?…。，、；：！？]+$/u, '');
}

/**
 * Expo can skip a parenthesized link or truncate a query when it infers
 * webUrl from Android's EXTRA_TEXT. Read captions in their original order.
 */
export function extractSharedLink(shareIntent: Pick<ShareIntent, 'webUrl' | 'text'> | null): string | null {
  const webUrl = shareIntent?.webUrl?.trim();
  const text = shareIntent?.text?.trim() ?? '';
  // iOS mirrors its structured URL into text. Keep query and fragment
  // punctuation intact, and prefer a separate URL over unrelated text.
  if (webUrl && (!text.includes(webUrl) || (text === webUrl && /[?#]/.test(webUrl))) && isBetaVideoUrl(webUrl)) {
    return webUrl;
  }

  // Split only before another URL so query values like ?tags=a,b survive.
  const caption = text.replace(/[.,;:!?](?=https?:\/\/)/giu, ' ');
  for (const [token] of caption.matchAll(/https?:\/\/[^\s\p{Pe}\p{Pi}\p{Pf}>"'…。，、；：！？—–]+/giu)) {
    const link = cleanCaptionLink(token);
    if (isBetaVideoUrl(link)) {
      return link;
    }
  }
  return null;
}

/**
 * Share-target receiver for the beta-video flow. Reads links shared into the app
 * from another app's share sheet (Instagram / TikTok) via expo-share-intent and
 * routes to the /share-beta picker. Attaching happens on that screen — this
 * provider never writes. A video goes to "Which climb?" (/share-video) instead.
 *
 * Auth survival mirrors DeepLinkProvider: a link that arrives while signed out is
 * stashed in AsyncStorage and replayed once `useAuth().isAuthenticated` flips
 * true. Non-beta URLs are rejected with a toast and never routed.
 */
export function ShareTargetProvider({ children, recordedSession }: { children: ReactNode; recordedSession?: boolean }) {
  const consentSettled = useConsentSettled();
  const router = useRouter();
  const segments = useSegments();
  const { isAuthenticated } = useAuth();
  const { t } = useTranslation('session');
  const { showToast } = useToast();

  // Whether the /share-beta modal is the focused route, read by the navigate
  // handler without resubscribing. `includes` (not segments[0]) so a future
  // route-group nesting can't silently break the reuse check.
  const onShareBetaRef = useRef(false);
  onShareBetaRef.current = segments.includes('share-beta');
  // resetOnBackground defaults to true; turn it off so the OAuth round-trip
  // (which backgrounds the app) can't wipe a share before we've consumed it.
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent({ resetOnBackground: false });

  // Latest auth state for the async handlers, so the receive effect can read it
  // without resubscribing on every auth change.
  const isAuthenticatedRef = useRef(isAuthenticated);
  isAuthenticatedRef.current = isAuthenticated;

  useOpenSharedVideo();

  const navigateToShare = useCallback(
    (link: string) => {
      if (deferConsentDestination(`/share-beta?link=${encodeURIComponent(link)}`)) {
        return;
      }
      // If the share modal is already open (rapid successive shares, or the
      // post-login replay landing on it), swap the link in place instead of
      // pushing a second modal. Each shared reel carries a different `link`, so
      // router.navigate would stack a fresh /share-beta rather than reuse the
      // open one — that stacking is what made the app sluggish. share-beta.tsx
      // reacts to the updated `link` param.
      if (onShareBetaRef.current) {
        router.setParams({ link });
        return;
      }
      router.navigate({ pathname: '/share-beta', params: { link } });
    },
    [router],
  );

  const handleLink = useCallback(
    async (link: string) => {
      if (isAuthenticatedRef.current && getConsentSnapshot().settled) {
        navigateToShare(link);
        return;
      }
      // Signed out: stash it for replay after login. The auth gate is about to
      // redirect to /auth/login.
      try {
        await AsyncStorage.setItem(PENDING_SHARE_KEY, link);
      } catch (error) {
        if (__DEV__) {
          console.warn('[share-target] failed to stash pending share', error);
        }
        reportHandledError(error, { tags: { source: 'share-target', op: 'stash-pending-share' } });
      }
    },
    [navigateToShare],
  );

  // React to an incoming share. Capture the link, then reset the native module
  // so the same share isn't re-processed; resetting also flips hasShareIntent
  // false, so this effect short-circuits on the next run rather than looping.
  useEffect(() => {
    if (!hasShareIntent) {
      return;
    }
    const video = incomingVideo(shareIntent.files);
    if (video) {
      resetShareIntent();
      receiveVideo(video, isAuthenticatedRef.current);
      return;
    }
    const link = extractSharedLink(shareIntent);
    resetShareIntent();
    if (!link) {
      showToast(t('mobile.betaVideos.urlInvalid'), 'error');
      return;
    }
    void handleLink(link);
  }, [hasShareIntent, shareIntent, resetShareIntent, handleLink, showToast, t]);

  // Replay a pending share once authenticated (post-login, or a link received
  // while signed out). Clears the stash on consume so it fires exactly once.
  useEffect(() => {
    if (!isAuthenticated || !consentSettled) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const pendingLink = await AsyncStorage.getItem(PENDING_SHARE_KEY);
        if (cancelled || !pendingLink) {
          return;
        }
        await AsyncStorage.removeItem(PENDING_SHARE_KEY);
        if (isBetaVideoUrl(pendingLink)) {
          navigateToShare(pendingLink);
        }
      } catch (error) {
        if (__DEV__) {
          console.warn('[share-target] failed to consume pending share', error);
        }
        reportHandledError(error, { tags: { source: 'share-target', op: 'consume-pending-share' } });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, navigateToShare, consentSettled]);

  return recordedSession ? <>{children}</> : <HighlightShareProvider>{children}</HighlightShareProvider>;
}
