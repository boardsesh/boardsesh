// Where a climber turns the rest timer on (#5378). Mounted TWICE on the Record
// tab — once before a session starts, once during one — because that is where
// the decision is made: "turn it on for the session I'm in, or the one I'm about
// to start".
//
// A pre-session arm carries into the session on its own: `armRestTimer` accepts
// a null session id and `RestTimerSessionSync` binds it when the session appears.
// So this never has to wait for a session to exist.

import { useCallback, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Card } from '../Card';
import { SwitchRow } from '../SwitchRow';
import { useQueueSessionId } from '../../providers/queue-provider';
import { usePersonalRestTimer } from '../../hooks/use-personal-rest-timer';
import { useRestTimerArmed } from '../../hooks/use-rest-timer';
import { getEffectiveRestPacing } from '../../hooks/use-effective-rest-pacing';
import { nowMs } from '../../lib/clock';
import { armRestTimer, disarmRestTimer } from '../../lib/rest-timer-store';
import {
  RestTimerAutoAdvanceRow,
  RestTimerCadenceSection,
  RestTimerLengthControl,
} from '../queue-control/RestTimerSheet';
import { spacing } from '../../theme/tokens';
import { ShowcaseAnchorView } from '../../lib/showcase-anchor';
import { RestTimerCrewNote } from '../queue-control/RestTimerCrewNote';

/**
 * The arm switch plus, once armed, the controls a climber sets a session up
 * with: rest length, cadence and auto-advance. Cadence lives here as well as in
 * the sheet (#5664): this card is where a fixed-window block ("a boulder every
 * 3:00") gets set up, and without the choice here the timer could only ever run
 * "after each send", restarting on every attempt. Changing it re-arms the live
 * timer — the section itself handles that.
 *
 * In a crew the switch drives the session's shared clock (#5382): turning it on
 * or off does so for everyone, and a crewmate's clock turns it on here.
 */
export function RestTimerArmRow() {
  const armed = useRestTimerArmed();
  const personal = usePersonalRestTimer();
  const { sessionId } = useQueueSessionId();

  const handleArm = useCallback(
    (next: boolean) => {
      if (!next) {
        disarmRestTimer();
        return;
      }
      // The non-React read rather than the hook: the cadence is read once, at
      // the moment of arming, and subscribing here would re-render the Record
      // tab's list header for a preference this row does not display.
      armRestTimer(getEffectiveRestPacing().mode, nowMs(), sessionId);
    },
    [sessionId],
  );

  return (
    <RestTimerArmRowView
      armed={armed}
      onArm={handleArm}
      note={
        <>
          {personal.value ? null : <RestTimerCrewNote placement="armRow" />}
          <SwitchRow {...personal} />
        </>
      }
      controls={
        <>
          <RestTimerLengthControl />
          <RestTimerCadenceSection />
          <RestTimerAutoAdvanceRow />
        </>
      }
    />
  );
}
export function RestTimerArmRowView({
  armed,
  onArm,
  note,
  controls,
}: {
  armed: boolean;
  onArm: (armed: boolean) => void;
  note?: ReactNode;
  controls?: ReactNode;
}) {
  const { t } = useTranslation('session');
  return (
    <Card>
      <View style={styles.cardBleed}>
        {/* No clock above the switch. This card is where you TURN THE TIMER ON;
          the running count belongs to the pill that floats over every tab, and a
          second copy sitting above its own on/off switch just competed with it. */}
        <ShowcaseAnchorView name="rest-timer">
          <SwitchRow
            label={t('mobile.restTimer.armLabel')}
            description={t('mobile.restTimer.armDescription')}
            value={armed}
            onValueChange={onArm}
          />
        </ShowcaseAnchorView>
        {/* In a crew the switch is the crew's (#5382): it turns the shared clock on or off. */}
        {note}
        {armed ? <View style={styles.controls}>{controls}</View> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  // All controls own the same gutter; cancel the Card's inset once for the
  // whole group, rather than bleeding only the length and cadence blocks.
  cardBleed: {
    marginHorizontal: -spacing[4],
  },
  // Only a small top margin: the cadence SectionHeader brings its own top
  // padding and each SwitchRow its own vertical padding, so a gap here would
  // just double those seams.
  controls: {
    marginTop: spacing[1],
  },
});
