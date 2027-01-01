import { useTranslation } from 'react-i18next';
import { BoardOptions } from '../climb-videos/BoardOptions';
import { canSay, isSameSaid, saidNow, withoutSaid, type Said } from './board-answer';
import { DetailsSheet, type DetailsSheetProps } from './DetailsSheet';
import { sharedChoices } from './group-details';
import { StillStrip } from './StillStrip';
import { useAnswerScope } from './use-answer-scope';

/** Which board, for the ticked sends. */
export default function BoardSheet({ sends: all, opening, onEdited, ...sheet }: DetailsSheetProps) {
  const { t } = useTranslation('video');
  const sends = all.flatMap((send) => (send.place.boards ? [{ ...send, choices: send.place.boards }] : []));
  const choicesOf = (id: string) => sends.filter((send) => send.id === id).map(({ choices }) => choices);
  const scope = useAnswerScope<Said>({
    opening,
    ids: sends.map(({ id }) => id),
    nowOf: (id) => choicesOf(id).map(saidNow)[0],
    isSame: isSameSaid,
    without: withoutSaid,
    canHave: (id, said) => choicesOf(id).every((choices) => canSay(choices, said)),
    apply: (changes) => {
      onEdited(changes.map(([id]) => id));
      changes.forEach(([id, { say }]) => choicesOf(id).forEach(say));
    },
  });
  const ticked = sends.filter(({ id }) => scope.isTicked(id));
  const isForSeveral = sends.length > 1;
  return (
    <DetailsSheet
      title={t('place.which')}
      strip={isForSeveral ? <StillStrip sends={sends} {...scope} onToggle={scope.toggle} /> : null}
      {...sheet}
    >
      {ticked.length > 0 ? (
        <BoardOptions
          boardName={ticked[0].place.boardName}
          {...sharedChoices(ticked.map(({ choices }) => choices))}
          // Under a strip the end of the list can be off the screen.
          isNoneFirst={isForSeveral}
          onPick={(uuid) => scope.give({ uuid, sizeId: null, say: ({ onPick }) => onPick(uuid) })}
          onPickSize={(sizeId) => scope.give({ uuid: null, sizeId, say: ({ onPickSize }) => onPickSize(sizeId) })}
        />
      ) : null}
    </DetailsSheet>
  );
}
