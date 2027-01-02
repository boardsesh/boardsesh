import type { SessionFeedParticipant } from '@boardsesh/shared-schema';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { AvatarGroup } from '../../you/AvatarGroup';

const MAX_NAMED = 3;
/** With more than that, room for the number matters more than another name. */
const NAMED_BEFORE_OTHERS = 1;
const FACE_SIZE = 32;
/** At the default text size: what the longest word needs, and "and 19 others", which stays on one line. */
const NAME_WIDTH = 72;
const OTHERS_WIDTH = 116;
/** The faces, and the gap to the words. */
const THREE_FACES = 88;
const FOUR_FACES = 112;

/** "Sam", "Sam and Robin", "Sam, Robin and Kim", "Sam and 4 others". Hermes has no `Intl.ListFormat`. */
function usePeopleLine(participants: readonly SessionFeedParticipant[]): string {
  const { t } = useTranslation('session');
  const names = participants.flatMap(({ displayName }) => displayName?.trim() || []);
  if (names.length === 0) {
    return t('mobile.climberLogs.climberCount', {
      count: participants.length,
      formattedCount: String(participants.length),
    });
  }
  if (names.length === participants.length && names.length <= MAX_NAMED) {
    return names.length === 1
      ? names[0]
      : t('mobile.sessionPage.people', { names: names.slice(0, -1).join(', '), last: names.at(-1) });
  }
  const shown = names.slice(0, NAMED_BEFORE_OTHERS);
  return t('mobile.sessionPage.peopleAndOthers', {
    names: shown.join(', '),
    count: participants.length - shown.length,
  });
}

type SessionPeopleProps = {
  participants: readonly SessionFeedParticipant[];
  /** Left out on the climber's own page, where their name says nothing. */
  hasNames: boolean;
};

/** Who climbed. A face opens its climber's profile. */
export const SessionPeople = memo(function SessionPeople({ participants, hasNames }: SessionPeopleProps) {
  const line = usePeopleLine(participants);
  const { fontScale, width } = useWindowDimensions();
  // Somebody who is left unnamed has an id of this page alone, which opens nothing.
  const faces = useMemo(
    () => participants.map((person) => ({ ...person, userId: person.displayName ? person.userId : null })),
    [participants],
  );
  if (participants.length === 0) {
    return null;
  }
  const isMany = participants.length > MAX_NAMED;
  const wanted = isMany ? FOUR_FACES + OTHERS_WIDTH * fontScale : THREE_FACES + NAME_WIDTH * fontScale;
  // Where the words don't fit beside the buttons, those go on a line of their own. Not with `flexBasis`, which Yoga
  // leaves out of it here.
  const room = { minWidth: Math.min(wanted, width - 2 * spacing[4]) };
  return (
    <View style={[styles.people, hasNames && styles.named, hasNames && room]}>
      <AvatarGroup participants={faces} size={FACE_SIZE} ringColor="transparent" />
      {hasNames ? (
        <Text variant="subheadline" emphasized numberOfLines={3} style={styles.names}>
          {line}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  people: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  named: { flexGrow: 1, flexShrink: 1 },
  names: { flex: 1 },
});
