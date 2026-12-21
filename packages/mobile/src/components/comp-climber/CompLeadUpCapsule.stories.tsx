import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { storyUpcomingComp } from '../../dev/fixtures/comp-live';
import { StorySurface, StoryVariant } from '../../dev/stories/StoryCanvas';
import type { StoryModule } from '../../dev/stories/types';
import { compLeadUpOf, type CompLeadUpStage } from '../../lib/comps/comp-lead-up';
import { NativeHeaderActionContext, NativeTitleMaxWidthContext } from '../chrome/native-header-action-context';
import { CompLeadUpCapsule } from './CompLeadUpCapsule';

// The Climbs header's comp capsule (epic #8916, slice 7) in the native title
// slot: a week out, on the day, and while the comp runs. Each stage is built
// directly, so the story reads the same in every time zone. Swipe left to hide.

/** UIKit's title slot between the two bar groups on an iPhone 17 Pro. */
const TITLE_SLOT_WIDTH = 210;
const noop = () => {};
const STARTS_AT = '2027-01-16T18:00:00.000Z';

function TitleSlot({ children, narrow = false }: { children: ReactNode; narrow?: boolean }) {
  return (
    <StorySurface>
      <NativeHeaderActionContext.Provider value={true}>
        <NativeTitleMaxWidthContext.Provider value={narrow ? 80 : TITLE_SLOT_WIDTH}>
          <View style={narrow ? styles.narrowTitleSlot : styles.titleSlot}>{children}</View>
        </NativeTitleMaxWidthContext.Provider>
      </NativeHeaderActionContext.Provider>
    </StorySurface>
  );
}

function Stage({ stage }: { stage: CompLeadUpStage }) {
  const leadUp = compLeadUpOf(storyUpcomingComp(STARTS_AT, stage === 'live' ? 'live' : 'scheduled'), stage);
  return (
    <>
      <StoryVariant label="Title slot">
        <TitleSlot>
          <CompLeadUpCapsule leadUp={leadUp} onPress={noop} onHide={noop} />
        </TitleSlot>
      </StoryVariant>
      <StoryVariant label="Beside the angle (compact)">
        <TitleSlot narrow>
          <CompLeadUpCapsule leadUp={leadUp} onPress={noop} onHide={noop} />
        </TitleSlot>
      </StoryVariant>
    </>
  );
}

const stories: StoryModule = {
  title: 'Comps / Lead-up capsule',
  stories: {
    week: { name: 'A week out: day and time', render: () => <Stage stage="week" /> },
    today: { name: 'On the day: today and the time', render: () => <Stage stage="today" /> },
    live: { name: 'While it runs: on now', render: () => <Stage stage="live" /> },
  },
};
export default stories;

const styles = StyleSheet.create({
  titleSlot: { width: TITLE_SLOT_WIDTH, alignItems: 'center' },
  narrowTitleSlot: { width: 80, alignItems: 'center' },
});
