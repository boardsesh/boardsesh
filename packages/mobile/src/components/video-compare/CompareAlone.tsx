import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Side } from '@boardsesh/video-compare';
import { SegmentedControl } from '../SegmentedControl';
import { FROM_THE_START, type Opening } from './compare-deck';
import type { CompareBodyProps } from './CompareTogether';
import { compareStyles } from './compare-styles';
import { OneClimber, type OneClimberHandle, type PlaceAlone } from './OneClimber';

type Visit = PlaceAlone & { count: number };
type CompareAloneProps = CompareBodyProps & {
  /** Where to start, and where the climber was once this is gone. */
  place: RefObject<PlaceAlone>;
};

/** For phones that can't play two videos at once: one climber, and a switch to the other at the same move. */
export function CompareAlone({ bar, comparison, sources, names, place, onChange }: CompareAloneProps) {
  const { t } = useTranslation('video');
  const [{ count, side, opening }, setVisit] = useState<Visit>(() => ({ count: 0, ...place.current }));
  const climber = useRef<OneClimberHandle>(null);
  const reopen = useCallback(
    (at: Opening) => setVisit((last) => ({ ...last, count: last.count + 1, opening: at })),
    [],
  );
  const choose = useCallback(
    (next: Side) => {
      if (next !== side) {
        const at = climber.current?.leave() ?? FROM_THE_START;
        setVisit((last) => ({ count: last.count + 1, side: next, opening: at }));
      }
    },
    [side],
  );
  const climbers = useMemo(
    () => [
      { key: 'a' as const, label: names.a },
      { key: 'b' as const, label: names.b },
    ],
    [names],
  );
  return (
    <>
      {bar}
      <View style={compareStyles.choice}>
        <SegmentedControl
          options={climbers}
          selectedKey={side}
          onSelect={choose}
          accessibilityLabel={t('compare.climber')}
        />
      </View>
      <OneClimber
        key={count}
        ref={climber}
        comparison={comparison}
        side={side}
        source={sources[side]}
        name={names[side]}
        opening={opening}
        place={place}
        onRateChange={(rate) => onChange({ rate })}
        onLost={reopen}
      />
    </>
  );
}
