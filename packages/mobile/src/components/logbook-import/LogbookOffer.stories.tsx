import { useTranslation } from 'react-i18next';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { logbookOfferCopy, type LogbookOfferCopyInput } from '../../lib/logbook-import/logbook-offer-copy';
import { useStoryArtReadiness } from '../../dev/stories/StoryPage';
import { LogbookOfferPage } from './LogbookOfferPage';
import { LogbookPickPage } from './LogbookPickPage';

const noop = () => {};
// A fixed clock so "since March" always reads the same.
const NOW = new Date(Date.UTC(2026, 11, 14, 12));
const MARCH = '2026-03-04T10:00:00.000Z';

function StoryOffer({ offer, controls }: { offer: LogbookOfferCopyInput; controls: StoryRenderControls }) {
  const { i18n } = useTranslation();
  const copy = logbookOfferCopy(offer);
  if (copy === null) {
    throw new Error(`No offer copy for ${offer.boardType}`);
  }
  return (
    <LogbookOfferPage
      copy={copy}
      locale={i18n.language}
      now={NOW}
      onBring={noop}
      onNotNow={noop}
      onDifferentBoard={noop}
      onArtReady={controls.onReady}
      onArtError={controls.onError}
    />
  );
}

const PICK_ROWS = ['kilter', 'moonboard', 'tension', 'other'];

/** Before the first board pick: no brand yet, so it asks which app. */
function StoryPick({ onReady, onError }: StoryRenderControls) {
  const onDisplayed = useStoryArtReadiness(PICK_ROWS, onReady);
  return <LogbookPickPage onPressRow={noop} onNotNow={noop} onArtReady={onDisplayed} onArtError={onError} />;
}

function offerStory(name: string, offer: LogbookOfferCopyInput) {
  return {
    name,
    layout: 'fullscreen' as const,
    readiness: 'explicit' as const,
    render: (controls: StoryRenderControls) => <StoryOffer offer={offer} controls={controls} />,
  };
}

export default {
  title: 'Logbook import / Bring your logbook offer',
  stories: {
    beforeFirstBoard: {
      name: 'Before the first board pick',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <StoryPick {...controls} />,
    },
    newAccount: offerStory('New account, Kilter', {
      audience: 'NEW_ACCOUNT',
      boardType: 'kilter',
      sendCount: 0,
    }),
    fewSends: offerStory('A few sends, Kilter', {
      audience: 'FEW_TICKS',
      boardType: 'kilter',
      sendCount: 8,
    }),
    startedFromZero: offerStory('Started from zero, Kilter', {
      audience: 'STARTED_FROM_ZERO',
      boardType: 'kilter',
      sendCount: 140,
      firstClimbedAt: MARCH,
    }),
    tension: offerStory('A few sends, Tension', {
      audience: 'FEW_TICKS',
      boardType: 'tension',
      sendCount: 3,
    }),
    moonBoard: offerStory('New account, MoonBoard', {
      audience: 'NEW_ACCOUNT',
      boardType: 'moonboard',
      sendCount: 0,
    }),
    moonBoardStartedFromZero: offerStory('Started from zero, MoonBoard', {
      audience: 'STARTED_FROM_ZERO',
      boardType: 'moonboard',
      sendCount: 62,
      firstClimbedAt: '2025-09-20T10:00:00.000Z',
    }),
  },
} satisfies StoryModule;
