'use client';

// Words and numbers on the comp screens: names (with the "Climber 7" stand-in),
// places ("7th", "=5th"), start times ("~3 PM") and grades. One hook so every
// comp component formats the same way in the screen's locale.

import { createContext, useContext, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { splitCompGrade, type CompEntrantLabel, type CompGradeDisplay } from '@boardsesh/kiosk';

export type CompFormat = {
  name: (label: CompEntrantLabel) => string;
  /** "7th", or "=5th" for a shared place; null when there is no place yet. */
  ordinalPlace: (place: number | null, sharedPlace: boolean) => string | null;
  /** "5", or "=5" for a shared place. */
  plainPlace: (place: number, sharedPlace: boolean) => string;
  /** "3 PM", "3:30 PM"; null when the time is unknown. */
  time: (iso: string | null) => string | null;
  /** "Sat 12 Dec". */
  date: (iso: string | null) => string | null;
  grade: (label: string | null) => CompGradeDisplay | null;
};

function parseIso(iso: string | null): Date | null {
  if (iso === null) {
    return null;
  }
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * The gym's time zone once the comp carries one. Until then times read in the
 * screen's own zone, which is the gym's for a kiosk on its wall.
 */
export const CompTimeZoneContext = createContext<string | undefined>(undefined);

export function useCompFormat(): CompFormat {
  const timeZone = useContext(CompTimeZoneContext);
  const { t, i18n } = useTranslation('kiosk');
  const locale = i18n.language;

  return useMemo(() => {
    const onTheHour = new Intl.DateTimeFormat(locale, { hour: 'numeric', timeZone });
    const withMinutes = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone });
    const minutesOf = new Intl.DateTimeFormat('en-US', { minute: 'numeric', timeZone });
    const dayFormat = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone });

    return {
      name: (label) => label.screenName ?? t('comp.climberStandIn', { number: label.runningOrder }),
      ordinalPlace: (place, sharedPlace) => {
        if (place === null) {
          return null;
        }
        // The orphan check pairs `_one`-style keys with their base, not ordinal ones:
        // i18n-keep kiosk.comp.place_ordinal_one
        // i18n-keep kiosk.comp.place_ordinal_two
        // i18n-keep kiosk.comp.place_ordinal_few
        // i18n-keep kiosk.comp.place_ordinal_other
        const ordinal = t('comp.place', { count: place, ordinal: true });
        return sharedPlace ? `=${ordinal}` : ordinal;
      },
      plainPlace: (place, sharedPlace) => (sharedPlace ? `=${place}` : String(place)),
      time: (iso) => {
        const parsed = parseIso(iso);
        if (parsed === null) {
          return null;
        }
        return minutesOf.format(parsed) === '0' ? onTheHour.format(parsed) : withMinutes.format(parsed);
      },
      date: (iso) => {
        const parsed = parseIso(iso);
        return parsed === null ? null : dayFormat.format(parsed);
      },
      grade: splitCompGrade,
    };
  }, [locale, t, timeZone]);
}
