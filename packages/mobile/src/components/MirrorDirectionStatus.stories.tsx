import { StyleSheet, View } from 'react-native';
import type { ClimbVerdict, LedgerDirections } from '@boardsesh/profile-stats';
import type { StoryModule } from '../dev/stories/types';
import { StoryPage, StoryPageLabel } from '../dev/stories/StoryPage';
import { spacing } from '../theme/tokens';
import { ActionButton } from './drawer-action-bar/DrawerActionBar';
import { DirectionStatusPair } from './DirectionStatusPair';
import { LogbookVerdict } from './play-drawer/logbook/LogbookVerdict';
import { ToggleStatusBadge } from './ToggleStatusBadge';
import type { AscentStatusValue } from '../lib/ascent-status-utils';

const noop = () => {};

const TODAY_KEY = '2026-12-13';
const YESTERDAY_KEY = '2026-12-12';
const YESTERDAY = '2026-12-12T12:00:00';
const LAST_WEEK = '2026-12-06T12:00:00';

const ROW_PAIRS: readonly { label: string; original: AscentStatusValue | null; mirror: AscentStatusValue | null }[] = [
  { label: 'Sent both ways', original: 'send', mirror: 'send' },
  { label: 'Original sent, mirror untried', original: 'send', mirror: null },
  { label: 'Mirror flashed, original untried', original: null, mirror: 'flash' },
  { label: 'Original sent, mirror tried', original: 'send', mirror: 'attempt' },
];

const BADGE_STATES: readonly (AscentStatusValue | null)[] = [null, 'attempt', 'send', 'flash'];

function verdictCase(
  shown: 'original' | 'mirror',
  original: LedgerDirections['original'],
  mirror: LedgerDirections['mirror'],
): { verdict: ClimbVerdict; directions: LedgerDirections } {
  const newest = [original, mirror].filter((result) => result !== null).at(0);
  const verdict: ClimbVerdict = newest
    ? { kind: newest.status, angle: 40, climbedAt: newest.climbedAt }
    : { kind: 'untried' };
  return { verdict, directions: { angle: 40, shown, original, mirror } };
}

const VERDICTS: readonly {
  label: string;
  shown: 'original' | 'mirror';
  original: LedgerDirections['original'];
  mirror: LedgerDirections['mirror'];
}[] = [
  {
    label: 'Original on the board, mirror open',
    shown: 'original',
    original: { status: 'send', climbedAt: YESTERDAY },
    mirror: null,
  },
  {
    label: 'Mirror on the board, mirror open',
    shown: 'mirror',
    original: { status: 'send', climbedAt: YESTERDAY },
    mirror: null,
  },
  {
    label: 'Mirror on the board, original open',
    shown: 'mirror',
    original: null,
    mirror: { status: 'flash', climbedAt: LAST_WEEK },
  },
  {
    label: 'Both ways',
    shown: 'original',
    original: { status: 'send', climbedAt: YESTERDAY },
    mirror: { status: 'send', climbedAt: LAST_WEEK },
  },
];

function MirrorDirectionStates() {
  return (
    <StoryPage ground="grouped">
      <StoryPageLabel>Climb rows: original, then mirror</StoryPageLabel>
      {ROW_PAIRS.map(({ label, original, mirror }) => (
        <View key={label} style={styles.row}>
          <DirectionStatusPair originalStatus={original} mirrorStatus={mirror} />
          <StoryPageLabel>{label}</StoryPageLabel>
        </View>
      ))}

      <StoryPageLabel>Mirror toggle: none, tried, sent, flashed (off, then on)</StoryPageLabel>
      {([false, true] as const).map((mirrored) => (
        <View key={String(mirrored)} style={styles.buttons}>
          {BADGE_STATES.map((status) => (
            <ActionButton
              key={status ?? 'none'}
              size="lg"
              iconName={mirrored ? 'mirror.fill' : 'mirror'}
              active={mirrored}
              onPress={noop}
              accessibilityLabel="Mirror climb"
              badge={status ? <ToggleStatusBadge status={status} size="lg" /> : undefined}
            />
          ))}
        </View>
      ))}

      <StoryPageLabel>Player logbook line</StoryPageLabel>
      {VERDICTS.map(({ label, shown, original, mirror }) => {
        const { verdict, directions } = verdictCase(shown, original, mirror);
        return (
          <View key={label} style={styles.verdict}>
            <StoryPageLabel>{label}</StoryPageLabel>
            <LogbookVerdict
              verdict={verdict}
              directions={directions}
              todayKey={TODAY_KEY}
              yesterdayKey={YESTERDAY_KEY}
            />
          </View>
        );
      })}
    </StoryPage>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
  },
  buttons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[5],
    paddingHorizontal: spacing[4],
  },
  verdict: {
    paddingHorizontal: spacing[4],
  },
});

const stories: StoryModule = {
  title: 'Mirror / Direction status',
  stories: {
    states: { name: 'Rows, toggle badge, logbook line', layout: 'fullscreen', render: () => <MirrorDirectionStates /> },
  },
};
export default stories;
