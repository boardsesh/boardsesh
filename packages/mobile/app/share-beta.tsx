import { SHARED_EVENTS } from '@boardsesh/analytics';
import { matchesInstagramCaptionTitle } from '@boardsesh/climb-actions';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { isInstagramUrl } from '@boardsesh/shared-schema';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { Text } from '../src/components/Text';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { ShareBetaAscentRow } from '../src/components/share-beta/ShareBetaAscentRow';
import { ShareBetaView } from '../src/components/share-beta/ShareBetaView';
import { track } from '../src/lib/analytics';
import { extractGraphqlMessage } from '../src/lib/graphql/extract-error-message';
import {
  useAscentCaptionMatches,
  useAttachBetaLink,
  useBetaLinkPreview,
  useProfile,
  useUserAscentsFeed,
} from '../src/lib/graphql/hooks';
import { claimBetaShare } from '../src/lib/share-beta-intent';
import {
  buildShareBetaListItems,
  type ShareBetaAscentSource,
  type ShareBetaListItem,
} from '../src/lib/share-beta-list';
import { useAuth } from '../src/providers/auth-provider';
import { useTheme } from '../src/providers/theme-provider';
import { useToast } from '../src/providers/toast-provider';
import { spacing } from '../src/theme/tokens';

// Keep the ascents query from refiring on every keystroke; commit the search
// term after a short pause.
const SEARCH_DEBOUNCE_MS = 300;

function ShareBetaScreen() {
  const { link = '', shareId } = useLocalSearchParams<{ link?: string; shareId?: string }>();
  // Warm shares reuse the modal via setParams. Give each its own search,
  // one-shot match and mutation observer, even for another share of the same URL.
  return <ShareBetaPicker key={`${shareId ?? ''}:${link}`} link={link} shareId={shareId} />;
}

function ShareBetaPicker({ link, shareId }: { link: string; shareId?: string }) {
  const navigation = useNavigation();
  const { t } = useTranslation('session');
  const { systemColors, brandColors } = useTheme();
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const { data: profile, isError: profileError, isPaused: profilePaused } = useProfile();
  const attach = useAttachBetaLink();

  // Best-effort: fetch the reel's thumbnail + caption so we can preview the post
  // and auto-match the climb. Never blocks the manual picker.
  const preview = useBetaLinkPreview(link);
  const caption = preview.data?.caption ?? null;
  const thumbnail = preview.data?.thumbnail ?? null;
  // The preview already resolved an Instagram /share/ handle to the reel permalink;
  // attach that so a second resolution during a brief Instagram outage can't fail.
  const attachLink = preview.data?.link ?? link;

  const [searchText, setSearchText] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  useEffect(() => {
    const handle = setTimeout(() => setCommittedQuery(searchText.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [searchText]);
  const isSearching = committedQuery.length > 0;

  // attachBetaLink rejections shown inline (not via toast): this is a native
  // modal, so a toast renders behind the sheet where the user never sees it.
  const [attachError, setAttachError] = useState<string | null>(null);

  const currentShare = useRef<(() => boolean) | null>(null);
  const manualOnly = useRef(false);
  const submitting = useRef(false);
  const chooseManually = useCallback(() => {
    manualOnly.current = true;
  }, []);

  useEffect(() => {
    currentShare.current ??= claimBetaShare(link, shareId);
    if (!link) {
      router.back();
    }
  }, [link, router, shareId]);

  // statusMode 'both' so projects/attempts show too (people post beta of climbs
  // they're still working). climbName filters the user's *logged* climbs when
  // searching; the row shape is identical either way.
  const feedInput = useMemo(
    () =>
      committedQuery ? ({ statusMode: 'both', climbName: committedQuery } as const) : ({ statusMode: 'both' } as const),
    [committedQuery],
  );
  const feed = useUserAscentsFeed(profile?.id, feedInput);
  // Memoized so the identity is stable while the query data is unchanged —
  // keeps the caption→suggestion de-dup below from recomputing every render.
  const items = useMemo(() => feed.data?.pages.flatMap((page) => page.userAscentsFeed.items) ?? [], [feed.data]);

  // "Suggested" section: the backend matches the reel caption against the user's
  // entire logbook and returns full ascent rows (with board art) — so a climb
  // older than this feed page still surfaces. Suppressed while searching; the
  // user's query drives the list then.
  const matches = useAscentCaptionMatches(profile?.id, isSearching ? null : caption);
  const suggestions = useMemo(() => (isSearching ? [] : (matches.data ?? [])), [isSearching, matches.data]);

  const handleEndReached = useCallback(() => {
    if (feed.hasNextPage && !feed.isFetchingNextPage) {
      void feed.fetchNextPage();
    }
  }, [feed]);

  // Boolean, not the caption text — the event must never carry post content.
  const hasCaption = caption != null;

  const handleAttach = useCallback(
    (ascent: AscentFeedItem, source: ShareBetaAscentSource | 'automatic') => {
      if (!link || submitting.current || attach.isPending || !navigation.isFocused()) {
        return;
      }
      manualOnly.current = true;
      submitting.current = true;
      setAttachError(null);
      attach.mutate(
        {
          boardType: ascent.boardType,
          climbUuid: ascent.climbUuid,
          link: attachLink,
          angle: ascent.angle,
          tickUuid: ascent.uuid,
        },
        {
          onSuccess: () => {
            if (!navigation.isFocused() || (source === 'automatic' && !currentShare.current?.())) {
              return;
            }
            track(SHARED_EVENTS.BetaAttached, {
              source,
              boardType: ascent.boardType,
              viaSearch: isSearching,
              hasCaption,
            });
            const success = t('mobile.betaVideos.attachSuccess');
            showToast(source === 'automatic' ? `${success} · ${ascent.climbName}` : success, 'success');
            router.back();
          },
          onError: (error: unknown) => {
            submitting.current = false;
            if (source === 'automatic' && !currentShare.current?.()) {
              return;
            }
            // Surface the backend message verbatim — it carries the useful
            // guidance ("post isn't available", "already attached to <climb>",
            // "temporarily blocking us"). Show it INLINE, not as a toast: the
            // modal stays open so the user can pick another climb, and a toast
            // would render behind the sheet where they'd never see it.
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            setAttachError(extractGraphqlMessage(error) ?? t('mobile.betaVideos.attachError'));
          },
        },
      );
    },
    [attach, attachLink, hasCaption, isSearching, link, navigation, router, showToast, t],
  );

  // A paused query may still expose a cached match. Once we fall back to
  // manual selection, a reconnect or foreground refetch must never auto-save.
  const lookupFailed =
    profileError ||
    profilePaused ||
    preview.isPaused ||
    preview.isError ||
    (preview.isSuccess && !caption) ||
    matches.isPaused ||
    matches.isError;
  const lookupReady =
    profile?.id && !preview.isFetching && preview.isSuccess && !matches.isFetching && matches.isSuccess;

  useEffect(() => {
    if (manualOnly.current || !currentShare.current?.()) {
      return;
    }
    if (lookupFailed || !isAuthenticated) {
      manualOnly.current = true;
      return;
    }
    if (!lookupReady) {
      return;
    }
    manualOnly.current = true;
    const [ascent] = suggestions;
    if (
      caption &&
      isInstagramUrl(attachLink) &&
      suggestions.length === 1 &&
      (ascent.status === 'send' || ascent.status === 'flash') &&
      matchesInstagramCaptionTitle(caption, ascent)
    ) {
      handleAttach(ascent, 'automatic');
    }
  }, [attachLink, caption, handleAttach, isAuthenticated, lookupFailed, lookupReady, suggestions]);

  const renderItem = useCallback(
    ({ item }: { item: ShareBetaListItem }) => {
      if (item.kind === 'section') {
        const suggested = item.source === 'suggested';
        return (
          <Text
            emphasized
            variant="footnote"
            color={suggested ? brandColors.primary : systemColors.secondaryLabel}
            style={styles.sectionLabel}
            accessibilityRole="header"
          >
            {suggested ? t('mobile.betaVideos.shareSuggestedTitle') : t('mobile.betaVideos.shareOtherAscents')}
          </Text>
        );
      }
      return <ShareBetaAscentRow ascent={item.ascent} source={item.source} onActivate={handleAttach} />;
    },
    [brandColors.primary, handleAttach, systemColors.secondaryLabel, t],
  );

  // One flat, fully virtualized list: section headers + suggested rows + the
  // browse rows, with a suggested climb dropped from the browse section so a
  // recent + matched climb isn't listed twice.
  const listItems = useMemo(
    () => buildShareBetaListItems({ ascents: items, suggestions, isSearching }),
    [isSearching, items, suggestions],
  );
  return (
    <ShareBetaView
      isAuthenticated={isAuthenticated}
      onSignIn={() => router.replace('/auth/login')}
      onClose={() => {
        chooseManually();
        router.back();
      }}
      onManualInteraction={chooseManually}
      thumbnail={thumbnail}
      caption={caption}
      link={link}
      previewLoading={
        !searchText && !lookupFailed && (preview.isFetching || matches.isFetching || (!!caption && !profile?.id))
      }
      searchText={searchText}
      onSearchChange={(text) => {
        chooseManually();
        setSearchText(text);
      }}
      attachError={attachError}
      attaching={attach.isPending}
      loading={!profile?.id || feed.isPending}
      loadingMore={feed.isFetchingNextPage}
      listItems={listItems}
      renderItem={renderItem}
      handleEndReached={handleEndReached}
      isSearching={isSearching}
    />
  );
}

const styles = StyleSheet.create({
  sectionLabel: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    paddingBottom: spacing[1],
  },
});

// iOS presents this route as a native modal, above the launch update
// placeholder, and a URL can open it on a cold start. Held until launch is
// ready so a gate reload cannot land mid-tap (#6006).
export default holdUntilLaunchReady(ShareBetaScreen);
