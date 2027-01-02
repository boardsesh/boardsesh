import type { SessionFeedParticipant } from '@boardsesh/shared-schema';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { SessionBetaItem } from '../../../lib/climb-videos/session-page-videos';
import { borderRadius, spacing } from '../../../theme/tokens';
import { SessionLinkStill, SessionVideoStill } from '../beta/SessionStill';
import { useLinkLabel } from '../beta/use-link-label';
import type { SessionVideoActions } from '../beta/use-session-beta';

type ClimbRowStillsProps = SessionVideoActions & {
  items: readonly SessionBetaItem[];
  /** How many fit beside the climb. The last one says how many more there are, which are all on the shelf above. */
  room: number;
  /** Null in a session of one. */
  participantById: ReadonlyMap<string, SessionFeedParticipant> | null;
};

/** The videos of a climb beside it. */
export const ClimbRowStills = memo(function ClimbRowStills({
  items,
  room,
  participantById,
  onOpenVideo,
  onOpenLink,
  onPosterError,
}: ClimbRowStillsProps) {
  const labelOf = useLinkLabel();
  const shown = items.slice(0, room);
  return (
    <View style={styles.stills}>
      {shown.map((item, index) => {
        const more = index === shown.length - 1 ? items.length - shown.length : 0;
        return item.kind === 'video' ? (
          <SessionVideoStill
            key={item.key}
            isSmall
            more={more}
            item={item}
            onOpen={onOpenVideo}
            onPosterError={onPosterError}
            style={styles.still}
          />
        ) : (
          <SessionLinkStill
            key={item.key}
            isSmall
            more={more}
            link={item.link}
            label={labelOf(item, participantById?.get(item.tick.userId)?.displayName?.trim())}
            onOpen={onOpenLink}
            style={styles.still}
          />
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  stills: { flexDirection: 'row', gap: spacing[2] },
  still: { width: 52, height: 84, borderRadius: borderRadius.md },
});
