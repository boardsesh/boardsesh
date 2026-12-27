import { useCallback } from 'react';
import { storyColors } from '../../components/story-player/story-palette';
import { ClimbRowView } from '../../components/which-climb/ClimbRowView';
import { useClimbRowText } from '../../components/which-climb/use-climb-row-text';
import { projectOf, type ClimbItem, type WhichClimbItem } from '../../lib/which-climb/which-climb-list';
import { STORY_CLIMBS } from '../fixtures/climbs';
import { StoryBoard } from './StoryBoard';
import type { StoryRenderControls } from './types';
import { useVisibleArtReadiness } from './use-visible-art-readiness';

const noop = () => {};
const isClimb = (item: WhichClimbItem): item is ClimbItem => item.kind !== 'title' && item.kind !== 'more';
const artOf = (item: WhichClimbItem) => (isClimb(item) ? item.key : null);

type StoryRowProps = { item: ClimbItem; onDisplayed: (key: string) => void } & Pick<StoryRenderControls, 'onError'>;

function StoryRow({ item, onDisplayed, onError }: StoryRowProps) {
  const { climbUuid, isMirror, tickUuid } = projectOf(item);
  const climb = STORY_CLIMBS.find(({ uuid }) => uuid === climbUuid) ?? STORY_CLIMBS[0];
  return (
    <ClimbRowView
      item={item}
      text={useClimbRowText(item, tickUuid === null ? undefined : 'send')}
      climb={climb}
      grade={{ label: 'V4', color: storyColors.accent }}
      picture={<StoryBoard climb={climb} mirrored={isMirror} onReady={() => onDisplayed(item.key)} onError={onError} />}
      disabled={false}
      onPress={noop}
    />
  );
}

/** For the stories of "Which climb?": rows without an account, which say when the holds on them are drawn. */
export function useStoryClimbRows({ onReady, onError }: StoryRenderControls) {
  const { onDisplayed, onViewableItemsChanged } = useVisibleArtReadiness(artOf, onReady);
  const renderClimb = useCallback(
    (item: ClimbItem) => <StoryRow item={item} onDisplayed={onDisplayed} onError={onError} />,
    [onDisplayed, onError],
  );
  return { renderClimb, onViewableItemsChanged };
}
