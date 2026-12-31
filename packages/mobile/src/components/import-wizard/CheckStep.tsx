import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { canSplit } from '../../lib/attempts/can-split';
import { importPipeline } from '../../lib/attempts/import-pipeline/pipeline';
import type { CheckAnswer, CheckVideo } from '../../lib/attempts/check-questions/types';
import { isGoneCard, type WizardCard } from '../../lib/attempts/import-wizard/check-pass';
import type { Archive } from '../../lib/attempts/use-archive';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { AttemptStill } from '../attempts/AttemptStill';
import { ClimbHeading } from '../attempts/ClimbHeading';
import { useReviewText } from '../attempts/review-text';
import { reviewStill } from '../attempts/review-still';
import type { ListedAnswer } from './AnswerList';
import { CheckPlayer } from './CheckPlayer';
import { CheckView, type CheckChoice } from './CheckView';
import { formatClock } from '../video-compare/format-clock';
import { ClimbAnswerRow } from './ClimbAnswerRow';
import { useCardTrim } from './use-card-trim';
import type { Check } from './use-check';
import { useCheckText } from './use-check-text';
import { useLastAnswer } from './use-last-answer';
import { useAskRemove } from './use-remove-video';
import { VideoStrip } from './VideoStrip';

type Props = {
  archive: Archive;
  check: Check;
  /** The videos as the questions see them, by id. */
  videos: ReadonlyMap<string, CheckVideo>;
  filed: number;
  notice: string | null;
  /** Something else is in front of the video. */
  isCovered: boolean;
  onClose: () => void;
};

/** The next question of the visit. */
export function CheckStep({ check, ...rest }: Props) {
  const { card } = check;
  // A new card starts anew, with its first video.
  return card ? <Card key={card.id} {...rest} check={check} card={card} /> : null;
}

const stillStyle = { width: '100%', height: '100%', borderRadius: 0 } as const;

function Card({ archive, check, card, videos, filed, notice, isCovered, onClose }: Props & { card: WizardCard }) {
  const { t } = useTranslation('video');
  const textOf = useCheckText();
  const { join, angleOf, whenOf } = useReviewText();
  const { videoIds } = card;
  const [picked, setPicked] = useState(check.initialVideoId ?? videoIds[0]);
  const shown = videoIds.includes(picked) ? picked : videoIds[0];
  const video = videos.get(shown);
  const { clip, project, playbackMs } = video?.reading ?? {};
  useEffect(() => importPipeline.opened(shown), [shown]);
  const latest = useRef(check);
  latest.current = check;
  const answer = useCallback((id: string) => latest.current.answer(id), []);
  const last = useLastAnswer(check.last);
  const trim = useCardTrim(archive, clip, {
    hasSeveralTries: !!check.context.turns?.get(shown)?.breaks.length,
    // One that is about to be split is cut there.
    hasLine: !isGoneCard(card) && card.type !== 'split-video',
  });
  const askRemove = useAskRemove(archive);
  const clips = useRef(videos);
  clips.current = videos;
  const renderStill = useCallback(
    (id: string) => {
      const { reading } = clips.current.get(id) ?? {};
      return reading ? <AttemptStill archive={archive} attempt={reviewStill(reading.clip)} style={stillStyle} /> : null;
    },
    [archive],
  );
  const strip = useMemo(
    () =>
      videoIds.length > 1 ? (
        <VideoStrip ids={videoIds} shown={shown} renderStill={renderStill} onShow={setPicked} />
      ) : null,
    [videoIds, shown, renderStill],
  );
  const listed = useMemo(() => {
    const lineOf = ({ climb, label, detail }: CheckAnswer) => {
      if (!climb) {
        return textOf(label);
      }
      const reason = label.key === 'bulk.same' ? t('check.whichClimb.previous') : textOf(label);
      // The previous climb says that it is that one. The others are only their name.
      return join(label.key === 'check.whichClimb.climb' ? null : reason, detail ? textOf(detail) : null);
    };
    const answers = isGoneCard(card) ? [] : card.answers;
    return answers.map((one): ListedAnswer => ({ id: one.id, climb: one.climb ?? null, line: lineOf(one) }));
  }, [card, t, textOf, join]);
  const renderAnswer = useCallback(
    ({ id, climb, line }: ListedAnswer) =>
      climb ? (
        <ClimbAnswerRow id={id} project={climb} reason={line} onAnswer={answer} />
      ) : (
        <InsetGroupedActionRow icon="search" label={line} onPress={() => answer(id)} testID="check-other-climb" />
      ),
    [answer],
  );
  const frame = {
    position: check.position,
    filed,
    needLook: check.needLook,
    notice: check.error ?? notice,
    last,
    onAnswer: answer,
    onSkip: check.skip,
    onClose,
  };
  if (isGoneCard(card)) {
    return (
      <CheckView
        {...frame}
        player={clip ? <AttemptStill archive={archive} attempt={reviewStill(clip)} style={stillStyle} /> : null}
        question={t('check.gone.question')}
        row={
          <InsetGroupedList separatorInset="gutter">
            <InsetGroupedActionRow
              label={t('check.gone.remove')}
              onPress={() => check.remove(videoIds[0])}
              destructive
            />
          </InsetGroupedList>
        }
      />
    );
  }
  const question = textOf(card.question);
  const remove = async (removed: NonNullable<typeof clip>) => {
    if (await askRemove(removed)) {
      latest.current.remove(removed.id);
    }
  };
  const ofVideo = {
    strip,
    question,
    menu: clip && {
      id: clip.id,
      onChooseClimb: check.canChooseForVideo ? () => latest.current.chooseForVideo(clip.id) : null,
      onSplit: canSplit(clip) ? () => latest.current.adjustSplit(clip.id) : null,
      onRemove: () => void remove(clip),
    },
    trimmed: trim && {
      time: formatClock(trim.lengthMs / 1000),
      onUndo: () => {
        check.counts.current.untrimmed += 1;
        trim.undo();
      },
    },
  };
  const player = clip ? (
    <CheckPlayer
      key={clip.id}
      archive={archive}
      clip={clip}
      playbackMs={playbackMs}
      isCovered={isCovered}
      opensAtFinish={card.type === 'send-or-attempt'}
      label={t('bulk.position', { index: videoIds.indexOf(shown) + 1, total: videoIds.length })}
    />
  ) : null;
  if (card.answers.some(({ climb }) => climb) || card.type === 'which-climb') {
    return <CheckView {...frame} {...ofVideo} player={player} climbs={{ answers: listed, renderAnswer }} />;
  }
  const choices = card.answers.map(({ id, label, suggestedBy }): CheckChoice => ({
    id,
    label: textOf(label),
    suggestedBy: suggestedBy ?? null,
  }));
  return (
    <CheckView
      {...frame}
      {...ofVideo}
      player={player}
      about={
        project && clip ? <ClimbHeading project={project} detail={join(angleOf(project), whenOf(clip))} /> : undefined
      }
      // A guess about where to cut says nothing about a send.
      choices={card.type === 'split-video' ? choices.map((one) => ({ ...one, suggestedBy: null })) : choices}
    />
  );
}
