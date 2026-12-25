import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

/** Half a frame. Frames never land exactly on a time. */
const ON_THE_PIN = 0.02;

/** A moment, and which lined-up moves it is on or between, for whoever can't see the pins. */
export function useSpokenPlace(pins: readonly number[], clock: (moment: number) => string): (moment: number) => string {
  const { t } = useTranslation('video');
  return useCallback(
    (moment) => {
      if (pins.length === 0) {
        return clock(moment);
      }
      const on = pins.findIndex((pin) => Math.abs(pin - moment) < ON_THE_PIN);
      const passed = pins.filter((pin) => pin <= moment).length;
      const between = () => (passed === 0 ? t('lineUp.beforeFirst') : t('lineUp.afterMove', { number: passed }));
      const where = on === -1 ? between() : t('lineUp.onMove', { number: on + 1, total: pins.length });
      return `${clock(moment)}, ${where}`;
    },
    [pins, clock, t],
  );
}
