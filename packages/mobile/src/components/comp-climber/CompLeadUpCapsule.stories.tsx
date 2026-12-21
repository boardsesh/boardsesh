import { useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { I18nextProvider } from 'react-i18next';
import { storyUpcomingComp } from '../../dev/fixtures/comp-live';
import { StorySurface, StoryVariant } from '../../dev/stories/StoryCanvas';
import type { StoryModule } from '../../dev/stories/types';
import { compLeadUpOf, type CompLeadUpStage } from '../../lib/comps/comp-lead-up';
import { i18n } from '../../lib/i18n';
import { NativeHeaderActionContext, NativeTitleMaxWidthContext } from '../chrome/native-header-action-context';
import { CompLeadUpCapsule } from './CompLeadUpCapsule';

// The Climbs header's comp capsule (epic #8916, slice 7) in the native title
// slot: a week out, on the day, and while the comp runs. Each stage is built
// directly, so the story reads the same in every time zone. Swipe left to hide.
// The slot is centred on the surface, as UIKit centres the title between the
// bar's two groups.

/** UIKit's title slot between the two bar groups on an iPhone 17 Pro. */
const TITLE_SLOT_WIDTH = 210;
/** The same slot on a 375-point phone (iPhone SE, mini): the narrowest one-line form. */
const SMALL_PHONE_SLOT_WIDTH = 151;
/** A 320-point Display Zoom bar: the narrowest slot any phone gives, and compact. */
const COMPACT_SLOT_WIDTH = 96;
const noop = () => {};
const STARTS_AT = '2027-01-16T18:00:00.000Z';
const STARTS_AT_HALF_PAST = '2027-01-16T18:30:00.000Z';

function TitleSlot({ children, width }: { children: ReactNode; width: number }) {
  const slotStyle = useMemo(() => [styles.titleSlot, { width }], [width]);
  return (
    <StorySurface>
      <NativeHeaderActionContext.Provider value={true}>
        <NativeTitleMaxWidthContext.Provider value={width}>
          <View style={slotStyle}>{children}</View>
        </NativeTitleMaxWidthContext.Provider>
      </NativeHeaderActionContext.Provider>
    </StorySurface>
  );
}

/** Draws its children in another app locale, leaving the app's own alone. */
function InLocale({ lng, children }: { lng: string; children: ReactNode }) {
  const instance = useMemo(() => i18n.cloneInstance({ lng }), [lng]);
  return <I18nextProvider i18n={instance}>{children}</I18nextProvider>;
}

function Capsule({ stage, startsAt = STARTS_AT }: { stage: CompLeadUpStage; startsAt?: string }) {
  const leadUp = compLeadUpOf(storyUpcomingComp(startsAt, stage === 'live' ? 'live' : 'scheduled'), stage);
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
          <Capsule stage={stage} startsAt={STARTS_AT_HALF_PAST} />
        </TitleSlot>
      </StoryVariant>
      <StoryVariant label="Display Zoom, 96 pt (compact)">
        <TitleSlot width={COMPACT_SLOT_WIDTH}>
          <Capsule stage={stage} startsAt={STARTS_AT_HALF_PAST} />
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
              <Capsule stage="today" startsAt={STARTS_AT_HALF_PAST} />
            </TitleSlot>
            <TitleSlot width={COMPACT_SLOT_WIDTH}>
              <Capsule stage="today" startsAt={STARTS_AT_HALF_PAST} />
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
