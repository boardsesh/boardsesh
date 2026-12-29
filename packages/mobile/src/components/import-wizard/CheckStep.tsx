import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
import { CheckPlayer } from './CheckPlayer';
import { CheckView, type CheckChoice } from './CheckView';
import { ClimbAnswerRow } from './ClimbAnswerRow';
import type { Check } from './use-check';
import { useCheckText } from './use-check-text';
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
  // A new card starts anew: its first video, from the start.
  return card ? <Card key={card.id} {...rest} check={check} card={card} /> : null;
}

const stillStyle = { width: '100%', height: '100%', borderRadius: 0 } as const;

function Card({ archive, check, card, videos, filed, notice, isCovered, onClose }: Props & { card: WizardCard }) {
  const { t } = useTranslation('video');
  const textOf = useCheckText();
  const { join, angleOf, whenOf } = useReviewText();
  const { videoIds } = card;
  const [picked, setPicked] = useState(videoIds[0]);
  const shown = videoIds.includes(picked) ? picked : videoIds[0];
  const video = videos.get(shown);
  const { clip, project, playbackMs } = video?.reading ?? {};
  useEffect(() => importPipeline.opened(shown), [shown]);
  const latest = useRef(check);
  latest.current = check;
  const answer = useCallback((id: string) => latest.current.answer(id), []);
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
  const frame = {
    position: check.position,
    filed,
    needLook: check.needLook,
    notice: check.error ?? notice,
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
        rows={
          <InsetGroupedList separatorInset="gutter">
            <InsetGroupedActionRow label={t('check.gone.remove')} onPress={check.remove} destructive />
          </InsetGroupedList>
        }
      />
    );
  }
  const question = textOf(card.question);
  const player = clip ? (
    <CheckPlayer
      key={clip.id}
      archive={archive}
      clip={clip}
      playbackMs={playbackMs}
      isCovered={isCovered}
      label={t('bulk.position', { index: videoIds.indexOf(shown) + 1, total: videoIds.length })}
    />
  ) : null;
  const reasonOf = ({ label }: CheckAnswer) =>
    label.key === 'bulk.same' ? t('check.whichClimb.previous') : textOf(label);
  const lineOf = (one: CheckAnswer, isNamed: boolean) =>
    join(isNamed ? null : reasonOf(one), one.detail ? textOf(one.detail) : null);
  if (card.answers.some(({ climb }) => climb) || card.type === 'which-climb') {
    return (
      <CheckView
        {...frame}
        player={player}
        strip={strip}
        question={question}
        rows={
          <InsetGroupedList>
            {card.answers.map((one) =>
              one.climb ? (
                <ClimbAnswerRow
                  key={one.id}
                  id={one.id}
                  project={one.climb}
                  // The previous climb says that it is that one. The others are only their name.
                  reason={lineOf(one, one.label.key === 'check.whichClimb.climb')}
                  onAnswer={answer}
                />
              ) : (
                <InsetGroupedActionRow
                  key={one.id}
                  icon="search"
                  label={textOf(one.label)}
                  onPress={() => answer(one.id)}
                  testID="check-other-climb"
                />
              ),
            )}
          </InsetGroupedList>
        }
      />
    );
  }
  const choices = card.answers.map(({ id, label, suggestedBy }): CheckChoice => ({
    id,
    label: textOf(label),
    suggestedBy: suggestedBy ?? null,
  }));
  return (
    <CheckView
      {...frame}
      player={player}
      strip={strip}
      question={question}
      about={
        project && clip ? <ClimbHeading project={project} detail={join(angleOf(project), whenOf(clip))} /> : undefined
      }
      // A guess about where to cut says nothing about a send.
      choices={card.type === 'split-video' ? choices.map((one) => ({ ...one, suggestedBy: null })) : choices}
    />
  );
}
