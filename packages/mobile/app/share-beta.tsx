import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { isBetaVideoUrl, isTikTokUrl } from '@boardsesh/shared-schema';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { Text } from '../src/components/Text';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { PublicationAudiencePicker } from '../src/components/privacy/PublicationAudiencePicker';
import { usePublicationAudience } from '../src/components/privacy/use-publication-audience';
import { ShareBetaAscentRow } from '../src/components/share-beta/ShareBetaAscentRow';
import { ShareBetaLogAscentSheet } from '../src/components/share-beta/ShareBetaLogAscentSheet';
import { ShareBetaView } from '../src/components/share-beta/ShareBetaView';
import { useIsOffline } from '../src/hooks/use-is-offline';
import { usePrivacyCredentialScope } from '../src/hooks/use-privacy-scoped-state';
import {
  betaClimbTarget,
  betaPublication,
  betaTargetFromAscent,
  type BetaAttachmentParams,
  type BetaClimbTarget,
} from '../src/lib/beta-attachment-route';
import { track } from '../src/lib/analytics';
import { extractGraphqlCode, extractGraphqlMessage } from '../src/lib/graphql/extract-error-message';
import {
  useAscentCaptionMatches,
  useAttachBetaLink,
  useBetaLinkPreview,
  useProfile,
  useUserAscentsFeed,
} from '../src/lib/graphql/hooks';
import { getCredentialGeneration } from '../src/lib/privacy/privacy-cache';
import {
  buildShareBetaListItems,
  type ShareBetaAscentSource,
  type ShareBetaListItem,
} from '../src/lib/share-beta-list';
import { useAuth } from '../src/providers/auth-provider';
import { useTheme } from '../src/providers/theme-provider';
import { useToast } from '../src/providers/toast-provider';
import { spacing } from '../src/theme/tokens';

const SEARCH_DEBOUNCE_MS = 300;

/** Both pasted links and OS shares use the same ascent picker. */
function ShareBetaScreen() {
  const params = useLocalSearchParams<BetaAttachmentParams>();
  const credentialScope = usePrivacyCredentialScope();
  return <ShareBetaPicker key={`${credentialScope}:${JSON.stringify(params)}`} params={params} />;
}

function ShareBetaPicker({ params }: { params: BetaAttachmentParams }) {
  const link = params.link ?? '';
  const [initialTarget] = useState(() => betaClimbTarget(params));
  const [initialPrivacy] = useState(() => betaPublication(params));
  const [angleScope, setAngleScope] = useState(initialTarget?.angle);
  const credentialScope = usePrivacyCredentialScope();
  const { t } = useTranslation('session');
  const { systemColors, brandColors } = useTheme();
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const offline = useIsOffline();
  const { data: profile } = useProfile();
  const { mutate: attachBetaLink, isPending: attachPending } = useAttachBetaLink();
  const privacy = usePublicationAudience(link, true, undefined, initialPrivacy);
  const active = useRef(true);
  const attaching = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const preview = useBetaLinkPreview(link);
  const caption = preview.data?.caption ?? null;
  const thumbnail = preview.data?.thumbnail ?? null;
  const [searchText, setSearchText] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [attachError, setAttachError] = useState<string | null>(null);
  const [logTarget, setLogTarget] = useState<BetaClimbTarget | null>(null);
  const [logging, setLogging] = useState(false);
  const [loggedWhileOffline, setLoggedWhileOffline] = useState(false);

  useEffect(() => {
    const handle = setTimeout(() => setCommittedQuery(searchText.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [searchText]);
  const isSearching = committedQuery.length > 0;
  const validCredential = params.credentialScope === undefined || params.credentialScope === String(credentialScope);
  useEffect(() => {
    if (!isBetaVideoUrl(link) || !validCredential) {
      router.back();
    }
  }, [link, validCredential, router]);

  const feedInput = useMemo(
    () => ({
      statusMode: 'send' as const,
      ...(committedQuery ? { climbName: committedQuery } : {}),
      ...(initialTarget ? { boardType: initialTarget.boardType, climbUuid: initialTarget.climbUuid } : {}),
      ...(angleScope !== undefined ? { minAngle: angleScope, maxAngle: angleScope } : {}),
    }),
    [committedQuery, initialTarget, angleScope],
  );
  const feed = useUserAscentsFeed(profile?.id, feedInput, { enabled: isAuthenticated && validCredential });
  const refetchAscents = feed.refetch;
  const items = useMemo(() => feed.data?.pages.flatMap((page) => page.userAscentsFeed.items) ?? [], [feed.data]);
  const matches = useAscentCaptionMatches(profile?.id, isSearching || initialTarget ? null : caption);
  const refetchMatches = matches.refetch;
  const suggestions = useMemo(
    () => (isSearching || initialTarget ? [] : (matches.data ?? [])),
    [isSearching, initialTarget, matches.data],
  );
  const handleEndReached = useCallback(() => {
    if (feed.hasNextPage && !feed.isFetchingNextPage) {
      void feed.fetchNextPage();
    }
  }, [feed]);

  const openLogAscent = useCallback((target: BetaClimbTarget) => {
    setLogTarget(target);
    setLogging(true);
    setAttachError(null);
  }, []);
  const closeLogAscent = useCallback(() => {
    setLogging(false);
    setLoggedWhileOffline(offline);
  }, [offline]);
  const finishLogAscent = useCallback(() => {
    setLogTarget(null);
    // The log form never attaches automatically. Refresh, then let the climber
    // choose the server-acknowledged ascent; queued offline ticks aren't eligible.
    setAngleScope(undefined);
    void refetchAscents();
    void refetchMatches();
  }, [refetchAscents, refetchMatches]);

  const hasCaption = caption != null;
  const handleAttach = useCallback(
    (ascent: AscentFeedItem, source: ShareBetaAscentSource) => {
      if (!isAuthenticated || !profile?.id || !validCredential || attaching.current || attachPending || logging) {
        return;
      }
      if (ascent.hasTickBetaVideo === true) {
        openLogAscent(betaTargetFromAscent(ascent));
        return;
      }
      if (ascent.status === 'attempt' || offline || !isBetaVideoUrl(link)) {
        setAttachError(t('mobile.betaVideos.attachError'));
        return;
      }
      setAttachError(null);
      attaching.current = true;
      const current = () => active.current && credentialScope === getCredentialGeneration();
      attachBetaLink(
        {
          boardType: ascent.boardType,
          climbUuid: ascent.climbUuid,
          link,
          angle: ascent.angle,
          tickUuid: ascent.uuid,
          ...(privacy.publication ? { privacy: privacy.publication } : {}),
        },
        {
          onSuccess: () => {
            attaching.current = false;
            if (!current()) {
              return;
            }
            track(SHARED_EVENTS.BetaAttached, {
              source,
              boardType: ascent.boardType,
              viaSearch: isSearching,
              hasCaption,
            });
            track(SHARED_EVENTS.BetaVideoAdded, {
              boardType: ascent.boardType,
              climbUuid: ascent.climbUuid,
              platform: isTikTokUrl(link) ? 'TikTok' : 'Instagram',
            });
            showToast(t('mobile.betaVideos.attachSuccess'), 'success');
            router.back();
          },
          onError: (error: unknown) => {
            attaching.current = false;
            if (!current()) {
              return;
            }
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            setAttachError(
              extractGraphqlCode(error) === 'BETA_LINK_TICK_ALREADY_LINKED'
                ? t('mobile.betaVideos.ascentRule')
                : (extractGraphqlMessage(error) ?? t('mobile.betaVideos.attachError')),
            );
            void refetchAscents();
            void refetchMatches();
          },
        },
      );
    },
    [
      isAuthenticated,
      profile?.id,
      validCredential,
      attachPending,
      attachBetaLink,
      logging,
      openLogAscent,
      offline,
      link,
      t,
      credentialScope,
      privacy.publication,
      isSearching,
      hasCaption,
      showToast,
      router,
      refetchAscents,
      refetchMatches,
    ],
  );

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
  const listItems = useMemo(
    () => buildShareBetaListItems({ ascents: items, suggestions, isSearching }),
    [isSearching, items, suggestions],
  );
  const logInitialTarget = useCallback(() => {
    if (initialTarget) {
      openLogAscent(initialTarget);
    }
  }, [initialTarget, openLogAscent]);
  const showAllAngles = useCallback(() => setAngleScope(undefined), []);
  return (
    <>
      <ShareBetaView
        isAuthenticated={isAuthenticated}
        onSignIn={() => router.replace('/auth/login')}
        onClose={() => router.back()}
        thumbnail={thumbnail}
        caption={caption}
        link={link}
        previewLoading={preview.isLoading}
        searchText={searchText}
        onSearchChange={setSearchText}
        attachError={attachError ?? (loggedWhileOffline && offline ? t('mobile.betaVideos.pendingAscent') : null)}
        attaching={attachPending}
        loading={!profile?.id || feed.isPending}
        loadingMore={feed.isFetchingNextPage}
        hasError={feed.isError}
        onRetry={feed.refetch}
        listItems={listItems}
        renderItem={renderItem}
        handleEndReached={handleEndReached}
        isSearching={isSearching}
        onLogNewAscent={initialTarget ? logInitialTarget : undefined}
        onShowAllAngles={angleScope !== undefined ? showAllAngles : undefined}
        audiencePicker={<PublicationAudiencePicker privacy={privacy} disabled={attachPending} />}
      />
      {logTarget ? (
        <ShareBetaLogAscentSheet
          target={logTarget}
          visible={logging}
          onClose={closeLogAscent}
          onFullyDismissed={finishLogAscent}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  sectionLabel: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[1] },
});

export default holdUntilLaunchReady(ShareBetaScreen);
