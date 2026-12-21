import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { FollowerPhase } from '../../lib/comps/comp-follower-machine';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { SwitchRow } from '../SwitchRow';
import { CompGroup, CompGroupLabel } from '../comp-setup/CompFormParts';

export type CompFollowerCardProps = {
  /** This phone is marked to light the comp's board. */
  marked: boolean;
  /** What the follower is doing (`useFollowerStatus().phase` for this comp). */
  phase: FollowerPhase;
  /** The comp's board is the board open on this phone. */
  onCompBoard: boolean;
  boardName: string;
  onToggle: (next: boolean) => void;
  /** Take it back, or Light it: runs the board's own connect path again. */
  onRetake: () => void;
};

/** The one line under the switch, or undefined for none. */
function statusLine(
  t: TFunction<'comps'>,
  { marked, phase, onCompBoard, boardName }: CompFollowerCardProps,
): string | undefined {
  if (!marked) {
    return undefined;
  }
  if (!onCompBoard) {
    return t('follower.otherBoard', { board: boardName });
  }
  switch (phase) {
    case 'idle':
      return t('follower.idle');
    case 'following':
      return t('follower.following');
    case 'break':
      return t('follower.break');
    case 'over':
      return t('follower.over');
    case 'stopped':
      return t('follower.stopped');
    case 'taken':
      return t('follower.taken');
    default:
      return undefined;
  }
}

/**
 * "This phone lights the board", on the console for hosts. While it is on and
 * the comp's board is open here, the lighting follower puts each climb up as
 * the comp moves on. When another phone takes the board it says so and offers
 * one button to take it back.
 */
export function CompFollowerCard(props: CompFollowerCardProps) {
  const { t } = useTranslation('comps');
  const { marked, phase, onCompBoard, onToggle, onRetake } = props;
  let retake: string | null = null;
  if (marked && onCompBoard && phase === 'taken') {
    retake = t('follower.takeBack');
  } else if (marked && onCompBoard && phase === 'stopped') {
    retake = t('follower.lightIt');
  }
  return (
    <>
      <CompGroupLabel>{t('follower.title')}</CompGroupLabel>
      <CompGroup footnote={statusLine(t, props)}>
        <SwitchRow
          label={t('follower.switch')}
          description={t('follower.switchHint')}
          wrapDescription
          value={marked}
          onValueChange={onToggle}
        />
        {retake ? <InsetGroupedActionRow label={retake} onPress={onRetake} testID="comp-follower-retake" /> : null}
      </CompGroup>
    </>
  );
}
