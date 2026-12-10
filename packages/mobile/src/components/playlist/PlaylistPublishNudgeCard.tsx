import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Card } from '../Card';
import { Text } from '../Text';
import { Button } from '../Button';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import {
  canOfferPublishNudge,
  isPublishNudgePlaylist,
  markPublishNudgeShown,
  readPublishNudgeAccount,
  recordPublishNudgeNotNow,
  trackPublishNudgeDismissed,
  trackPublishNudgeShown,
  type PublishNudgePlaylist,
} from '../../lib/playlists/playlist-publish-nudge';
import { useMakePlaylistPublic } from '../../lib/playlists/use-make-playlist-public';
import { selectEffectiveOffline, useConnectivityField } from '../../lib/connectivity/use-connectivity';

export type PlaylistPublishNudgeCardProps = {
  /** Null while the playlist loads. */
  playlist: (PublishNudgePlaylist & { name: string }) | null | undefined;
  isOwner: boolean;
  /** The signed-in account; null signed out or while it is read. */
  userId: string | null | undefined;
  /** Edit mode: the card steps aside and does not count as shown. */
  hidden?: boolean;
};

/**
 * "Share Tuesday power with climbers on your board?" at the top of the owner's
 * own private playlist once it holds 8 climbs (#8387). A card in the list, never
 * a modal, and never over the climbs. Make public goes through the same write
 * as the edit sheet; Not now leaves it private. Once per playlist, and two Not
 * now taps stop it for the account (`lib/playlists/playlist-publish-nudge.ts`).
 */
export function PlaylistPublishNudgeCard({ playlist, isOwner, userId, hidden = false }: PlaylistPublishNudgeCardProps) {
  const makePublic = useMakePlaylistPublic(isOwner ? playlist : null);
  // Making it public needs the server, so the one-time ask waits for a
  // connection rather than spending itself on a card that can only fail.
  const effectiveOffline = useConnectivityField(selectEffectiveOffline);

  const uuid = playlist?.uuid ?? null;
  const boardType = playlist?.boardType ?? '';
  const climbCount = playlist?.climbCount ?? 0;
  const eligible = !!playlist && isPublishNudgePlaylist(playlist, isOwner);

  // The playlist this mount showed the card on. Decided once, as it first
  // qualifies, and recorded at once: the card stays up for this visit even
  // though the record now says it has been shown.
  const [shownFor, setShownFor] = useState<string | null>(null);
  const [answered, setAnswered] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!eligible || hidden || effectiveOffline || shownFor !== null || !uuid || !userId) {
      return;
    }
    if (!canOfferPublishNudge(readPublishNudgeAccount(userId), uuid)) {
      return;
    }
    markPublishNudgeShown(userId, uuid);
    trackPublishNudgeShown(boardType, climbCount);
    setShownFor(uuid);
  }, [eligible, hidden, effectiveOffline, shownFor, uuid, userId, boardType, climbCount]);

  const onMakePublic = useCallback(async () => {
    setBusy(true);
    const madePublic = await makePublic('nudge');
    setBusy(false);
    if (madePublic) {
      setAnswered(true);
    }
  }, [makePublic]);

  const onNotNow = useCallback(() => {
    if (!userId) {
      return;
    }
    const notNowCount = recordPublishNudgeNotNow(userId);
    trackPublishNudgeDismissed(boardType, notNowCount);
    setAnswered(true);
  }, [userId, boardType]);

  if (!playlist || !eligible || hidden || answered || shownFor !== playlist.uuid) {
    return null;
  }
  return (
    <PlaylistPublishNudgeCardView
      name={playlist.name}
      busy={busy}
      onMakePublic={() => void onMakePublic()}
      onNotNow={onNotNow}
    />
  );
}

/** The card as drawn, for the container above and the story harness. */
export function PlaylistPublishNudgeCardView({
  name,
  busy = false,
  onMakePublic,
  onNotNow,
}: {
  name: string;
  busy?: boolean;
  onMakePublic: () => void;
  onNotNow: () => void;
}) {
  const { t } = useTranslation('playlists');
  const { systemColors } = useTheme();
  return (
    <View style={styles.gutter} testID="playlist-publish-nudge">
      <Card>
        <View style={styles.stack}>
          <View style={styles.copy}>
            <Text variant="headline">{t('share.nudge.title', { name })}</Text>
            <Text variant="subheadline" color={systemColors.secondaryLabel}>
              {t('share.nudge.body')}
            </Text>
          </View>
          <View style={styles.buttonRow}>
            <Button
              title={t('share.nudge.makePublic')}
              size="small"
              variant="tonal"
              icon="people"
              loading={busy}
              disabled={busy}
              onPress={onMakePublic}
            />
            <Button title={t('share.nudge.notNow')} size="small" variant="text" disabled={busy} onPress={onNotNow} />
          </View>
        </View>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  gutter: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[3],
  },
  stack: {
    gap: spacing[3],
  },
  copy: {
    gap: spacing[1],
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
});
