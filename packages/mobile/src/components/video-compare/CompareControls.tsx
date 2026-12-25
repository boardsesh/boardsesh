import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { CompareScrubber } from './CompareScrubber';
import { CompareTransport, type TransportSound } from './CompareTransport';
import type { Playback } from './use-deck';

/** Scrubber and buttons, for two players or one. */
export function CompareControls({
  deck,
  timeline,
  view,
  ready,
  playhead,
  sound,
  onRateChange,
}: Playback & { sound?: TransportSound | null; onRateChange?: (rate: number) => void }) {
  const { t } = useTranslation('video');
  // Dragging the scrubber holds playback, then carries on if it was playing.
  const wasPlaying = useRef(false);
  const phase = useRef(view.phase);
  phase.current = view.phase;
  const grab = useCallback(() => {
    wasPlaying.current = phase.current === 'running';
    deck.pause();
  }, [deck]);
  const release = useCallback(() => {
    if (wasPlaying.current) {
      deck.playOn();
    }
  }, [deck]);
  return (
    <>
      <CompareScrubber
        playhead={playhead}
        total={timeline.total}
        dots={timeline.dots}
        loop={view.loop}
        elapsed={view.elapsed}
        onGrab={grab}
        onSeek={deck.seek}
        onRelease={release}
        accessibilityLabel={t('compare.position')}
      />
      <CompareTransport
        phase={view.phase}
        rate={view.rate}
        looping={view.loop !== null}
        disabled={!ready}
        onToggle={deck.toggle}
        onNudge={deck.stepFrame}
        onRate={(rate) => {
          deck.setRate(rate);
          onRateChange?.(rate);
        }}
        onLoop={deck.toggleLoop}
        sound={sound}
      />
    </>
  );
}
