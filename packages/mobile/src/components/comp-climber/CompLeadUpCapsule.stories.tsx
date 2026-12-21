import { useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { I18nextProvider } from 'react-i18next';
import { STORY_COMP_STARTS_AT } from '../../dev/fixtures/comps';
import { STORY_COMP_TIME_ZONE, storyUpcomingComp } from '../../dev/fixtures/comp-live';
import { StorySurface, StoryVariant } from '../../dev/stories/StoryCanvas';
import type { StoryModule } from '../../dev/stories/types';
import { compLeadUpOf, type CompLeadUpStage } from '../../lib/comps/comp-lead-up';
import { CompTimeZoneContext } from '../../lib/comps/comp-time-zone';
import { i18n } from '../../lib/i18n';
import { NativeHeaderActionContext, NativeTitleMaxWidthContext } from '../chrome/native-header-action-context';
import { CompLeadUpCapsule } from './CompLeadUpCapsule';

// The Climbs header's comp capsule (epic #8916, slice 7) in the native title
// slot: a week out, on the day, and while the comp runs. Each stage is built
// directly and times show in UTC, so the story reads the same on every
// machine. Swipe left to hide. The slot is centred on the surface, as UIKit
// centres the title between the bar's two groups. The narrow slots show
// another comp at 6:30 pm, the widest time there is.

/** UIKit's title slot between the two bar groups on an iPhone 17 Pro. */
const TITLE_SLOT_WIDTH = 210;
/** The same slot on a 375-point phone (iPhone SE, mini): the narrowest one-line form. */
const SMALL_PHONE_SLOT_WIDTH = 151;
/** A 320-point Display Zoom bar: the narrowest slot any phone gives, and compact. */
const COMPACT_SLOT_WIDTH = 96;
const noop = () => {};
const STARTS_AT_HALF_PAST = '2027-01-16T18:30:00.000Z';
/** A second comp, at half past: Winter ladder keeps its 6 pm start in every story. */
const HALF_PAST_COMP = 'Evening ladder';

function TitleSlot({ children, width }: { children: ReactNode; width: number }) {
  const slotStyle = useMemo(() => [styles.titleSlot, { width }], [width]);
  return (
    <StorySurface>
      <CompTimeZoneContext.Provider value={STORY_COMP_TIME_ZONE}>
        <NativeHeaderActionContext.Provider value={true}>
          <NativeTitleMaxWidthContext.Provider value={width}>
            <View style={slotStyle}>{children}</View>
          </NativeTitleMaxWidthContext.Provider>
        </NativeHeaderActionContext.Provider>
      </CompTimeZoneContext.Provider>
    </StorySurface>
  );
}

/** Draws its children in another app locale, leaving the app's own alone. */
function InLocale({ lng, children }: { lng: string; children: ReactNode }) {
  const instance = useMemo(() => i18n.cloneInstance({ lng }), [lng]);
  return <I18nextProvider i18n={instance}>{children}</I18nextProvider>;
}

function Capsule({ stage, halfPast = false }: { stage: CompLeadUpStage; halfPast?: boolean }) {
  const status = stage === 'live' ? 'live' : 'scheduled';
  const comp = halfPast
    ? storyUpcomingComp(STARTS_AT_HALF_PAST, status, HALF_PAST_COMP)
    : storyUpcomingComp(STORY_COMP_STARTS_AT, status);
  const leadUp = compLeadUpOf(comp, stage);
  return <CompLeadUpCapsule leadUp={leadUp} onPress={noop} onHide={noop} />;
}

function Stage({ stage }: { stage: CompLeadUpStage }) {
  return (
    <>
      <StoryVariant label="Title slot, 210 pt">
        <TitleSlot width={TITLE_SLOT_WIDTH}>
          <Capsule stage={stage} />
        </TitleSlot>
      </StoryVariant>
      <StoryVariant label="375-point phone, 151 pt">
        <TitleSlot width={SMALL_PHONE_SLOT_WIDTH}>
          <Capsule stage={stage} halfPast />
        </TitleSlot>
      </StoryVariant>
      <StoryVariant label="Display Zoom, 96 pt (compact)">
        <TitleSlot width={COMPACT_SLOT_WIDTH}>
          <Capsule stage={stage} halfPast />
        </TitleSlot>
      </StoryVariant>
    </>
  );
}

/** The longest words: French, Spanish and German, at the two narrowest slots. */
function LongestLocales() {
  return (
    <>
      {(['fr', 'es', 'de'] as const).map((lng) => (
        <StoryVariant key={lng} label={`${lng}: on the day at 6:30 pm, 151 pt and 96 pt`}>
          <InLocale lng={lng}>
            <TitleSlot width={SMALL_PHONE_SLOT_WIDTH}>
              <Capsule stage="today" halfPast />
            </TitleSlot>
            <TitleSlot width={COMPACT_SLOT_WIDTH}>
              <Capsule stage="today" halfPast />
            </TitleSlot>
          </InLocale>
        </StoryVariant>
      ))}
    </>
  );
}

const stories: StoryModule = {
  title: 'Comps / Lead-up capsule',
  stories: {
    week: { name: 'A week out: day and time', render: () => <Stage stage="week" /> },
    today: { name: 'On the day: today and the time', render: () => <Stage stage="today" /> },
    live: { name: 'While it runs: on now', render: () => <Stage stage="live" /> },
    longest: { name: 'Longest words: French, Spanish, German', render: () => <LongestLocales /> },
  },
};
export default stories;

const styles = StyleSheet.create({
  titleSlot: { alignSelf: 'center', alignItems: 'center', minHeight: 44 },
});
